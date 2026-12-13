import type { Env, Channel } from './types';
import { createReply, testGemini } from './ai';
import { createSession, verifyMetaSignature, verifySession } from './security';
import { sendMetaMessage } from './meta';

type QueueEvent = {
  id: string;
  channel: Channel;
  kind: 'message' | 'comment';
  senderId: string;
  text: string;
  externalId?: string;
  recipientId?: string;
  pageId?: string;
  postId?: string;
  parentCommentId?: string;
  commenterName?: string;
  commentCreatedAt?: string;
  raw?: unknown;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });

const id = () => crypto.randomUUID();

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/webhooks/')) {
      return handleWebhook(request, env);
    }

    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env);
    }

    return env.ASSETS.fetch(request);
  },

  async queue(
    batch: MessageBatch<QueueEvent>,
    env: Env
  ): Promise<void> {
    for (const message of batch.messages) {
      const event = message.body;

      try {
        await processEvent(event, env);
        message.ack();
      } catch (error) {
        console.error('Queue event failed', event.id, error);
        message.retry();
      }
    }
  }
};

async function handleWebhook(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');

    if (
      mode === 'subscribe' &&
      token &&
      env.META_VERIFY_TOKEN &&
      token === env.META_VERIFY_TOKEN &&
      challenge
    ) {
      return new Response(challenge);
    }

    return new Response('Forbidden', { status: 403 });
  }

  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }

  const raw = await request.text();

  if (!env.META_APP_SECRET) {
    return new Response(
      'Webhook signature verification is not configured',
      { status: 503 }
    );
  }

  const valid = await verifyMetaSignature(
    raw,
    request.headers.get('x-hub-signature-256'),
    env.META_APP_SECRET
  );

  if (!valid) {
    return new Response('Invalid signature', { status: 401 });
  }

  let body: any;

  try {
    body = JSON.parse(raw);
  } catch {
    return new Response('Bad JSON', { status: 400 });
  }

  const events = normalizeMetaEvents(body);

  for (const event of events) {
    await env.EVENTS_QUEUE.send(event);
  }

  return json({ received: true, queued: events.length });
}

function normalizeMetaEvents(body: any): QueueEvent[] {
  const out: QueueEvent[] = [];

  if (body.object === 'whatsapp_business_account') {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        for (const msg of change.value?.messages || []) {
          const text =
            msg.text?.body ||
            msg.button?.text ||
            msg.interactive?.button_reply?.title ||
            msg.interactive?.list_reply?.title;

          if (text) {
            out.push({
              id: id(),
              channel: 'whatsapp',
              kind: 'message',
              senderId: msg.from,
              text,
              externalId: msg.id,
              raw: msg
            });
          }
        }
      }
    }
  }

  if (body.object === 'page') {
    for (const entry of body.entry || []) {
      for (const m of entry.messaging || []) {
        if (m.message && !m.message.is_echo && m.message.text) {
          out.push({
            id: id(),
            channel: 'messenger',
            kind: 'message',
            senderId: m.sender?.id,
            text: m.message.text,
            externalId: m.message.mid,
            raw: m
          });
        }

        if (m.postback?.title) {
          out.push({
            id: id(),
            channel: 'messenger',
            kind: 'message',
            senderId: m.sender?.id,
            text: m.postback.title,
            externalId: m.timestamp
              ? `postback-${m.timestamp}`
              : undefined,
            raw: m
          });
        }
      }

      for (const change of entry.changes || []) {
        if (
          change.field === 'feed' &&
          change.value?.item === 'comment' &&
          change.value?.verb === 'add' &&
          change.value?.message
        ) {
          out.push({
            id: id(),
            channel: 'facebook',
            kind: 'comment',
            senderId:
              change.value.from?.id ||
              `comment-${change.value.comment_id || id()}`,
            text: change.value.message,
            externalId: change.value.comment_id,
            recipientId: change.value.comment_id,
            pageId: entry.id,
            postId: change.value.post_id || change.value.post?.id,
            parentCommentId: change.value.parent_id || change.value.parent_comment_id,
            commenterName: change.value.from?.name,
            commentCreatedAt: change.value.created_time
              ? new Date(Number(change.value.created_time) * 1000).toISOString()
              : undefined,
            raw: change.value
          });
        }
      }
    }
  }

  return out.filter(e => e.text && (e.kind === 'comment' || e.senderId));
}

