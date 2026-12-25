
import { useEffect, useState } from 'react';

type Product = {
  id: string;
  name: string;
  sku?: string;
  price: number | null;
  availability: string;
  description: string;
};

type Tab =
  | 'overview'
  | 'products'
  | 'conversations'
  | 'orders'
  | 'knowledge'
  | 'settings';

type Conversation = {
  id: string;
  display_name?: string;
  phone?: string;
  channel_type: string;
  last_message?: string;
  status: string;
  last_message_at?: string;
  bot_enabled: number;
};

type Message = {
  id: string;
  body: string;
  direction: string;
  created_at: string;
  delivery_status?: string;
};

const nav: { id: Tab; label: string; icon: string }[] = [
  { id: 'overview', label: 'الرئيسية', icon: '⌂' },
  { id: 'conversations', label: 'المحادثات', icon: '▤' },
  { id: 'products', label: 'المنتجات', icon: '▣' },
  { id: 'orders', label: 'الطلبات', icon: '🛍' },
  { id: 'knowledge', label: 'قاعدة المعرفة', icon: '✧' },
  { id: 'settings', label: 'الإعدادات', icon: '⚙' }
];

async function api(path: string, options: RequestInit = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      'content-type': 'application/json',
      ...(options.headers || {})
    }
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    throw new Error(data.error || 'حدث خطأ');
  }

  return data;
}

