import type { Env } from './types';

export async function createReply(env: Env, question: string): Promise<string> {
  const products = await env.DB.prepare(`SELECT name, description, price, old_price, availability, stock_quantity, keywords FROM products WHERE is_active=1`).all();
  const knowledge = await env.DB.prepare(`SELECT title, content FROM knowledge_base WHERE is_active=1`).all();
  const context = JSON.stringify({products: products.results, knowledge: knowledge.results});
  if (!env.GEMINI_API_KEY) return fallbackReply(question, products.results as Record<string, unknown>[]);
  const model = env.GEMINI_MODEL || 'gemini-2.0-flash';
  const prompt = `أنت موظف خدمة عملاء لمكتبة هاجر في مصر. أجب باللهجة المصرية المهذبة وباختصار. استخدم المعلومات التالية فقط: ${context}. لا تخترع سعراً أو مخزوناً أو عرضاً. إذا لم تجد إجابة مؤكدة فقل إنك ستحول السؤال لموظف. لا تطلب بيانات حساسة. سؤال العميل: ${question}`;
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`, {
      method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{temperature:0.25,maxOutputTokens:220}})
    });
    if (!response.ok) return fallbackReply(question, products.results as Record<string, unknown>[]);
    const data = await response.json() as any;
    return data.candidates?.[0]?.content?.parts?.map((p:any)=>p.text || '').join('').trim() || fallbackReply(question, products.results as Record<string, unknown>[]);
  } catch { return fallbackReply(question, products.results as Record<string, unknown>[]); }
}
function fallbackReply(question: string, products: Record<string, unknown>[]): string {
  const q = question.toLocaleLowerCase('ar');
  const found = products.find(p => [String(p.name||''),String(p.keywords||'')].some(s => s && q.includes(s.toLocaleLowerCase('ar'))));
  if (found) {
    const price = typeof found.price === 'number' ? `السعر ${found.price} جنيه` : 'السعر محتاج تأكيد من فريق المكتبة';
    return `أهلاً بيك ❤️ ${String(found.name)}. ${price}. ${found.availability === 'in_stock' ? 'المنتج متاح حسب آخر تحديث.' : 'هنتأكد لحضرتك من التوفر.'}`;
  }
  return 'أهلاً بحضرتك ❤️ وصلنا استفسارك، وهنحوّله لفريق مكتبة هاجر للتأكيد والرد عليك في أقرب وقت.';
}
export async function testGemini(env: Env, question: string): Promise<{answer:string;model:string}> {
  if (!env.GEMINI_API_KEY) {
    throw new Error('مفتاح Gemini غير مضبوط على السيرفر.');
  }

  const products = await env.DB.prepare(
    'SELECT name, description, price, old_price, availability, stock_quantity, keywords FROM products WHERE is_active=1'
  ).all();

  const knowledge = await env.DB.prepare(
    'SELECT title, content FROM knowledge_base WHERE is_active=1'
  ).all();

  const context = JSON.stringify({
    products: products.results,
    knowledge: knowledge.results
  });

  const model = env.GEMINI_MODEL || 'gemini-2.0-flash';

  const prompt = `أنت موظف خدمة عملاء لمكتبة هاجر في مصر.
أجب باللهجة المصرية المهذبة وباختصار.
استخدم المعلومات التالية فقط: ${context}.
لا تخترع سعراً أو مخزوناً أو عرضاً.
إذا لم تجد إجابة مؤكدة فقل إنك ستحول السؤال لموظف.
لا تطلب بيانات حساسة.
سؤال الاختبار: ${question}`;

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
    {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({
        contents: [{parts: [{text: prompt}]}],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 1024
        }
      })
    }
  );

  const data: any = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message || `فشل اتصال Gemini (HTTP ${response.status}).`
    );
  }

  const answer = data.candidates?.[0]?.content?.parts
    ?.map((p: any) => p.text || '')
    .join('')
    .trim();

  if (!answer) {
    throw new Error('Gemini اتصل لكنه لم يُرجع نص إجابة.');
  }

  return {answer, model};
}