async function processEvent(
  event: QueueEvent,
  env: Env
): Promise<void> {
  if (event.kind === 'comment' && event.channel === 'facebook') {
    await processFacebookComment(event, env);
    return;
  }

  if (event.externalId) {
    const exists = await env.DB.prepare(
      'SELECT event_id FROM processed_events WHERE event_id=?'
    )
      .bind(event.externalId)
      .first();

    if (exists) return;
  }

  let customer = await env.DB.prepare(
    'SELECT id, display_name FROM customers WHERE external_user_id=? AND channel_type=? LIMIT 1'
  )
    .bind(event.senderId, event.channel)
    .first<{ id: string; display_name: string | null }>();

  if (!customer) {
    const customerId = id();

    await env.DB.prepare(
      'INSERT OR IGNORE INTO customers(id,display_name,external_user_id,channel_type) VALUES(?,?,?,?)'
    )
      .bind(
        customerId,
        event.channel === 'whatsapp' ? 'عميل واتساب' : 'عميل جديد',
        event.senderId,
        event.channel
      )
      .run();

    customer = await env.DB.prepare(
      'SELECT id, display_name FROM customers WHERE external_user_id=? AND channel_type=? LIMIT 1'
    )
      .bind(event.senderId, event.channel)
      .first<{ id: string; display_name: string | null }>();

    if (!customer) {
      throw new Error('Unable to create customer');
    }
  }

  let conversation = await env.DB.prepare(
    "SELECT id,bot_enabled FROM conversations WHERE customer_id=? AND status='open' ORDER BY created_at DESC LIMIT 1"
  )
    .bind(customer.id)
    .first<{ id: string; bot_enabled: number }>();

  if (!conversation) {
    const cid = id();

    await env.DB.prepare(
      'INSERT INTO conversations(id,customer_id,channel_type,last_message_at) VALUES(?,?,?,CURRENT_TIMESTAMP)'
    )
      .bind(cid, customer.id, event.channel)
      .run();

    conversation = { id: cid, bot_enabled: 1 };
  }

  await env.DB.prepare(
    'INSERT OR IGNORE INTO messages(id,conversation_id,external_message_id,direction,body,payload_json) VALUES(?,?,?,?,?,?)'
  )
    .bind(
      id(),
      conversation.id,
      event.externalId || null,
      'inbound',
      event.text,
      JSON.stringify(event.raw || {})
    )
    .run();

  await env.DB.prepare(
    'UPDATE conversations SET last_message_at=CURRENT_TIMESTAMP WHERE id=?'
  )
    .bind(conversation.id)
    .run();

  if (!conversation.bot_enabled) {
    if (event.externalId) {
      await env.DB.prepare(
        'INSERT OR IGNORE INTO processed_events(event_id) VALUES(?)'
      )
        .bind(event.externalId)
        .run();
    }

    return;
  }

    const historyResult = await env.DB.prepare(
    `SELECT direction, body
     FROM messages
     WHERE conversation_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT 10`
  )
    .bind(conversation.id)
    .all<{ direction: 'inbound' | 'outbound'; body: string }>();

  const history = (historyResult.results || [])
    .reverse()
    .slice(0, -1)
    .map(message => ({
      direction: message.direction,
      body: message.body || ''
    }));

  const reply = await createReply(
    env,
    event.text,
    history,
    customer.display_name || undefined
  );

  if (event.kind === 'comment' && event.recipientId) {
    await replyToComment(env, event.recipientId, reply);
  } else {
    await sendMetaMessage(
      env,
      event.channel === 'facebook' ? 'messenger' : event.channel,
      event.senderId,
      reply
    );
  }

  await env.DB.prepare(
    'INSERT INTO messages(id,conversation_id,direction,body,delivery_status) VALUES(?,?,?,?,?)'
  )
    .bind(
      id(),
      conversation.id,
      'outbound',
      reply,
      'sent'
    )
    .run();

  if (event.externalId) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO processed_events(event_id) VALUES(?)'
    )
      .bind(event.externalId)
      .run();
  }
}


