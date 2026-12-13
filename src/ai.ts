
import type { Env } from './types';

type ChatHistoryItem = {
  direction: 'inbound' | 'outbound';
  body: string;
};

async function getBusinessContext(env: Env) {
  const [products, knowledge] = await Promise.all([
    env.DB.prepare(`
      SELECT name, description, price, old_price,
             availability, stock_quantity, keywords
      FROM products
      WHERE is_active = 1
      LIMIT 100
    `).all(),

    env.DB.prepare(`
      SELECT title, content
      FROM knowledge_base
      WHERE is_active = 1
      LIMIT 100
    `).all()
  ]);

  return {
    products: products.results || [],
    knowledge: knowledge.results || []
  };
}

function buildSystemInstruction(
  context: unknown,
  customerName?: string
): string {
  const name = customerName?.trim();

  return `
أنت موظف خدمة عملاء محترف في مكتبة هاجر في مصر.

أسلوبك:
- تحدث باللهجة المصرية المهذبة والطبيعية.
- رحب بالعميل بطريقة لطيفة دون تكرار الترحيب في كل رسالة.
- اجعل الإجابة واضحة ومفيدة ومختصرة دون بتر.
- افهم اللهجة المصرية والأخطاء الإملائية.
- تابع سياق المحادثة ولا تطلب معلومات سبق للعميل تقديمها.
- اسأل سؤالًا واحدًا واضحًا عندما تحتاج تفاصيل إضافية.

قواعد العمل:
- استخدم بيانات المنتجات وقاعدة المعرفة المرفقة فقط.
- لا تخترع أسعارًا أو كميات أو عروضًا أو مواعيد.
- لا تؤكد توفر منتج إلا إذا كانت بياناته تؤكد ذلك.
- إذا لم تجد معلومة مؤكدة، أخبر العميل أنك ستحول استفساره لموظف المكتبة.
- لا تطلب كلمات مرور أو بيانات دفع أو معلومات حساسة.
- لا تدّعِ تنفيذ طلب أو حجز أو طباعة لم يتم تأكيده.
- لا تكرر المعلومات بلا داعٍ.

${name ? `اسم العميل المسجل: ${name}. استخدم اسمه بلطف عند الحاجة فقط.` : ''}

معلومات مكتبة هاجر والمنتجات:
${JSON.stringify(context)}
`.trim();
}

export async function createReply(
  env: Env,
  question: string,
  history: ChatHistoryItem[] = [],
  customerName?: string
): Promise<string> {
  let context: Awaited<ReturnType<typeof getBusinessContext>>;

  try {
    context = await getBusinessContext(env);
  } catch (error) {
    console.error('Failed to load AI context:', error);
    context = { products: [], knowledge: [] };
  }

  if (!env.GEMINI_API_KEY) {
    return fallbackReply(
      question,
      context.products as Record<string, unknown>[]
    );
  }

  const model = env.GEMINI_MODEL || 'gemini-2.0-flash';

  // نحتفظ بآخر 10 رسائل لتوفير سياق المحادثة.
  const recentHistory = history
    .filter(item => item.body?.trim())
    .slice(-10)
    .map(item => ({
      role: item.direction === 'inbound' ? 'user' : 'model',
      parts: [{ text: item.body.slice(0, 2000) }]
    }));

  const contents = [
    ...recentHistory,
    {
      role: 'user',
      parts: [{ text: question.slice(0, 4000) }]
    }
  ];

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: buildSystemInstruction(context, customerName)
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: 1024
          }
        })
      }
    );

    const data: any = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error(
        'Gemini API error:',
        response.status,
        data.error?.message || 'Unknown error'
      );

      return fallbackReply(
        question,
        context.products as Record<string, unknown>[]
      );
    }

    const answer = data.candidates?.[0]?.content?.parts
      ?.map((part: any) => part.text || '')
      .join('')
      .trim();

    if (!answer) {
      console.error(
        'Gemini returned no answer:',
        data.candidates?.[0]?.finishReason
      );

      return fallbackReply(
        question,
        context.products as Record<string, unknown>[]
      );
    }

    return answer;
  } catch (error) {
    console.error('Gemini request failed:', error);

    return fallbackReply(
      question,
      context.products as Record<string, unknown>[]
    );
  }
}

function fallbackReply(
  question: string,
  products: Record<string, unknown>[]
): string {
  const q = question.toLocaleLowerCase('ar');

  const found = products.find(product => {
    const terms = [
      String(product.name || ''),
      String(product.keywords || '')
    ];

    return terms.some(term =>
      term &&
      q.includes(term.toLocaleLowerCase('ar'))
    );
  });

  if (found) {
    const price =
      typeof found.price === 'number'
        ? `السعر المسجل ${found.price} جنيه`
        : 'هنأكد لحضرتك السعر من فريق المكتبة';

    const availability =
      found.availability === 'in_stock'
        ? 'والمنتج مسجل إنه متاح حسب آخر تحديث.'
        : 'وهنراجع لحضرتك حالة التوفر.';

    return `أهلاً بحضرتك ❤️ ${String(found.name)}. ${price}، ${availability}`;
  }

  return 'أهلاً بحضرتك ❤️ وصلنا استفسارك، وهنحوله لفريق مكتبة هاجر للتأكد والرد عليك في أقرب وقت.';
}

export async function testGemini(
  env: Env,
  question: string
): Promise<{ answer: string; model: string }> {
  if (!env.GEMINI_API_KEY) {
    throw new Error('مفتاح Gemini غير مضبوط على السيرفر.');
  }

  const context = await getBusinessContext(env);
  const model = env.GEMINI_MODEL || 'gemini-2.0-flash';

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{
            text: buildSystemInstruction(context)
          }]
        },
        contents: [{
          role: 'user',
          parts: [{ text: question }]
        }],
        generationConfig: {
          temperature: 0.35,
          maxOutputTokens: 1024
        }
      })
    }
  );

  const data: any = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `فشل اتصال Gemini (HTTP ${response.status}).`
    );
  }

  const answer = data.candidates?.[0]?.content?.parts
    ?.map((part: any) => part.text || '')
    .join('')
    .trim();

  if (!answer) {
    throw new Error('Gemini اتصل لكنه لم يُرجع نص إجابة.');
  }

  return { answer, model };
}
