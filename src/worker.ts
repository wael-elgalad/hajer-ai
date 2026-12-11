import type { Env, Channel } from './types';
import { createReply, testGemini } from './ai';
import { createSession, verifyMetaSignature, verifySession } from './security';
import { sendMetaMessage } from './meta';

type QueueEvent = { id:string; channel:Channel; kind:'message'|'comment'; senderId:string; text:string; externalId?:string; recipientId?:string; raw?:unknown };
const json = (data:unknown, status=200) => new Response(JSON.stringify(data), {status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const id = () => crypto.randomUUID();

export default {
  async fetch(request:Request, env:Env, ctx:ExecutionContext):Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/webhooks/')) return handleWebhook(request, env);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  },
  async queue(batch:MessageBatch<QueueEvent>, env:Env):Promise<void> {
    for (const message of batch.messages) {
      const event = message.body;
      try { await processEvent(event, env); message.ack(); }
      catch (error) { console.error('Queue event failed', event.id, error); message.retry(); }
    }
  }
};

async function handleWebhook(request:Request, env:Env):Promise<Response> {
  const url = new URL(request.url);
  if (request.method === 'GET') {
    const mode=url.searchParams.get('hub.mode'), token=url.searchParams.get('hub.verify_token'), challenge=url.searchParams.get('hub.challenge');
    if (mode==='subscribe' && token && env.META_VERIFY_TOKEN && token===env.META_VERIFY_TOKEN && challenge) return new Response(challenge);
    return new Response('Forbidden',{status:403});
  }
  if (request.method !== 'POST') return new Response('Method Not Allowed',{status:405});
  const raw = await request.text();
  if (!env.META_APP_SECRET) return new Response('Webhook signature verification is not configured',{status:503});
  const valid = await verifyMetaSignature(raw, request.headers.get('x-hub-signature-256'), env.META_APP_SECRET);
  if (!valid) return new Response('Invalid signature',{status:401});
  let body:any; try { body=JSON.parse(raw); } catch { return new Response('Bad JSON',{status:400}); }
  const events = normalizeMetaEvents(body);
  for (const event of events) await env.EVENTS_QUEUE.send(event);
  return json({received:true,queued:events.length});
}

function normalizeMetaEvents(body:any):QueueEvent[] {
  const out:QueueEvent[]=[];
  if (body.object==='whatsapp_business_account') {
    for (const entry of body.entry||[]) for (const change of entry.changes||[]) {
      for (const msg of change.value?.messages||[]) {
        const text=msg.text?.body || msg.button?.text || msg.interactive?.button_reply?.title || msg.interactive?.list_reply?.title;
        if (text) out.push({id:id(),channel:'whatsapp',kind:'message',senderId:msg.from,text,externalId:msg.id,raw:msg});
      }
    }
  }
  if (body.object==='page') {
    for (const entry of body.entry||[]) {
      for (const m of entry.messaging||[]) {
        if (m.message && !m.message.is_echo && m.message.text) out.push({id:id(),channel:'messenger',kind:'message',senderId:m.sender?.id,text:m.message.text,externalId:m.message.mid,raw:m});
        if (m.postback?.title) out.push({id:id(),channel:'messenger',kind:'message',senderId:m.sender?.id,text:m.postback.title,externalId:m.timestamp?`postback-${m.timestamp}`:undefined,raw:m});
      }
      for (const change of entry.changes||[]) {
        if (change.field==='feed' && change.value?.item==='comment' && change.value?.verb==='add' && change.value?.message) {
          out.push({id:id(),channel:'facebook',kind:'comment',senderId:change.value.from?.id || `comment-${change.value.comment_id || id()}`,text:change.value.message,externalId:change.value.comment_id,recipientId:change.value.comment_id,raw:change.value});
        }
      }
    }
  }
  return out.filter(e=>e.senderId && e.text);
}

async function processEvent(event:QueueEvent, env:Env):Promise<void> {
  if (event.externalId) {
    const exists=await env.DB.prepare('SELECT event_id FROM processed_events WHERE event_id=?').bind(event.externalId).first();
    if (exists) return;
  }
  let customer=await env.DB.prepare('SELECT id FROM customers WHERE external_user_id=? AND channel_type=? LIMIT 1').bind(event.senderId,event.channel).first<{id:string}>();
  if (!customer) {
    const customerId=id();
    await env.DB.prepare('INSERT OR IGNORE INTO customers(id,display_name,external_user_id,channel_type) VALUES(?,?,?,?)').bind(customerId,event.channel==='whatsapp'?'عميل واتساب':'عميل جديد',event.senderId,event.channel).run();
    customer=await env.DB.prepare('SELECT id FROM customers WHERE external_user_id=? AND channel_type=? LIMIT 1').bind(event.senderId,event.channel).first<{id:string}>();
    if (!customer) throw new Error('Unable to create customer');
  }
  let conversation=await env.DB.prepare("SELECT id,bot_enabled FROM conversations WHERE customer_id=? AND status='open' ORDER BY created_at DESC LIMIT 1").bind(customer.id).first<{id:string;bot_enabled:number}>();
  if (!conversation) {
    const cid=id(); await env.DB.prepare('INSERT INTO conversations(id,customer_id,channel_type,last_message_at) VALUES(?,?,?,CURRENT_TIMESTAMP)').bind(cid,customer.id,event.channel).run(); conversation={id:cid,bot_enabled:1};
  }
  await env.DB.prepare('INSERT OR IGNORE INTO messages(id,conversation_id,external_message_id,direction,body,payload_json) VALUES(?,?,?,?,?,?)')
    .bind(id(),conversation.id,event.externalId||null,'inbound',event.text,JSON.stringify(event.raw||{})).run();
  await env.DB.prepare('UPDATE conversations SET last_message_at=CURRENT_TIMESTAMP WHERE id=?').bind(conversation.id).run();
  if (!conversation.bot_enabled) { if (event.externalId) await env.DB.prepare('INSERT OR IGNORE INTO processed_events(event_id) VALUES(?)').bind(event.externalId).run(); return; }
  const reply=await createReply(env,event.text);
  if (event.kind==='comment' && event.recipientId) {
    await replyToComment(env,event.recipientId,reply);
  } else {
    await sendMetaMessage(env,event.channel==='facebook'?'messenger':event.channel,event.senderId,reply);
  }
  await env.DB.prepare('INSERT INTO messages(id,conversation_id,direction,body,delivery_status) VALUES(?,?,?,?,?)').bind(id(),conversation.id,'outbound',reply,'sent').run();
  if (event.externalId) await env.DB.prepare('INSERT OR IGNORE INTO processed_events(event_id) VALUES(?)').bind(event.externalId).run();
}
async function replyToComment(env:Env, commentId:string, text:string) {
  if (!env.META_PAGE_ACCESS_TOKEN) throw new Error('Facebook Page token is not configured');
  const version=env.META_GRAPH_VERSION||'v23.0';
  const res=await fetch(`https://graph.facebook.com/${version}/${commentId}/comments?access_token=${encodeURIComponent(env.META_PAGE_ACCESS_TOKEN)}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({message:text})});
  if (!res.ok) throw new Error(`Comment reply failed: ${res.status}`);
}

async function handleApi(request:Request, env:Env):Promise<Response> {
  const url=new URL(request.url), path=url.pathname;
  if (path==='/api/health') return json({ok:true,app:'HAJER AI',time:new Date().toISOString()});
  if (path==='/api/auth/login' && request.method==='POST') {
    const body=await request.json() as {email?:string;password?:string};
    if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || !env.SESSION_SECRET) return json({error:'إعدادات الدخول غير مكتملة على السيرفر'},503);
    if (body.email!==env.ADMIN_EMAIL || body.password!==env.ADMIN_PASSWORD) return json({error:'البريد الإلكتروني أو كلمة المرور غير صحيحة'},401);
    const token=await createSession(body.email,env.SESSION_SECRET);
    return new Response(JSON.stringify({ok:true}),{headers:{'content-type':'application/json','set-cookie':`hajer_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`}});
  }
  if (path==='/api/auth/logout' && request.method==='POST') return new Response(JSON.stringify({ok:true}),{headers:{'content-type':'application/json','set-cookie':'hajer_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'}});
  const cookie=request.headers.get('cookie')||'';
  const token=cookie.split(';').map(x=>x.trim()).find(x=>x.startsWith('hajer_session='))?.split('=')[1]||null;
  if (!env.SESSION_SECRET || !await verifySession(token,env.SESSION_SECRET)) return json({error:'غير مصرح. سجل الدخول أولاً.'},401);
    if (path==='/api/ai/test' && request.method==='POST') {
    const body = await request.json() as {question?:string};
    const question = body.question?.trim() || 'ما الخدمات التي تقدمها مكتبة هاجر؟';

    if (question.length > 500) {
      return json({error:'سؤال الاختبار طويل جداً.'},400);
    }

    try {
      return json({
        ok:true,
        ...await testGemini(env,question)
      });
    } catch (error:any) {
      console.error('Gemini test failed:',error);
      return json({
        error:error?.message || 'تعذر اختبار Gemini.'
      },502);
    }
  }
  if (path==='/api/overview' && request.method==='GET') {
    const [products,customers,orders,conversations,messages]=await Promise.all([
      env.DB.prepare('SELECT COUNT(*) n FROM products WHERE is_active=1').first<any>(),env.DB.prepare('SELECT COUNT(*) n FROM customers').first<any>(),env.DB.prepare("SELECT COUNT(*) n FROM orders WHERE status IN ('new','confirmed','processing')").first<any>(),env.DB.prepare("SELECT COUNT(*) n FROM conversations WHERE status='open'").first<any>(),env.DB.prepare("SELECT COUNT(*) n FROM messages WHERE direction='inbound' AND date(created_at)=date('now')").first<any>()
    ]);
    return json({products:products?.n||0,customers:customers?.n||0,orders:orders?.n||0,conversations:conversations?.n||0,todayMessages:messages?.n||0});
  }
  if (path==='/api/products' && request.method==='GET') return json(await env.DB.prepare('SELECT * FROM products ORDER BY created_at DESC').all());
  if (path==='/api/products' && request.method==='POST') {
    const b=await request.json() as any; if (!b.name?.trim()) return json({error:'اسم المنتج مطلوب'},400);
    const pid=id(); await env.DB.prepare(`INSERT INTO products(id,sku,name,description,price,old_price,stock_quantity,availability,keywords,image_url) VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .bind(pid,b.sku||null,b.name.trim(),b.description||'',b.price!=='' && b.price!=null && Number.isFinite(Number(b.price))?Number(b.price):null,b.old_price!=='' && b.old_price!=null && Number.isFinite(Number(b.old_price))?Number(b.old_price):null,b.stock_quantity!=='' && b.stock_quantity!=null && Number.isFinite(Number(b.stock_quantity))?Number(b.stock_quantity):null,b.availability||'unknown',b.keywords||'',b.image_url||null).run();
    return json({id:pid,ok:true},201);
  }
  const productMatch=path.match(/^\/api\/products\/([\w-]+)$/);
  if (productMatch && request.method==='DELETE') { await env.DB.prepare('UPDATE products SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?').bind(productMatch[1]).run(); return json({ok:true}); }
  if (path==='/api/conversations' && request.method==='GET') return json(await env.DB.prepare(`SELECT c.*,cu.display_name,cu.phone, (SELECT body FROM messages m WHERE m.conversation_id=c.id ORDER BY created_at DESC LIMIT 1) last_message FROM conversations c JOIN customers cu ON cu.id=c.customer_id ORDER BY c.last_message_at DESC LIMIT 100`).all());
  if (path==='/api/orders' && request.method==='GET') return json(await env.DB.prepare(`SELECT o.*,cu.display_name FROM orders o JOIN customers cu ON cu.id=o.customer_id ORDER BY o.created_at DESC LIMIT 100`).all());
  if (path==='/api/knowledge' && request.method==='GET') return json(await env.DB.prepare('SELECT * FROM knowledge_base ORDER BY updated_at DESC').all());
  if (path==='/api/knowledge' && request.method==='POST') { const b=await request.json() as any; if(!b.title||!b.content)return json({error:'العنوان والمحتوى مطلوبان'},400); const kid=id(); await env.DB.prepare('INSERT INTO knowledge_base(id,title,content) VALUES(?,?,?)').bind(kid,b.title,b.content).run(); return json({id:kid,ok:true},201); }
  if (path==='/api/settings' && request.method==='GET') return json({aiEnabled:!!env.GEMINI_API_KEY,facebookConnected:!!env.META_PAGE_ACCESS_TOKEN,whatsappConnected:!!(env.META_WHATSAPP_TOKEN&&env.META_PHONE_NUMBER_ID)});
  return json({error:'المسار غير موجود'},404);
}