async function processFacebookComment(
  event: QueueEvent,
  env: Env
): Promise<void> {
  const commentId = event.externalId || event.recipientId;
  const pageId = event.pageId || env.META_PAGE_ID;
  const postId = event.postId;

  if (!commentId || !pageId || !postId) {
    throw new Error('Facebook comment is missing comment, page, or post ID');
  }

  const processed = await env.DB.prepare(
    'SELECT event_id FROM processed_events WHERE event_id = ?'
  ).bind(commentId).first();

  if (processed) return;

  const existingComment = await env.DB.prepare(
    'SELECT id, reply_status FROM facebook_comments WHERE comment_id = ? LIMIT 1'
  ).bind(commentId).first<{ id: string; reply_status: string }>();

  if (existingComment?.reply_status === 'replied') {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO processed_events(event_id) VALUES(?)'
    ).bind(commentId).run();
    return;
  }

  let customerId: string | null = null;
  const commenterId = event.senderId && !event.senderId.startsWith('comment-')
    ? event.senderId
    : null;

  if (commenterId) {
    const identity = await env.DB.prepare(
      `SELECT customer_id FROM customer_identities
       WHERE channel_type = 'facebook_comment'
         AND external_account_id = ?
         AND external_user_id = ?
       LIMIT 1`
    ).bind(pageId, commenterId).first<{ customer_id: string }>();

    if (identity) {
      customerId = identity.customer_id;
    } else {
      const customer = await env.DB.prepare(
        `SELECT id FROM customers
         WHERE external_user_id = ? AND channel_type = 'facebook'
         LIMIT 1`
      ).bind(commenterId).first<{ id: string }>();

      customerId = customer?.id || id();

      if (!customer) {
        await env.DB.prepare(
          `INSERT INTO customers(id, display_name, external_user_id, channel_type)
           VALUES(?,?,?,'facebook')`
        ).bind(customerId, event.commenterName || 'عميل فيسبوك', commenterId).run();
      }

      await env.DB.prepare(
        `INSERT OR IGNORE INTO customer_identities
         (id, customer_id, channel_type, external_account_id, external_user_id, is_verified)
         VALUES(?,?,'facebook_comment',?,?,0)`
      ).bind(id(), customerId, pageId, commenterId).run();
    }
  }

  const commentRowId = existingComment?.id || id();

  await env.DB.prepare(
    `INSERT OR IGNORE INTO facebook_comments
     (id, comment_id, page_id, post_id, parent_comment_id, customer_id,
      commenter_id, commenter_name, message_text, payload_json,
      comment_created_at, reply_status)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,'pending')`
  ).bind(
    commentRowId,
    commentId,
    pageId,
    postId,
    event.parentCommentId || null,
    customerId,
    commenterId,
    event.commenterName || null,
    event.text,
    JSON.stringify(event.raw || {}),
    event.commentCreatedAt || null
  ).run();

  try {
    const reply = await createReply(
      env,
      event.text,
      [],
      event.commenterName || undefined
    );

    await replyToComment(env, commentId, reply);

    await env.DB.prepare(
      `UPDATE facebook_comments
       SET customer_id = ?, reply_text = ?, reply_status = 'replied',
           replied_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
       WHERE comment_id = ?`
    ).bind(customerId, reply, commentId).run();

    await env.DB.prepare(
      'INSERT OR IGNORE INTO processed_events(event_id) VALUES(?)'
    ).bind(commentId).run();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    await env.DB.prepare(
      `UPDATE facebook_comments
       SET reply_status = 'failed',
           payload_json = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE comment_id = ?`
    ).bind(
      JSON.stringify({ original: event.raw || {}, processing_error: detail.slice(0, 1000) }),
      commentId
    ).run();
    throw error;
  }
}

