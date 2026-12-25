# HAJER AI — الإصدار الأولي

منصة خدمة عملاء ومبيعات عربية لمكتبة هاجر. المشروع يستخدم Cloudflare Workers + D1 + Queues، وواجهة React، وتجهيز Webhooks الرسمية من Meta.

> هذا إصدار تأسيسي قابل للتطوير والاختبار. لا يصبح متصلاً بحسابات Facebook أو WhatsApp بمجرد نشره؛ يجب إنشاء تطبيق Meta وإكمال الصلاحيات وإضافة الأسرار الصحيحة. أهلية الاحتفاظ برقم WhatsApp Business الحالي عبر Coexistence يجب التحقق منها داخل تدفق التسجيل الرسمي قبل أي تغيير على الرقم.

## المتطلبات
- Node.js 20 أو أحدث
- حساب Cloudflare
- حساب Meta for Developers مع صلاحية إدارية على صفحة فيسبوك
- WhatsApp Business Account مؤهل لـ Cloud API / Coexistence عند الرغبة في نفس الرقم

## التشغيل المحلي

```bash
npm install
cp .dev.vars.example .dev.vars
# عدّل بيانات الدخول والأسرار محلياً
# قاعدة البيانات hajer-ai-db تم إنشاؤها بالفعل؛ database_id مضبوط في wrangler.toml
npm run db:local
npm run dev
```

افتح عنوان Wrangler المحلي. بيانات الدخول هي ADMIN_EMAIL وADMIN_PASSWORD من `.dev.vars`.

## النشر على Cloudflare

```bash
npm install
npm run db:remote
npx wrangler queues create hajer-ai-events
npx wrangler queues create hajer-ai-events-dlq
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put META_VERIFY_TOKEN
npx wrangler secret put META_APP_SECRET
npx wrangler secret put META_PAGE_ACCESS_TOKEN
npx wrangler secret put META_WHATSAPP_TOKEN
npx wrangler secret put META_PHONE_NUMBER_ID
npx wrangler secret put GEMINI_API_KEY
npm run deploy
```

`META_PAGE_ACCESS_TOKEN` و`META_WHATSAPP_TOKEN` قد يكونان مختلفين بحسب إعداد Meta. لا تضع المفاتيح في الواجهة الأمامية أو GitHub.

## Webhooks
- Callback URL: `https://YOUR-WORKER-DOMAIN/webhooks/meta`
- Verify Token: نفس قيمة `META_VERIFY_TOKEN`
- اشترك في أحداث Messenger المطلوبة، وPage feed comments للصفحة.
- لواتساب اشترك في حقل `messages` على WhatsApp Business Account.
- اضبط `META_APP_SECRET` لتفعيل التحقق من `X-Hub-Signature-256`.

## ما يعمل في هذا الإصدار
- واجهة عربية RTL متجاوبة.
- تسجيل دخول بجلسة موقعة في Cookie HttpOnly.
- ملخص إحصائي.
- إضافة وعرض المنتجات وقاعدة المعرفة.
- عرض المحادثات والطلبات.
- استقبال Webhook والتحقق من التوقيع عند ضبط App Secret.
- Queue لمعالجة أحداث Meta.
- ردود أساسية احتياطية، وربط اختياري بـ Gemini.
- إرسال ردود Messenger وWhatsApp، والرد على تعليقات فيسبوك عند ضبط الرموز والصلاحيات.

## ما يزال مطلوباً قبل الإنتاج
- استكمال Meta App Review والصلاحيات المتقدمة حسب نوع التطبيق.
- تنفيذ واختبار تدفق WhatsApp Coexistence للحساب والرقم المحددين.
- اختبار parsing لجميع أنواع أحداث Meta الفعلية، بما فيها تعليقات الصفحات والرسائل المرفقة.
- إضافة واجهة محادثة تفصيلية للرد اليدوي، والتحويل للموظف، وإيقاف البوت لكل محادثة.
- إضافة محرر وتحديث/حذف للمنتجات، وإدارة المخزون والطلبات، وسجل تدقيق كامل.
- تحسين معالجة فشل الإرسال عبر Outbox وإعادة المحاولة ومنع تكرار الإرسال بعد الأعطال.
- إضافة حدود طلبات ومراجعة أمنية واختبارات تكامل فعلية قبل استقبال عملاء حقيقيين.

## تنبيه حول الذكاء الاصطناعي
يستخدم Gemini API اختيارياً. الحصة المجانية وحدودها وسياسة معالجة البيانات قد تتغير. لا ترسل بيانات شخصية أو عناوين أو أرقام هواتف إلى نموذج مجاني. عند عدم ضبط المفتاح يستخدم النظام ردوداً احتياطية ولا يدعي أنه فهم ما لا يعرفه
.