export default function App() {
  const [logged, setLogged] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<Tab>('overview');

  const [stats, setStats] = useState<any>({});
  const [products, setProducts] = useState<Product[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [orders, setOrders] = useState<any[]>([]);
  const [knowledge, setKnowledge] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>({});

  const [metaSyncBusy, setMetaSyncBusy] = useState(false);
  const [metaSyncMessage, setMetaSyncMessage] = useState('');
  const [metaSyncError, setMetaSyncError] = useState('');
  const [facebookSyncBusy, setFacebookSyncBusy] = useState(false);
  const [facebookSyncMessage, setFacebookSyncMessage] = useState('');
  const [facebookSyncError, setFacebookSyncError] = useState('');

  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);

  const [product, setProduct] = useState({
    name: '',
    sku: '',
    price: '',
    description: '',
    availability: 'unknown',
    keywords: ''
  });

  const [kb, setKb] = useState({
    title: '',
    content: ''
  });

  const [aiQuestion, setAiQuestion] = useState(
    'ما الخدمات التي تقدمها مكتبة هاجر؟'
  );
  const [aiAnswer, setAiAnswer] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');

  // بيانات المحادثة المفتوحة
  const [selectedConversation, setSelectedConversation] =
    useState<Conversation | null>(null);

  const [conversationMessages, setConversationMessages] =
    useState<Message[]>([]);

  const [replyText, setReplyText] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [botControlBusy, setBotControlBusy] = useState(false);
  const [conversationBusy, setConversationBusy] = useState(false);

  async function load() {
    try {
      const [s, p, c, o, k, st] = await Promise.all([
        api('/api/overview'),
        api('/api/products'),
        api('/api/conversations'),
        api('/api/orders'),
        api('/api/knowledge'),
        api('/api/settings')
      ]);

      setStats(s);
      setProducts(p.results || []);
      setConversations(c.results || []);
      setOrders(o.results || []);
      setKnowledge(k.results || []);
      setSettings(st);
      setLogged(true);
      setError('');
    } catch (e: any) {
      if (!logged) setLogged(false);
      setError(e.message);
    }
  }

  // استعادة الجلسة الصالحة بعد تحديث الصفحة
  useEffect(() => {
    api('/api/overview')
      .then(() => setLogged(true))
      .catch(() => {})
      .finally(() => setCheckingSession(false));
  }, []);

  useEffect(() => {
    if (logged) load();
  }, [logged]);

  // فتح محادثة وعرض رسائلها
  async function openConversation(c: Conversation) {
    setSelectedConversation(c);
    setConversationMessages([]);
    setReplyText('');
    setConversationBusy(true);
    setError('');

    try {
      const result = await api(
        `/api/conversations/${encodeURIComponent(c.id)}`
      );

      setConversationMessages(result.messages || []);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setConversationBusy(false);
    }
  }

  // إرسال رد يدوي للعميل
    async function toggleConversationBot() {
    if (!selectedConversation) return;

    const enabled = selectedConversation.bot_enabled === 0;

    setBotControlBusy(true);
    setError('');

    try {
      const result = await api(
        `/api/conversations/${encodeURIComponent(selectedConversation.id)}/bot`,
        {
          method: 'POST',
          body: JSON.stringify({ enabled })
        }
      );

      setSelectedConversation(prev =>
        prev ? { ...prev, bot_enabled: result.bot_enabled } : prev
      );

      await load();

      setSelectedConversation(prev =>
        prev ? { ...prev, bot_enabled: result.bot_enabled } : prev
      );
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBotControlBusy(false);
    }
  }
  async function sendReply(e: React.FormEvent) {
    e.preventDefault();

    if (!selectedConversation || !replyText.trim()) return;

    setReplyBusy(true);
    setError('');

    try {
      const result = await api(
        `/api/conversations/${encodeURIComponent(selectedConversation.id)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            message: replyText.trim()
          })
        }
      );

      if (result.message) {
        setConversationMessages(prev => [...prev, result.message]);
      }

      setReplyText('');
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setReplyBusy(false);
    }
  }

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');

    try {
      await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });

      setLogged(true);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function addProduct(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);

    try {
      await api('/api/products', {
        method: 'POST',
        body: JSON.stringify(product)
      });

      setProduct({
        name: '',
        sku: '',
        price: '',
        description: '',
        availability: 'unknown',
        keywords: ''
      });

      setShowAdd(false);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function addKnowledge(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);

    try {
      await api('/api/knowledge', {
        method: 'POST',
        body: JSON.stringify(kb)
      });

      setKb({ title: '', content: '' });
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function testAI(e: React.FormEvent) {
    e.preventDefault();
    setAiBusy(true);
    setAiAnswer('');
    setAiError('');

    try {
      const result = await api('/api/ai/test', {
        method: 'POST',
        body: JSON.stringify({ question: aiQuestion })
      });

      setAiAnswer(
        result.answer + '\n\nالنموذج: ' + result.model
      );
    } catch (e: any) {
      setAiError(e.message);
    } finally {
      setAiBusy(false);
    }
  }

  // فحص اشتراك HAJER AI في حساب WhatsApp Business
  async function checkMetaSync() {
    setMetaSyncBusy(true);
    setMetaSyncMessage('');
    setMetaSyncError('');

    try {
      const result = await api('/api/meta/sync-status');

      setMetaSyncMessage(
        result.subscribed
          ? 'تطبيق HAJER AI مشترك بالفعل في حساب WhatsApp Business.'
          : 'التطبيق غير مشترك في حساب WhatsApp Business حتى الآن.'
      );
    } catch (e: any) {
      setMetaSyncError(e.message || 'تعذر فحص اتصال Meta');
    } finally {
      setMetaSyncBusy(false);
    }
  }
  async function activateMetaSync() {
    setMetaSyncBusy(true);
    setMetaSyncMessage('');
    setMetaSyncError('');

    try {
      await api('/api/meta/sync', {
        method: 'POST'
      });

      await checkMetaSync();
    } catch (e: any) {
      setMetaSyncError(
        e.message || 'تعذر تفعيل المزامنة مع Meta'
      );
    } finally {
      setMetaSyncBusy(false);
    }
  }
  // فحص اشتراك صفحة Facebook في استقبال التعليقات والرسائل
  async function checkFacebookPageSync() {
    setFacebookSyncBusy(true);
    setFacebookSyncMessage('');
    setFacebookSyncError('');
    try {
      const result = await api('/api/meta/facebook-sync-status');
      if (result.feedEnabled) {
        setFacebookSyncMessage('اشتراك التعليقات feed مفعّل على صفحة فيسبوك.');
      } else if (result.subscribed) {
        setFacebookSyncMessage('التطبيق مرتبط بالصفحة، لكن حقل feed غير مفعّل. الحقول الناقصة: ' + (result.missingFields || []).join(', '));
      } else {
        setFacebookSyncMessage('تطبيق HAJER AI غير مشترك في أحداث صفحة فيسبوك حتى الآن.');
      }
    } catch (e: any) {
      setFacebookSyncError(e.message || 'تعذر فحص اشتراك صفحة فيسبوك');
    } finally {
      setFacebookSyncBusy(false);
    }
  }

  async function activateFacebookPageSync() {
    setFacebookSyncBusy(true);
    setFacebookSyncMessage('');
    setFacebookSyncError('');
    try {
      const result = await api('/api/meta/facebook-sync', { method: 'POST' });
      setFacebookSyncMessage(result.message || 'تم إرسال طلب التفعيل إلى Meta.');
      const status = await api('/api/meta/facebook-sync-status');
      if (status.feedEnabled) {
        setFacebookSyncMessage('تم تفعيل اشتراك feed على صفحة فيسبوك بنجاح.');
      } else {
        setFacebookSyncMessage('تم إرسال طلب الاشتراك، لكن feed لم يظهر ضمن الحقول المفعّلة بعد.');
      }
    } catch (e: any) {
      setFacebookSyncError(e.message || 'تعذر تفعيل اشتراك صفحة فيسبوك');
    } finally {
      setFacebookSyncBusy(false);
    }
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' });
    setLogged(false);
  }

  if (checkingSession) {
    return (
      <main className="login-wrap">
        <p className="muted">جارٍ التحميل...</p>
      </main>
    );
  }

  if (!logged) {
    return (
      <main className="login-wrap">
        <form className="login-card" onSubmit={login}>
          <div className="brand-mark">H</div>
          <p className="eyebrow">SMART CUSTOMER SERVICE</p>
          <h1>HAJER AI</h1>
          <p className="muted">
            منصة إدارة خدمة العملاء والمبيعات
          </p>

          {error && <div className="alert">{error}</div>}

          <label>
            البريد الإلكتروني
            <input
              type="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="admin@example.com"
            />
          </label>

          <label>
            كلمة المرور
            <input
              type="password"
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="••••••••••"
            />
          </label>

          <button className="primary full" disabled={busy}>
            {busy ? 'جارٍ الدخول...' : 'تسجيل الدخول'}
          </button>

          <small>
            يتم إعداد بيانات الدخول من أسرار Cloudflare الآمنة.
          </small>
        </form>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark small">H</div>
          <div>
            <b>HAJER AI</b>
            <small>مساعد مكتبة هاجر</small>
          </div>
        </div>

        <div className="side-label">القائمة الرئيسية</div>

        {nav.map(n => (
          <button
            key={n.id}
            className={`nav-item ${tab === n.id ? 'active' : ''}`}
            onClick={() => setTab(n.id)}
          >
            <span>{n.icon}</span>
            {n.label}
          </button>
        ))}

        <div className="side-bottom">
          <span className="online-dot" />
          النظام جاهز لاستقبال الأحداث
          <button onClick={logout} className="logout">
            تسجيل الخروج
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <span className="muted">لوحة التحكم</span>
            <h2>{nav.find(n => n.id === tab)?.label}</h2>
          </div>

          <div className="top-actions">
            <span className="status"><i /> Cloud</span>
            <button className="icon-btn" onClick={load}>↻</button>
            <div className="avatar">هـ</div>
          </div>
        </header>

        {error && <div className="alert inline-alert">{error}</div>}

        {tab === 'overview' && (
          <>
            <section className="welcome">
              <div>
                <span className="eyebrow light">
                  مرحباً بك في HAJER AI
                </span>
                <h1>إدارة أذكى، وخدمة أسرع.</h1>
                <p>
                  تابع محادثات عملائك ومنتجاتك وطلباتك من مكان واحد.
                </p>
              </div>
              <div className="welcome-art">✦</div>
            </section>

            <section className="stats-grid">
              {[
                ['المحادثات المفتوحة', stats.conversations ?? 0, '▤'],
                ['رسائل اليوم', stats.todayMessages ?? 0, '✉'],
                ['المنتجات النشطة', stats.products ?? 0, '▣'],
                ['طلبات قيد المتابعة', stats.orders ?? 0, '🛍'],
                ['إجمالي العملاء', stats.customers ?? 0, '♙']
              ].map(x => (
                <div className="stat-card" key={String(x[0])}>
                  <div className="stat-icon">{x[2]}</div>
                  <span>{x[0]}</span>
                  <strong>{x[1]}</strong>
                </div>
              ))}
            </section>

            <section className="content-grid">
              <div className="panel">
                <div className="panel-head">
                  <div>
                    <h3>قنوات التواصل</h3>
                    <p>حالة إعداد قنوات استقبال العملاء</p>
                  </div>
                  <span className="tag">نظرة عامة</span>
                </div>

                <div className="channel-row">
                  <div className="channel-icon fb">f</div>
                  <div className="channel-info">
                    <b>Facebook & Messenger</b>
                    <small>تعليقات المنشورات والرسائل الخاصة</small>
                  </div>
                  <span className={settings.facebookConnected ? 'connected' : 'disconnected'}>
                    {settings.facebookConnected ? 'متصل' : 'بانتظار الربط'}
                  </span>
                </div>

                <div className="channel-row">
                  <div className="channel-icon wa">◉</div>
                  <div className="channel-info">
                    <b>WhatsApp Business</b>
                    <small>Cloud API مع فحص أهلية الاحتفاظ بالتطبيق</small>
                  </div>
                  <span className={settings.whatsappConnected ? 'connected' : 'disconnected'}>
                    {settings.whatsappConnected ? 'متصل' : 'بانتظار الربط'}
                  </span>
                </div>
              </div>

              <div className="panel ai-panel">
                <div className="ai-symbol">✧</div>
                <h3>محرك الرد الذكي</h3>
                <p>
                  {settings.aiEnabled
                    ? 'مفتاح الذكاء الاصطناعي مضبوط.'
                    : 'يمكن تشغيل الردود الأساسية حتى قبل إضافة مفتاح AI.'}
                </p>
                <span className="tag green">
                  ردود احتياطية مفعّلة برمجياً
                </span>
                <button
                  className="text-button"
                  onClick={() => setTab('settings')}
                >
                  إعداد المحرك ←
                </button>
              </div>
            </section>
          </>
        )}

        {tab === 'products' && (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>كتالوج المنتجات</h3>
                <p>أضف المنتجات والأسعار والكلمات التي يبحث بها العملاء.</p>
              </div>
              <button className="primary" onClick={() => setShowAdd(!showAdd)}>
                ＋ إضافة منتج
              </button>
            </div>

            {showAdd && (
              <form className="form-grid" onSubmit={addProduct}>
                <label>
                  اسم المنتج
                  <input
                    required
                    value={product.name}
                    onChange={e => setProduct({ ...product, name: e.target.value })}
                  />
                </label>

                <label>
                  كود المنتج
                  <input
                    value={product.sku}
                    onChange={e => setProduct({ ...product, sku: e.target.value })}
                  />
                </label>

                <label>
                  السعر بالجنيه
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={product.price}
                    onChange={e => setProduct({ ...product, price: e.target.value })}
                  />
                </label>

                <label>
                  حالة التوفر
                  <select
                    value={product.availability}
                    onChange={e => setProduct({ ...product, availability: e.target.value })}
                  >
                    <option value="unknown">غير محدد</option>
                    <option value="in_stock">متوفر</option>
                    <option value="out_of_stock">غير متوفر</option>
                  </select>
                </label>

                <label className="wide">
                  الوصف
                  <input
                    value={product.description}
                    onChange={e => setProduct({ ...product, description: e.target.value })}
                  />
                </label>

                <label className="wide">
                  كلمات بديلة للبحث
                  <input
                    value={product.keywords}
                    onChange={e => setProduct({ ...product, keywords: e.target.value })}
                    placeholder="فلاوليس، جهاز إزالة الشعر"
                  />
                </label>

                <div className="wide">
                  <button className="primary" disabled={busy}>
                    حفظ المنتج
                  </button>
                </div>
              </form>
            )}

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>المنتج</th>
                    <th>الكود</th>
                    <th>السعر</th>
                    <th>التوفر</th>
                    <th>الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {products.map(p => (
                    <tr key={p.id}>
                      <td>
                        <b>{p.name}</b>
                        <small>{p.description}</small>
                      </td>
                      <td>{p.sku || '—'}</td>
                      <td>{p.price == null ? 'غير محدد' : `${p.price} ج.م`}</td>
                      <td>
                        {p.availability === 'in_stock'
                          ? 'متوفر'
                          : p.availability === 'out_of_stock'
                            ? 'نفد'
                            : 'غير محدد'}
                      </td>
                      <td><span className="connected">نشط</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {!products.length && (
                <div className="empty">
                  لا توجد منتجات بعد. أضف أول منتج لبدء بناء قاعدة معرفة المكتبة.
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'conversations' && (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>صندوق المحادثات الموحد</h3>
                <p>اضغط على اسم العميل لفتح المحادثة والرد عليه.</p>
              </div>
              {selectedConversation && (
                <button
                  className="primary"
                  onClick={() => {
                    setSelectedConversation(null);
                    setConversationMessages([]);
                  }}
                >
                  العودة للقائمة
                </button>
              )}
            </div>

            {!selectedConversation ? (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>العميل</th>
                      <th>القناة</th>
                      <th>آخر رسالة</th>
                      <th>الحالة</th>
                      <th>آخر نشاط</th>
                    </tr>
                  </thead>

                  <tbody>
                    {conversations.map(c => (
                      <tr key={c.id}>
                        <td>
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => openConversation(c)}
                          >
                            {c.display_name || 'عميل'}
                          </button>
                        </td>
                        <td>{c.channel_type}</td>
                        <td>{c.last_message || '—'}</td>
                        <td>{c.status}</td>
                        <td>{c.last_message_at || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {!conversations.length && (
                  <div className="empty">
                    لا توجد محادثات حتى الآن. ستظهر هنا بعد ربط القنوات واستقبال أول رسالة.
                  </div>
                )}
              </div>
            ) : (
              <div className="conversation-detail">
                <div className="conversation-heading">
                  <div>
                    <h3>{selectedConversation.display_name || 'عميل'}</h3>
                    <p>
                      {selectedConversation.channel_type}
                      {selectedConversation.phone
                        ? ` • ${selectedConversation.phone}`
                        : ''}
                    </p>
                  </div>
                  <span className="tag">{selectedConversation.status}</span>
                </div>

<div style={{ marginBottom: '12px' }}>
  <button
    type="button"
    className="primary"
    disabled={botControlBusy}
    onClick={toggleConversationBot}
  >
    {botControlBusy
      ? 'جارٍ تحديث الحالة...'
      : selectedConversation.bot_enabled === 0
        ? 'إعادة تفعيل البوت'
        : 'استلام المحادثة بشريًا'}
  </button>
  <span style={{ marginRight: '12px' }}>
    {selectedConversation.bot_enabled === 0
      ? 'الرد الآلي متوقف'
      : 'الرد الآلي يعمل'}
  </span>
</div>

                <div className="message-list">
                  {conversationBusy ? (
                    <div className="empty">جارٍ تحميل الرسائل...</div>
                  ) : conversationMessages.length ? (
                    conversationMessages.map(m => (
                      <div
                        key={m.id}
                        className={`message-bubble ${
                          m.direction === 'outbound' ? 'outgoing' : 'incoming'
                        }`}
                      >
                        <p>{m.body}</p>
                        <small>
                          {m.created_at || ''}
                          {m.delivery_status ? ` • ${m.delivery_status}` : ''}
                        </small>
                      </div>
                    ))
                  ) : (
                    <div className="empty">
                      لا توجد رسائل لعرضها في هذه المحادثة.
                    </div>
                  )}
                </div>

                <form className="reply-form" onSubmit={sendReply}>
                  <textarea
                    value={replyText}
                    onChange={e => setReplyText(e.target.value)}
                    placeholder="اكتب ردك على العميل..."
                    rows={3}
                    required
                  />
                  <button
                    className="primary"
                    disabled={replyBusy || !replyText.trim()}
                  >
                    {replyBusy ? 'جارٍ الإرسال...' : 'إرسال الرد'}
                  </button>
                </form>
              </div>
            )}
          </section>
        )}

        {tab === 'orders' && (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>طلبات العملاء</h3>
                <p>متابعة الطلبات التي تم تسجيلها.</p>
              </div>
            </div>

            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>رقم الطلب</th>
                    <th>العميل</th>
                    <th>الإجمالي</th>
                    <th>الحالة</th>
                    <th>التاريخ</th>
                  </tr>
                </thead>

                <tbody>
                  {orders.map(o => (
                    <tr key={o.id}>
                      <td>{o.id.slice(0, 8)}</td>
                      <td>{o.customer_name || o.display_name || '—'}</td>
                      <td>{o.total} ج.م</td>
                      <td>{o.status}</td>
                      <td>{o.created_at}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {!orders.length && (
                <div className="empty">لا توجد طلبات مسجلة بعد.</div>
              )}
            </div>
          </section>
        )}

        {tab === 'knowledge' && (
          <section className="panel">
            <div className="panel-head">
              <div>
                <h3>قاعدة معرفة المكتبة</h3>
                <p>
                  أضف معلومات الشحن والاستبدال ومواعيد العمل والأسئلة الشائعة.
                </p>
              </div>
            </div>

            <form className="knowledge-form" onSubmit={addKnowledge}>
              <label>
                عنوان المعلومة
                <input
                  required
                  value={kb.title}
                  onChange={e => setKb({ ...kb, title: e.target.value })}
                  placeholder="مثلاً: سياسة الشحن"
                />
              </label>

              <label>
                المحتوى
                <textarea
                  required
                  rows={4}
                  value={kb.content}
                  onChange={e => setKb({ ...kb, content: e.target.value })}
                  placeholder="اكتب المعلومة المعتمدة التي يجب أن يستخدمها البوت..."
                />
              </label>

              <button className="primary" disabled={busy}>
                إضافة إلى قاعدة المعرفة
              </button>
            </form>

            <div className="knowledge-list">
              {knowledge.map(k => (
                <article key={k.id}>
                  <b>{k.title}</b>
                  <p>{k.content}</p>
                </article>
              ))}

              {!knowledge.length && (
                <div className="empty">
                  قاعدة المعرفة فارغة. ابدأ بإضافة بيانات المكتبة المعتمدة.
                </div>
              )}
            </div>
          </section>
        )}

        {tab === 'settings' && (
          <>
            <section className="content-grid settings-grid">
              <div className="panel">
                <h3>حالة التكاملات</h3>
                <p className="muted">
                  يتم ضبط المفاتيح السرية من Cloudflare وليس من المتصفح.
                </p>

                {[
                  ['Facebook Page API', settings.facebookConnected],
                  ['WhatsApp Cloud API', settings.whatsappConnected],
                  ['Gemini AI', settings.aiEnabled]
                ].map(x => (
                  <div className="setting-row" key={String(x[0])}>
                    <span>{x[0]}</span>
                    <b className={x[1] ? 'connected' : 'disconnected'}>
                      {x[1] ? 'مهيأ' : 'غير مهيأ'}
                    </b>
                  </div>
                ))}
              </div>

              <div className="panel">
                <h3>أسرار السيرفر المطلوبة</h3>
                <ul className="secrets">
                  <li>META_VERIFY_TOKEN</li>
                  <li>META_APP_SECRET</li>
                  <li>META_PAGE_ACCESS_TOKEN</li>
                  <li>META_PAGE_ID</li>
                  <li>META_APP_ID</li>
                  <li>META_WHATSAPP_TOKEN</li>
                  <li>META_PHONE_NUMBER_ID</li>
                  <li>GEMINI_API_KEY</li>
                  <li>ADMIN_EMAIL / ADMIN_PASSWORD</li>
                  <li>SESSION_SECRET</li>
                </ul>
                <p className="muted">
                  لا تشارك هذه القيم مع أي شخص، ولا تضعها في ملفات الواجهة الأمامية.
                </p>
              </div>
            </section>

            <section className="panel">
              <h3>مزامنة WhatsApp مع Meta</h3>
              <p className="muted">
                افحص هل تطبيق HAJER AI مرتبط بحساب WhatsApp Business.
              </p>

              <button
                type="button"
                className="primary"
                onClick={checkMetaSync}
                disabled={metaSyncBusy}
              >
                {metaSyncBusy ? 'جارٍ الفحص...' : 'فحص المزامنة'}
              </button>

              <button
                type="button"
                className="primary"
                onClick={activateMetaSync}
                disabled={metaSyncBusy}
              >
                {metaSyncBusy ? 'جارٍ التفعيل...' : 'تفعيل المزامنة مع Meta'}
</button>

              {metaSyncMessage && (
                <p className="connected">{metaSyncMessage}</p>
              )}
              {metaSyncError && (
                <p className="disconnected">{metaSyncError}</p>
              )}
            </section>

            <section className="panel">
              <h3>ربط تعليقات صفحة Facebook</h3>
              <p className="muted">
                فعّل اشتراك التطبيق في أحداث الصفحة حتى تصل تعليقات المنشورات إلى HAJER AI.
              </p>
              <button
                type="button"
                className="primary"
                onClick={checkFacebookPageSync}
                disabled={facebookSyncBusy}
              >
                {facebookSyncBusy ? 'جارٍ الفحص...' : 'فحص اشتراك صفحة فيسبوك'}
              </button>
              <button
                type="button"
                className="primary"
                onClick={activateFacebookPageSync}
                disabled={facebookSyncBusy}
              >
                {facebookSyncBusy ? 'جارٍ التفعيل...' : 'تفعيل استقبال التعليقات والرسائل'}
              </button>
              {facebookSyncMessage && (
                <p className="connected">{facebookSyncMessage}</p>
              )}
              {facebookSyncError && (
                <p className="disconnected">{facebookSyncError}</p>
              )}
              <p className="muted">
                ملاحظة: يجب أيضًا تفعيل حقل feed من إعدادات Webhooks داخل تطبيق Meta نفسه.
              </p>
            </section>

            <section className="panel">
              <h3>اختبار Gemini</h3>
              <p className="muted">
                اختبر اتصال Gemini مباشرة دون الحاجة إلى ربط Facebook أو WhatsApp.
              </p>

              <form className="knowledge-form" onSubmit={testAI}>
                <label>
                  سؤال الاختبار
                  <input
                    value={aiQuestion}
                    onChange={e => setAiQuestion(e.target.value)}
                    maxLength={500}
                    required
                    placeholder="اكتب سؤالاً لاختبار المساعد"
                  />
                </label>

                <button
                  className="primary"
                  disabled={aiBusy || !aiQuestion.trim()}
                >
                  {aiBusy ? 'جارٍ اختبار Gemini...' : 'اختبار Gemini الآن'}
                </button>
              </form>

              {aiError && <div className="alert">{aiError}</div>}

              {aiAnswer && (
                <div className="knowledge-list">
                  <article>
                    <b>إجابة Gemini</b>
                    <p style={{ whiteSpace: 'pre-wrap' }}>{aiAnswer}</p>
                  </article>
                </div>
              )}
            </section>
          </>
        )}

        <footer>
          HAJER AI <span>•</span> الإصدار الأولي 0.1.0 <span>•</span> لوحة تحكم عربية
        </footer>
      </main>
    </div>
  );
}