async function replyToComment(
  env: Env,
  commentId: string,
  text: string
) {
  if (!env.META_PAGE_ACCESS_TOKEN) {
    throw new Error('Facebook Page token is not configured');
  }

  const version = env.META_GRAPH_VERSION || 'v23.0';

  const res = await fetch(
    `https://graph.facebook.com/${version}/${commentId}/comments?access_token=${encodeURIComponent(env.META_PAGE_ACCESS_TOKEN)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: text })
    }
  );

  if (!res.ok) {
    throw new Error(`Comment reply failed: ${res.status}`);
  }
}

async function handleApi(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (path === '/api/health') {
    return json({
      ok: true,
      app: 'HAJER AI',
      time: new Date().toISOString()
    });
  }

  if (path === '/api/auth/login' && request.method === 'POST') {
    const body = await request.json() as {
      email?: string;
      password?: string;
    };

    if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || !env.SESSION_SECRET) {
      return json(
        { error: 'إعدادات الدخول غير مكتملة على السيرفر' },
        503
      );
    }

    if (
      body.email !== env.ADMIN_EMAIL ||
      body.password !== env.ADMIN_PASSWORD
    ) {
      return json(
        { error: 'البريد الإلكتروني أو كلمة المرور غير صحيحة' },
        401
      );
    }

    const token = await createSession(
      body.email,
      env.SESSION_SECRET
    );

    return new Response(JSON.stringify({ ok: true }), {
      headers: {
        'content-type': 'application/json',
        'set-cookie': `hajer_session=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=604800`
      }
    });
  }

  if (path === '/api/auth/logout' && request.method === 'POST') {
    return new Response(JSON.stringify({ ok: true }), {
      headers: {
        'content-type': 'application/json',
        'set-cookie':
          'hajer_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0'
      }
    });
  }

  const cookie = request.headers.get('cookie') || '';

  const token =
    cookie
      .split(';')
      .map(x => x.trim())
      .find(x => x.startsWith('hajer_session='))
      ?.split('=')[1] || null;

  if (
    !env.SESSION_SECRET ||
    !await verifySession(token, env.SESSION_SECRET)
  ) {
    return json(
      { error: 'غير مصرح. سجل الدخول أولاً.' },
      401
    );
  }
  // فحص اشتراك تطبيق HAJER AI في صفحة Facebook لاستقبال التعليقات والرسائل
  if (
    path === '/api/meta/facebook-sync-status' &&
    request.method === 'GET'
  ) {
    if (!env.META_PAGE_ACCESS_TOKEN || !env.META_PAGE_ID) {
      return json({
        ok: false,
        configured: false,
        error: 'معرف صفحة فيسبوك أو رمز وصول الصفحة غير مهيأ على السيرفر'
      }, 503);
    }

    try {
      const version = env.META_GRAPH_VERSION || 'v23.0';
      const response = await fetch(
        `https://graph.facebook.com/${version}/${env.META_PAGE_ID}/subscribed_apps?fields=id,name,subscribed_fields`,
        { headers: { Authorization: `Bearer ${env.META_PAGE_ACCESS_TOKEN}` } }
      );
      const result: any = await response.json();
      if (!response.ok) {
        return json({
          ok: false,
          configured: true,
          error: result.error?.message || 'فشل فحص اشتراك صفحة فيسبوك',
          details: result.error || null
        }, 502);
      }

      const apps = Array.isArray(result.data) ? result.data : [];
      if (!env.META_APP_ID) {
        return json({
          ok: false,
          configured: false,
          error: 'معرف تطبيق Meta (META_APP_ID) غير مهيأ على السيرفر'
        }, 503);
      }
      const app = apps.find((item: any) => String(item.id) === env.META_APP_ID);
      const fields = Array.isArray(app?.subscribed_fields) ? app.subscribed_fields : [];
      const requiredFields = ['feed', 'messages', 'messaging_postbacks'];
      return json({
        ok: true,
        configured: true,
        subscribed: !!app,
        requiredFields,
        subscribedFields: fields,
        feedEnabled: fields.includes('feed'),
        missingFields: requiredFields.filter(field => !fields.includes(field)),
        app: app ? { id: app.id, name: app.name } : null
      });
    } catch (error: any) {
      return json({
        ok: false,
        configured: true,
        error: error?.message || 'تعذر الاتصال بـ Meta'
      }, 502);
    }
  }

  // تفعيل اشتراك التطبيق في أحداث صفحة فيسبوك
  if (
    path === '/api/meta/facebook-sync' &&
    request.method === 'POST'
  ) {
    if (!env.META_PAGE_ACCESS_TOKEN || !env.META_PAGE_ID) {
      return json({
        ok: false,
        configured: false,
        error: 'معرف صفحة فيسبوك أو رمز وصول الصفحة غير مهيأ على السيرفر'
      }, 503);
    }

    try {
      const version = env.META_GRAPH_VERSION || 'v23.0';
      const response = await fetch(
        `https://graph.facebook.com/${version}/${env.META_PAGE_ID}/subscribed_apps`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.META_PAGE_ACCESS_TOKEN}`,
            'content-type': 'application/x-www-form-urlencoded'
          },
          body: new URLSearchParams({
            subscribed_fields: 'feed,messages,messaging_postbacks'
          })
        }
      );
      const result: any = await response.json();
      if (!response.ok || result.success === false) {
        return json({
          ok: false,
          error: result.error?.message || 'فشل تفعيل اشتراك صفحة فيسبوك',
          details: result.error || result
        }, 502);
      }
      return json({
        ok: true,
        message: 'تم إرسال طلب اشتراك صفحة فيسبوك. افحص الحالة للتأكد من تفعيل feed.',
        result
      });
    } catch (error: any) {
      return json({
        ok: false,
        error: error?.message || 'تعذر الاتصال بـ Meta'
      }, 502);
    }
  }

    // فحص اشتراك HAJER AI في WhatsApp Business Account
  if (
    path === '/api/meta/sync-status' &&
    request.method === 'GET'
  ) {
    if (!env.META_WHATSAPP_TOKEN || !env.META_WABA_ID) {
      return json({
        ok: false,
        error: 'إعدادات WhatsApp أو WABA ID غير مكتملة'
      }, 503);
    }

    try {
      const version = env.META_GRAPH_VERSION || 'v23.0';

      const response = await fetch(
        `https://graph.facebook.com/${version}/${env.META_WABA_ID}/subscribed_apps`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${env.META_WHATSAPP_TOKEN}`
          }
        }
      );

      const result: any = await response.json();

      if (!response.ok) {
        return json({
          ok: false,
          error: result.error?.message || 'فشل فحص اشتراك Meta',
          details: result.error || null
        }, 502);
      }

      const apps = Array.isArray(result.data)
  ? result.data
  : [];

const appId = '1752141166586135';

const subscribed = apps.some((app: any) => {
  const linkedApp =
    app.whatsapp_business_api_data || app;

  return String(linkedApp.id) === appId;
});
      return json({
        ok: true,
       subscribed,
        appId,
        apps: apps.map((app: any) => ({
          id: app.id,
          name: app.name
        }))
      });
    } catch (error: any) {
      return json({
        ok: false,
        error: error?.message || 'تعذر الاتصال بـ Meta'
      }, 502);
    }
  }
  // تفعيل اشتراك HAJER AI في WhatsApp Business Account
  if (
    path === '/api/meta/sync' &&
    request.method === 'POST'
  ) {
    if (!env.META_WHATSAPP_TOKEN || !env.META_WABA_ID) {
      return json({
        ok: false,
        error: 'إعدادات WhatsApp أو WABA ID غير مكتملة'
      }, 503);
    }

    try {
      const version = env.META_GRAPH_VERSION || 'v23.0';

      const response = await fetch(
        `https://graph.facebook.com/${version}/${env.META_WABA_ID}/subscribed_apps`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.META_WHATSAPP_TOKEN}`
          }
        }
      );

      const result: any = await response.json();

      if (!response.ok) {
        return json({
          ok: false,
          error: result.error?.message || 'فشل تفعيل المزامنة مع Meta',
          details: result.error || null
        }, 502);
      }

      return json({
        ok: true,
        message: 'تم إرسال طلب الاشتراك إلى Meta',
        result
      });
    } catch (error: any) {
      return json({
        ok: false,
        error: error?.message || 'تعذر الاتصال بـ Meta'
      }, 502);
    }
  }
  if (path === '/api/ai/test' && request.method === 'POST') {
    const body = await request.json() as { question?: string };

    const question =
      body.question?.trim() ||
      'ما الخدمات التي تقدمها مكتبة هاجر؟';

    if (question.length > 500) {
      return json({ error: 'سؤال الاختبار طويل جداً.' }, 400);
    }

    try {
      return json({
        ok: true,
        ...await testGemini(env, question)
      });
    } catch (error: any) {
      console.error('Gemini test failed:', error);

      return json(
        { error: error?.message || 'تعذر اختبار Gemini.' },
        502
      );
    }
  }

  if (path === '/api/overview' && request.method === 'GET') {
    const [
      products,
      customers,
      orders,
      conversations,
      messages
    ] = await Promise.all([
      env.DB.prepare(
        'SELECT COUNT(*) n FROM products WHERE is_active=1'
      ).first<any>(),

      env.DB.prepare(
        'SELECT COUNT(*) n FROM customers'
      ).first<any>(),

      env.DB.prepare(
        "SELECT COUNT(*) n FROM orders WHERE status IN ('new','confirmed','processing')"
      ).first<any>(),

      env.DB.prepare(
        "SELECT COUNT(*) n FROM conversations WHERE status='open'"
      ).first<any>(),

      env.DB.prepare(
        "SELECT COUNT(*) n FROM messages WHERE direction='inbound' AND date(created_at)=date('now')"
      ).first<any>()
    ]);

    return json({
      products: products?.n || 0,
      customers: customers?.n || 0,
      orders: orders?.n || 0,
      conversations: conversations?.n || 0,
      todayMessages: messages?.n || 0
    });
  }

  if (path === '/api/products' && request.method === 'GET') {
    return json(
      await env.DB.prepare(
        'SELECT * FROM products ORDER BY created_at DESC'
      ).all()
    );
  }

  if (path === '/api/products' && request.method === 'POST') {
    const b = await request.json() as any;

    if (!b.name?.trim()) {
      return json({ error: 'اسم المنتج مطلوب' }, 400);
    }

    const pid = id();

    await env.DB.prepare(
      `INSERT INTO products(id,sku,name,description,price,old_price,stock_quantity,availability,keywords,image_url)
       VALUES(?,?,?,?,?,?,?,?,?,?)`
    )
      .bind(
        pid,
        b.sku || null,
        b.name.trim(),
        b.description || '',
        b.price !== '' && b.price != null && Number.isFinite(Number(b.price))
          ? Number(b.price)
          : null,
        b.old_price !== '' && b.old_price != null && Number.isFinite(Number(b.old_price))
          ? Number(b.old_price)
          : null,
        b.stock_quantity !== '' && b.stock_quantity != null && Number.isFinite(Number(b.stock_quantity))
          ? Number(b.stock_quantity)
          : null,
        b.availability || 'unknown',
        b.keywords || '',
        b.image_url || null
      )
      .run();

    return json({ id: pid, ok: true }, 201);
  }

  const productMatch = path.match(/^\/api\/products\/([\w-]+)$/);

  if (productMatch && request.method === 'DELETE') {
    await env.DB.prepare(
      'UPDATE products SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE id=?'
    )
      .bind(productMatch[1])
      .run();

    return json({ ok: true });
  }
  // التحكم في الرد الآلي للمحادثة
  const botControlMatch = path.match(
    /^\/api\/conversations\/([\w-]+)\/bot$/
  );

  if (botControlMatch && request.method === 'POST') {
    const conversationId = botControlMatch[1];
    const body = await request.json() as { enabled?: boolean };

    if (typeof body.enabled !== 'boolean') {
      return json({ error: 'حدد حالة البوت المطلوبة' }, 400);
    }

    const existing = await env.DB.prepare(
      'SELECT id FROM conversations WHERE id = ? LIMIT 1'
    )
      .bind(conversationId)
      .first<{ id: string }>();

    if (!existing) {
      return json({ error: 'المحادثة غير موجودة' }, 404);
    }

    await env.DB.prepare(
      'UPDATE conversations SET bot_enabled = ? WHERE id = ?'
    )
      .bind(body.enabled ? 1 : 0, conversationId)
      .run();

    return json({
      ok: true,
      bot_enabled: body.enabled ? 1 : 0,
      message: body.enabled
        ? 'تمت إعادة تفعيل الرد الآلي'
        : 'تم إيقاف الرد الآلي وتسليم المحادثة للموظف'
    });
  }
  // جلب تفاصيل محادثة ورسائلها
  const conversationMatch = path.match(
    /^\/api\/conversations\/([\w-]+)$/
  );

  if (conversationMatch && request.method === 'GET') {
    const conversationId = conversationMatch[1];

    const conversation = await env.DB.prepare(
      `SELECT c.*, cu.display_name, cu.phone, cu.external_user_id
       FROM conversations c
       JOIN customers cu ON cu.id = c.customer_id
       WHERE c.id = ?
       LIMIT 1`
    )
      .bind(conversationId)
      .first<any>();

    if (!conversation) {
      return json({ error: 'المحادثة غير موجودة' }, 404);
    }

    const messages = await env.DB.prepare(
      `SELECT id, conversation_id, direction, body, delivery_status, created_at
       FROM messages
       WHERE conversation_id = ?
       ORDER BY created_at ASC`
    )
      .bind(conversationId)
      .all();

    return json({
      conversation,
      messages: messages.results || []
    });
  }

  // إرسال رد يدوي إلى عميل المحادثة
  const replyMatch = path.match(
    /^\/api\/conversations\/([\w-]+)\/messages$/
  );

  if (replyMatch && request.method === 'POST') {
    const conversationId = replyMatch[1];

    const body = await request.json() as {
      message?: string;
    };

    const messageText = body.message?.trim();

    if (!messageText) {
      return json({ error: 'اكتب نص الرد أولاً' }, 400);
    }

    if (messageText.length > 4000) {
      return json({ error: 'الرد أطول من الحد المسموح' }, 400);
    }

    const conversation = await env.DB.prepare(
      `SELECT c.id, c.channel_type, cu.external_user_id
       FROM conversations c
       JOIN customers cu ON cu.id = c.customer_id
       WHERE c.id = ?
       LIMIT 1`
    )
      .bind(conversationId)
      .first<{
        id: string;
        channel_type: string;
        external_user_id: string;
      }>();

    if (!conversation) {
      return json({ error: 'المحادثة غير موجودة' }, 404);
    }

    if (!conversation.external_user_id) {
      return json(
        { error: 'لا يوجد معرف للعميل لإرسال الرد' },
        400
      );
    }

    if (conversation.channel_type === 'facebook') {
      return json(
        {
          error: 'الرد اليدوي على تعليقات فيسبوك غير مفعّل بعد.'
        },
        400
      );
    }

    if (
      conversation.channel_type !== 'whatsapp' &&
      conversation.channel_type !== 'messenger'
    ) {
      return json(
        { error: 'قناة المحادثة غير مدعومة لإرسال الرد' },
        400
      );
    }

    try {
      await sendMetaMessage(
        env,
        conversation.channel_type as Channel,
        conversation.external_user_id,
        messageText
      );
    } catch (error: any) {
      console.error('Manual reply failed:', error);

      return json(
        { error: error?.message || 'فشل إرسال الرد إلى العميل' },
        502
      );
    }

    const messageId = id();

    await env.DB.prepare(
      `INSERT INTO messages(id,conversation_id,direction,body,delivery_status)
       VALUES(?,?,?,?,?)`
    )
      .bind(
        messageId,
        conversationId,
        'outbound',
        messageText,
        'sent'
      )
      .run();

    await env.DB.prepare(
      'UPDATE conversations SET last_message_at=CURRENT_TIMESTAMP WHERE id=?'
    )
      .bind(conversationId)
      .run();

    const savedMessage = await env.DB.prepare(
      `SELECT id, conversation_id, direction, body, delivery_status, created_at
       FROM messages
       WHERE id = ?
       LIMIT 1`
    )
      .bind(messageId)
      .first<any>();

    return json({
      ok: true,
      message: savedMessage
    }, 201);
  }

  if (path === '/api/conversations' && request.method === 'GET') {
    return json(
      await env.DB.prepare(
        `SELECT c.*,cu.display_name,cu.phone,
          (SELECT body FROM messages m
           WHERE m.conversation_id=c.id
           ORDER BY created_at DESC LIMIT 1) last_message
         FROM conversations c
         JOIN customers cu ON cu.id=c.customer_id
         ORDER BY c.last_message_at DESC
         LIMIT 100`
      ).all()
    );
  }

  if (path === '/api/orders' && request.method === 'GET') {
    return json(
      await env.DB.prepare(
        `SELECT o.*,cu.display_name
         FROM orders o
         JOIN customers cu ON cu.id=o.customer_id
         ORDER BY o.created_at DESC
         LIMIT 100`
      ).all()
    );
  }

  if (path === '/api/knowledge' && request.method === 'GET') {
    return json(
      await env.DB.prepare(
        'SELECT * FROM knowledge_base ORDER BY updated_at DESC'
      ).all()
    );
  }

  if (path === '/api/knowledge' && request.method === 'POST') {
    const b = await request.json() as any;

    if (!b.title || !b.content) {
      return json(
        { error: 'العنوان والمحتوى مطلوبان' },
        400
      );
    }

    const kid = id();

    await env.DB.prepare(
      'INSERT INTO knowledge_base(id,title,content) VALUES(?,?,?)'
    )
      .bind(kid, b.title, b.content)
      .run();

    return json({ id: kid, ok: true }, 201);
  }

  if (path === '/api/settings' && request.method === 'GET') {
    return json({
      aiEnabled: !!env.GEMINI_API_KEY,
      facebookConnected: !!env.META_PAGE_ACCESS_TOKEN,
      whatsappConnected: !!(
        env.META_WHATSAPP_TOKEN &&
        env.META_PHONE_NUMBER_ID
      )
    });
  }

  return json({ error: 'المسار غير موجود' }, 404);
}
