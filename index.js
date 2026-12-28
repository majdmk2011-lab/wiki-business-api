import pg from "pg";
import bcrypt from "bcryptjs";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const { Pool } = pg;
let pool;
const attempts = new Map();
const encoder = new TextEncoder(); // Wiki Business API
const SECTION_PERMISSION_KEYS = ["branchesSection","currenciesSection","cashOperationSection","expenseSection","reconciliationSection","remittanceSection","transferSection","exchangeSection","accountsManagementSection","addCustomerSection"];
// Account create/update routes enabled for controlled development testing. browser access verification build

function db() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not configured");
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000, ssl: { rejectUnauthorized: false } });
  return pool;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
}

function corsHeaders(origin, requestUrl) {
  // The API uses bearer tokens, not cookies. Allow browser origins to call it;
  // authorization is still enforced by authenticate() on every private route.
  if (!origin) return {};
  return { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "authorization,content-type", "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,OPTIONS", "Vary": "Origin" };
}

function b64url(input) {
  return Buffer.from(input).toString("base64url");
}

function signToken(payload) {
  if (!process.env.JWT_SECRET) throw new Error("JWT_SECRET is not configured");
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify(payload));
  const signature = createHmac("sha256", process.env.JWT_SECRET).update(head + "." + body).digest("base64url");
  return head + "." + body + "." + signature;
}

function verifyToken(token) {
  if (!process.env.JWT_SECRET || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const expected = createHmac("sha256", process.env.JWT_SECRET).update(parts[0] + "." + parts[1]).digest();
  let actual;
  try { actual = Buffer.from(parts[2], "base64url"); } catch { return null; }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

const APP_HTML = String.raw`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#101827"><title>ويكي بزنس</title><style>
:root{color-scheme:dark;--bg:#0b1220;--panel:#142238;--line:#2b3c54;--text:#eef4fb;--muted:#9aabc0;--gold:#d8b46a}*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 80% 0%,#203550,transparent 48%),var(--bg);color:var(--text);font-family:Tahoma,Arial,sans-serif;min-height:100vh}.wrap{max-width:1080px;margin:auto;padding:22px}.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:32px}.brand{display:flex;align-items:center;gap:12px}.mark{background:linear-gradient(145deg,#e7c77f,#9d7738);color:#182235;width:44px;height:44px;border-radius:13px;display:grid;place-items:center;font-size:22px;font-weight:bold}.brand b{font-size:19px}.brand small{display:block;color:var(--muted);font-size:10px;letter-spacing:2px}.state{color:#65d2a7;font-size:12px}main{min-height:72vh;display:grid;place-items:center}.login{width:min(100%,430px);padding:30px;background:linear-gradient(155deg,#192a42,#111c2e);border:1px solid var(--line);border-radius:22px;box-shadow:0 24px 70px #0005}.gold{color:var(--gold);font-size:12px}.login h1{font-size:25px;margin:12px 0 8px}.muted{color:var(--muted);font-size:13px;line-height:1.8}.field{display:block;margin:17px 0}.field span{display:block;font-size:13px;margin-bottom:8px}.field input{width:100%;padding:14px;border:1px solid #3a4d66;border-radius:11px;background:#0b1626;color:white;font:inherit}.field input:focus{outline:2px solid #d8b46a66;border-color:var(--gold)}button{font:inherit;cursor:pointer}.primary{width:100%;padding:14px;border:0;border-radius:11px;background:linear-gradient(100deg,#e4c47d,#c69c50);color:#172235;font-weight:bold}.primary:disabled{opacity:.6}.error{color:#ffaaaa;font-size:13px;min-height:22px;margin-top:12px}.dash{width:100%;align-self:start}.welcome{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:22px}.welcome h1{margin:0 0 6px;font-size:23px}.logout{padding:10px 14px;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--text)}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:13px}.tile,.section{padding:18px;border:1px solid var(--line);border-radius:15px;background:var(--panel)}.tile small{color:var(--muted)}.tile strong{display:block;font-size:24px;margin-top:12px}.section{margin-top:14px}
[hidden]{display:none!important}.section h2{font-size:15px;margin:0 0 13px}.pills{display:flex;flex-wrap:wrap;gap:8px}.pill{padding:8px 11px;background:#1a2a40;border:1px solid #344962;border-radius:9px;font-size:13px}.list .item{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--line);font-size:13px}.notice{margin-top:14px;padding:13px;border:1px solid #66532e;border-radius:11px;color:#e5c987;background:#3a301d55;font-size:12px;line-height:1.8}@media(max-width:650px){.wrap{padding:15px}.login{padding:23px}.grid{grid-template-columns:1fr 1fr}.welcome h1{font-size:19px}}

.app-layout{display:grid;grid-template-columns:minmax(0,1fr) 238px;grid-template-areas:"content sidebar";gap:16px;align-items:start;direction:ltr}
.app-content{grid-area:content;min-width:0;direction:rtl}
.app-sidebar{grid-area:sidebar;direction:rtl;position:sticky;top:14px;padding:14px;border:1px solid var(--line);border-radius:16px;background:linear-gradient(180deg,#172940,#111d2e);max-height:calc(100vh - 28px);overflow:auto}
.app-sidebar-title{font-size:13px;color:var(--gold);font-weight:bold;padding:7px 9px 12px}
.app-nav{display:grid;gap:6px}
.app-nav button{width:100%;text-align:right;padding:11px 12px;border:1px solid transparent;border-radius:10px;background:transparent;color:var(--text);font:inherit;font-size:13px}
.app-nav button:hover{background:#20344d}
.app-nav button.active{background:#263b55;border-color:#806b43;color:#f0d99f}
.app-menu-toggle{display:none}
.app-sidebar-backdrop{display:none}
@media(max-width:760px){
.app-layout{display:block;direction:rtl}
.app-menu-toggle{display:inline-flex;align-items:center;gap:7px;padding:9px 12px;margin:0 0 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--text)}
.app-sidebar{position:fixed;z-index:30;top:0;right:0;bottom:0;width:min(82vw,300px);max-height:none;border-radius:0 0 0 16px;transform:translateX(110%);transition:transform .2s ease}
.app-sidebar.open{transform:translateX(0)}
.app-sidebar-backdrop{position:fixed;inset:0;background:#0009;z-index:29}
.app-sidebar-backdrop.show{display:block}
}
</style></head><body><div class="wrap"><header class="top"><div class="brand"><div class="mark">W</div><div><b>ويكي بزنس</b><small>WIKI BUSINESS</small></div></div><div class="state" id="state">● النظام جاهز</div></header><main>
<section class="login" id="login"><div class="gold">نظام إدارة الصرافة والحوالات</div><h1>مرحباً بعودتك</h1><p class="muted">سجّل الدخول للوصول إلى مساحة العمل الخاصة بالشركة.</p><form id="form"><label class="field"><span>اسم المستخدم</span><input id="username" autocomplete="username" required maxlength="100"></label><label class="field"><span>كلمة المرور</span><input id="password" type="password" autocomplete="current-password" required maxlength="200"></label><button class="primary" id="submit">تسجيل الدخول</button><div class="error" id="error" role="alert"></div></form></section>
<section class="dash" id="dash" hidden><div class="welcome"><div><h1 id="welcome">لوحة التحكم</h1><div class="muted">البيانات الأساسية للنظام</div></div><button class="logout" id="logout">تسجيل الخروج</button></div><div class="grid"><div class="tile"><small>الفروع</small><strong id="bc">—</strong></div><div class="tile"><small>العملات</small><strong id="cc">—</strong></div><div class="tile"><small>الحسابات</small><strong id="ac">—</strong></div></div><div class="section"><h2>الفروع</h2><div class="pills" id="branches"></div></div><div class="section" id="currenciesSection"><h2>العملات</h2><div class="pills" id="currencies"></div><div id="currencyPositionSection" hidden><h2>ميزان الليرة السورية واليورو – للمدير</h2><p class="muted">يقارن أصول الشركة والتزاماتها بكل عملة على حدة. يشمل النقد والأرصدة المستحقة للشركة لدى الآخرين، ويستبعد حسابات المقاصة والأرصدة الافتتاحية المقابلة.</p><div id="currencyPositionWarning" class="notice" hidden></div><div id="currencyPositionCards" class="grid"></div><div class="section"><h2>تفصيل الأصول والالتزامات</h2><div id="currencyPositionRows" class="list"></div></div><div class="muted" id="currencyPositionSummary"></div></div></div><div class="section" id="fiatInventorySection" hidden><h2>تكلفة مخزون العملات – للمدير</h2><p class="muted">المتوسط المتحرك بالدولار. العملات المدعومة: USD وEUR وSYP. الأرصدة الافتتاحية تُدخل من الجرد الفعلي ولا تستخدم أرصدة الاختبار.</p><div class="section"><h3>إدخال رصيد افتتاحي</h3><form id="fiatOpeningForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field" style="grid-column:1/-1"><span>الحساب</span><select id="fiatOpeningAccount" required style="width:100%;padding:12px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"></select></label><label class="field"><span>العملة</span><select id="fiatOpeningCurrency" required><option value="USD">USD · دولار</option><option value="EUR">EUR · يورو</option><option value="SYP">SYP · ليرة سورية</option></select></label><label class="field"><span>الكمية الموجودة فعلياً</span><input id="fiatOpeningQuantity" inputmode="decimal" required placeholder="الكمية"></label><label class="field"><span>متوسط التكلفة بالدولار لكل وحدة</span><input id="fiatOpeningAverage" inputmode="decimal" required placeholder="مثال: 1.08"></label><label class="field" style="grid-column:1/-1"><span>سبب / مرجع الجرد</span><input id="fiatOpeningReason" maxlength="300" required placeholder="جرد افتتاحي بتاريخ ..."></label><div style="grid-column:1/-1"><button class="primary" id="fiatOpeningSubmit" type="submit">حفظ الرصيد الافتتاحي</button><div class="error" id="fiatOpeningError" role="status"></div></div></form></div><div class="section"><h3>تفعيل احتساب التكلفة</h3><p class="muted">لن يبدأ النظام باحتساب التكلفة على العمليات الجديدة حتى يُدخل المدير أرصدة العملات المفعلة لكل صندوق ومحفظة ثم يعتمد التفعيل. بعد التفعيل، لا يمكن تعديل الافتتاحي مباشرة.</p><input id="fiatActivationReason" maxlength="300" placeholder="سبب اعتماد الجرد وتاريخ بدء التكلفة"><button class="logout" id="fiatActivateButton" type="button" style="margin-top:8px">اعتماد الجرد وبدء احتساب التكلفة</button><div class="muted" id="fiatActivationStatus"></div></div><div class="section"><h3>ملخص تكلفة المخزون</h3><div id="fiatInventorySummary" class="grid"></div><div id="fiatInventoryRows" class="list"></div></div></div><div class="section" id="cashOperationSection"><h2>تسجيل إيداع أو سحب</h2><p class="muted">تُسجّل العملية مباشرة بقيد محاسبي، ويُحدّث رصيد الصندوق ورصيد الحساب وكشف الحركات.</p><form id="cashOperationForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>نوع العملية</span><select id="cashOperationType" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="DEPOSIT">إيداع من العميل إلى الصندوق</option><option value="WITHDRAWAL">سحب من الصندوق للعميل</option></select></label><label class="field"><span>الحساب *</span><select id="cashParty" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>الصندوق *</span><select id="cashbox" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>العملة *</span><select id="cashCurrency" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>المبلغ *</span><input id="cashAmount" inputmode="decimal" autocomplete="off" placeholder="مثال: 250.00" required maxlength="22"></label><label class="field"><span>البيان</span><input id="cashDescription" maxlength="500" placeholder="وصف مختصر للعملية"></label><div style="grid-column:1/-1"><button class="primary" id="cashSubmit" type="submit">تسجيل العملية</button><div class="error" id="cashError" role="status"></div></div></form></div><div class="section" id="expenseSection"><h2>تسجيل مصروف يومي</h2><p class="muted">يُخصم المصروف مباشرة من الصندوق المحدد ويُسجّل في قيد محاسبي مستقل.</p><form id="expenseForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>الصندوق *</span><select id="expenseCashbox" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>التصنيف *</span><select id="expenseCategory" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="SALARIES">رواتب</option><option value="RENT">إيجار</option><option value="ELECTRICITY">كهرباء</option><option value="INTERNET">إنترنت</option><option value="TRANSPORT">نقل</option><option value="HOSPITALITY">ضيافة</option><option value="OTHER">أخرى</option></select></label><label class="field"><span>العملة *</span><select id="expenseCurrency" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>المبلغ *</span><input id="expenseAmount" inputmode="decimal" autocomplete="off" placeholder="0.00" maxlength="22" required></label><label class="field" style="grid-column:1/-1"><span>البيان *</span><input id="expenseDescription" maxlength="500" required placeholder="تفاصيل المصروف"></label><div style="grid-column:1/-1"><button class="primary" id="expenseSubmit" type="submit">تسجيل المصروف</button><div class="error" id="expenseError" role="status"></div></div></form></div><div class="section" id="expenseReportSection" hidden><h2>تقرير المصاريف – للمدير</h2><p class="muted">ملخص المصاريف حسب التصنيف والفرع والعملة.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><input id="expenseFrom" type="text" inputmode="numeric" placeholder="من تاريخ: 1/1/2026" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><input id="expenseTo" type="text" inputmode="numeric" placeholder="إلى تاريخ: 1/2/2026" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><button class="logout" id="expenseReportRefresh" type="button">تحديث التقرير</button></div><div class="muted" id="expenseReportSummary" style="margin:10px 0"></div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:520px;font-size:12px"><thead><tr style="color:var(--gold);text-align:right"><th style="padding:9px">الفرع</th><th style="padding:9px">التصنيف</th><th style="padding:9px">العملة</th><th style="padding:9px">عدد العمليات</th><th style="padding:9px">الإجمالي</th></tr></thead><tbody id="expenseReportRows"></tbody></table></div></div><div class="section" id="financialReportSection" hidden><h2>تقرير الأرباح والمصاريف والرسوم البيانية – للمدير</h2><p class="muted">صافي الربح = الإيرادات + أرباح USDT المحققة − المصاريف. كل عملة مستقلة، ولا يتم جمع العملات المختلفة.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><input id="financialFrom" type="date" aria-label="من تاريخ" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><input id="financialTo" type="date" aria-label="إلى تاريخ" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><button class="logout" id="financialRefresh" type="button">تحديث التقرير</button></div><div class="muted" id="financialSummaryText"></div><div id="financialSummaryRows" class="grid" style="margin-top:10px"></div><div class="section"><h2>مقارنة الإيرادات والمصاريف وصافي الربح حسب العملة</h2><div id="financialCharts" class="grid"></div></div><div class="grid"><div class="section"><h2>مصادر الإيرادات</h2><div id="financialIncomeSources" class="list"></div></div><div class="section"><h2>المصاريف حسب التصنيف</h2><div id="financialExpenseCategories" class="list"></div></div></div><div class="section"><h2>الحركة اليومية لصافي الربح</h2><div id="financialTrend" class="list"></div></div></div><div class="section" id="cashMovementReportSection" hidden><h2>تقرير حركة الصناديق والمحافظ – للمدير</h2><p class="muted">الحركات المرحلة فعلياً خلال الفترة، مع فصل كل عملة وكل صندوق أو محفظة. القيود المعكوسة لا تُحتسب كحركة أصلية.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><input id="cashReportFrom" type="date" aria-label="من تاريخ" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><input id="cashReportTo" type="date" aria-label="إلى تاريخ" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><select id="cashReportBranch" aria-label="الفرع" style="flex:1;min-width:130px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><option value="">كل الفروع</option></select><select id="cashReportCurrency" aria-label="العملة" style="flex:1;min-width:110px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><option value="">كل العملات</option></select><button class="logout" id="cashReportRefresh" type="button">عرض التقرير</button></div><div class="muted" id="cashReportSummary" style="margin:10px 0"></div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:850px;font-size:12px"><thead><tr style="color:var(--gold);text-align:right"><th style="padding:9px">الفرع</th><th style="padding:9px">الصندوق / المحفظة</th><th style="padding:9px">النوع</th><th style="padding:9px">العملة</th><th style="padding:9px">نوع القيد</th><th style="padding:9px">عدد القيود</th><th style="padding:9px">داخل</th><th style="padding:9px">خارج</th><th style="padding:9px">الصافي</th></tr></thead><tbody id="cashReportRows"></tbody></table></div></div><div class="section" id="reconciliationSection"><h2>مطابقة الصناديق والمحافظ</h2><p class="muted">أدخل الرصيد الفعلي المعدود لكل عملة. يحسب النظام الفرق مقارنة برصيد الدفاتر ويحفظ المطابقة دون تعديل القيود المحاسبية.</p><form id="reconciliationForm"><label class="field"><span>الصندوق أو المحفظة *</span><select id="reconciliationAccount" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><div id="reconciliationBalances" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><div class="muted">اختر الصندوق لتحميل أرصدته.</div></div><label class="field"><span>ملاحظات المطابقة</span><input id="reconciliationNotes" maxlength="500" placeholder="مثلاً: جرد نهاية اليوم"></label><button class="primary" id="reconciliationSubmit" type="submit">حفظ المطابقة</button><div class="error" id="reconciliationError" role="status"></div></form><div class="section"><h2>آخر عمليات المطابقة</h2><div id="reconciliationHistory" class="list"><div class="muted">لا توجد عمليات مطابقة بعد.</div></div></div></div><div class="section" id="exchangeSection"><h2>عمليات الصرافة</h2><p class="muted">الخانة الأولى هي العملة التي استلمناها من العميل، والثانية العملة التي دفعناها له. أدخل المبلغين يدوياً؛ ويحسب النظام سعر الصرف للتقارير. عند استخدام عملة غير مضافة، تُفعّل لهذا الحساب المختار فقط.</p><form id="exchangeForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field" style="grid-column:1/-1"><span>الحساب أو الصندوق *</span><select id="exchangeAccount" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>استلمنا من العميل – العملة *</span><select id="exchangeReceivedCurrency" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>المبلغ المستلم *</span><input id="exchangeReceivedAmount" inputmode="decimal" placeholder="مثال: 1000" maxlength="22" required></label><label class="field"><span>دفعنا للعميل – العملة *</span><select id="exchangePaidCurrency" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>المبلغ المدفوع *</span><input id="exchangePaidAmount" inputmode="decimal" placeholder="مثال: 920" maxlength="22" required></label><div id="exchangeRatePreview" class="muted" style="grid-column:1/-1;padding:12px;border:1px solid var(--line);border-radius:10px">أدخل المبلغين لاحتساب سعر الصرف الفعلي.</div><label class="field" style="grid-column:1/-1"><span>البيان أو الملاحظات</span><input id="exchangeDescription" maxlength="500" placeholder="ملاحظات اختيارية"></label><div style="grid-column:1/-1"><button class="primary" id="exchangeSubmit" type="submit">تسجيل عملية الصرافة</button><div class="error" id="exchangeError" role="status"></div></div></form><div class="section"><h2>تقارير عمليات الصرافة</h2><div class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:8px"><label class="field"><span>من تاريخ</span><input id="exchangeFrom" type="date" style="width:100%;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"></label><label class="field"><span>إلى تاريخ</span><input id="exchangeTo" type="date" style="width:100%;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"></label><label class="field" style="grid-column:1/-1"><span>الحساب</span><select id="exchangeReportAccount" style="width:100%;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><option value="">كل الحسابات</option></select></label></div><button class="logout" id="exchangeReportRefresh" type="button">تحديث التقارير</button><div class="muted" id="exchangeReportSummary" style="margin:12px 0">إجماليات كل زوج عملات، ومتوسط السعر الموزون، وأعلى وأدنى سعر، وسجل العمليات.</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:760px;font-size:12px"><thead><tr style="color:var(--gold);text-align:right"><th style="padding:9px">الحساب</th><th style="padding:9px">زوج العملات</th><th style="padding:9px">العدد</th><th style="padding:9px">إجمالي المستلم</th><th style="padding:9px">إجمالي المدفوع</th><th style="padding:9px">المتوسط الموزون</th><th style="padding:9px">أعلى سعر</th><th style="padding:9px">أدنى سعر</th></tr></thead><tbody id="exchangeAggregateRows"></tbody></table></div><h2 style="margin-top:18px">سجل العمليات التفصيلي</h2><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:850px;font-size:12px"><thead><tr style="color:var(--gold);text-align:right"><th style="padding:9px">التاريخ والوقت</th><th style="padding:9px">الحساب</th><th style="padding:9px">استلمنا</th><th style="padding:9px">دفعنا</th><th style="padding:9px">السعر</th><th style="padding:9px">الموظف</th><th style="padding:9px">البيان</th><th style="padding:9px">رقم القيد</th></tr></thead><tbody id="exchangeDetailRows"></tbody></table></div></div></div><div class="section" id="remittanceSection"><h2>تسجيل حوالة</h2><p class="muted">أدخل الإجمالي عند المرسل والمستلم شاملاً الأجور. يحسب النظام الربح أو الخسارة بالدولار ويسجل المبلغ على حساب المرسل «عليه» ومبلغ المستلم «له».</p><form id="remittanceForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field" id="remitSenderAccountWrap"><span>العميل المرسل *</span><select id="remitSender" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field" id="remitSenderNameWrap" style="display:none"><span>اسم المرسل *</span><input id="remitSenderName" maxlength="200" autocomplete="off" placeholder="اسم الشخص الذي أودع النقد"></label><label class="field"><span>الحساب المستلم *</span><select id="remitBroker" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>طريقة الدفع *</span><select id="remitPaymentMethod" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="BALANCE">من رصيد العميل</option><option value="CASH">نقداً في صندوق الشركة</option></select></label><label class="field" id="remitCashboxWrap" style="display:none"><span>صندوق استلام النقد *</span><select id="remitCashbox" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>عملة المرسل *</span><select id="remitFromCurrency" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>عملة المستلم *</span><select id="remitToCurrency" required style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>إجمالي المبلغ عند المرسل شاملاً الأجور *</span><input id="remitFromAmount" inputmode="decimal" autocomplete="off" placeholder="0.00" maxlength="22" required></label><label class="field"><span>إجمالي المبلغ عند المستلم شاملاً الأجور *</span><input id="remitToAmount" inputmode="decimal" autocomplete="off" placeholder="0.00" maxlength="22" required></label><label class="field" id="remitFromRateWrap"><span>قيمة وحدة عملة المرسل بالدولار *</span><input id="remitFromRate" inputmode="decimal" placeholder="مثال: 1.08" maxlength="22"></label><label class="field" id="remitToRateWrap"><span>قيمة وحدة عملة المستلم بالدولار *</span><input id="remitToRate" inputmode="decimal" placeholder="مثال: 1.08" maxlength="22"></label><div class="tile" style="grid-column:1/-1"><small>الربح / الخسارة المحسوبة بالدولار</small><strong id="remitProfitPreview">—</strong><div class="muted" id="remitUsdValues">أدخل المبالغ وأسعار التحويل لإظهار النتيجة.</div></div><label class="field" style="grid-column:1/-1"><span>البيان (اختياري)</span><input id="remitDescription" maxlength="500" placeholder="رقم الحوالة أو ملاحظة مختصرة"></label><div style="grid-column:1/-1"><button class="primary" id="remitSubmit" type="submit">تسجيل الحوالة</button><div class="error" id="remitError" role="status"></div></div></form></div><div class="section" id="transferSection"><h2>التحويل بين الصناديق</h2><p class="muted">تُخصم الأموال عند تسليمها للناقل، ولا تضاف إلى الصندوق الآخر إلا بعد تأكيد الاستلام الفعلي. يمكن تسجيل الاستلام على دفعات.</p><form id="cashTransferDispatchForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>الصندوق المرسل *</span><select id="ctFrom" required></select></label><label class="field"><span>الصندوق المستلم *</span><select id="ctTo" required></select></label><label class="field"><span>العملة *</span><select id="ctCurrency" required></select></label><label class="field"><span>المبلغ المسلم للناقل *</span><input id="ctAmount" inputmode="decimal" maxlength="22" required placeholder="0.00"></label><label class="field"><span>اسم ناقل الأموال *</span><input id="ctCarrier" maxlength="120" required placeholder="اسم الشخص الذي سينقل المبلغ"></label><label class="field"><span>البيان</span><input id="ctDescription" maxlength="500" placeholder="ملاحظة أو مرجع التحويل"></label><div style="grid-column:1/-1"><button class="primary" id="ctDispatchSubmit" type="submit">تأكيد تسليم الأموال للناقل</button><div class="error" id="ctDispatchMessage" role="status"></div></div></form><div class="section"><h2>التحويلات بالطريق والاستلام</h2><p class="muted">يعرض المبلغ المرسل والمستلم والفرق المتبقي واسم الناقل. عند الاستلام الجزئي يبقى الفرق بالطريق ولا يُضاف إلى الصندوق.</p><div id="cashTransfersList" class="list">جارٍ تحميل التحويلات...</div></div><div hidden><form id="transferForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><input type="hidden" id="transferMode" value="INTERNAL_CASH"><label class="field" id="transferDirectionWrap"><span>اتجاه التحويل</span><select id="transferDirection" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="COMPANY_TO_PARTY">من الشركة إلى الطرف</option><option value="PARTY_TO_COMPANY">من الطرف إلى الشركة</option></select></label><label class="field" id="transferSenderWrap"><span id="transferSenderLabel">من الحساب / الصندوق *</span><select id="transferSender" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field" id="transferReceiverWrap"><span id="transferReceiverLabel">إلى الحساب / الصندوق *</span><select id="transferReceiver" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field" id="transferCashboxWrap"><span>صندوق الشركة *</span><select id="transferCashbox" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>عملة المرسل *</span><select id="transferFromCurrency" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field" id="transferToCurrencyWrap"><span>عملة المستلم *</span><select id="transferToCurrency" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>المبلغ المرسل *</span><input id="transferFromAmount" inputmode="decimal" placeholder="0.00" maxlength="22"></label><label class="field" id="transferToAmountWrap"><span>المبلغ المستلم *</span><input id="transferToAmount" inputmode="decimal" placeholder="0.00" maxlength="22"></label><div id="transferChargesWrap" style="grid-column:1/-1;display:none"><div class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>عمولة العميل (اختياري)</span><input id="transferCommissionAmount" inputmode="decimal" value="0" placeholder="0.00" maxlength="22"></label><label class="field"><span>عملة العمولة</span><select id="transferCommissionCurrency" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>العميل الذي يدفع العمولة</span><select id="transferCommissionPayer" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>طريقة تحصيل العمولة</span><select id="transferCommissionMethod" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="CASHBOX">نقداً في صندوق الشركة</option><option value="ON_ACCOUNT">على حساب العميل</option></select></label><label class="field" id="transferCommissionCashboxWrap"><span>صندوق تحصيل العمولة</span><select id="transferCommissionCashbox" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>مصاريف الوسيط (اختياري)</span><input id="transferBrokerAmount" inputmode="decimal" value="0" placeholder="0.00" maxlength="22"></label><label class="field"><span>عملة مصاريف الوسيط</span><select id="transferBrokerCurrency" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label><label class="field"><span>حساب الشركة / الوسيط</span><select id="transferBrokerAccount" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"></select></label></div><p class="muted">تُسجّل العمولة كإيراد، ومصاريف الوسيط كنفقة تخصم من رصيد الشركة لديه، وكل منهما بقيد مستقل مرتبط بالحوالة.</p></div><label class="field" style="grid-column:1/-1"><span>البيان</span><input id="transferDescription" maxlength="500" placeholder="وصف مختصر للتحويل"></label><div style="grid-column:1/-1"><button class="primary" id="transferSubmit" type="submit">تسجيل التحويل</button><div class="error" id="transferError" role="status"></div></div></form></div></div><div class="section" id="addCustomerSection"><h2>إضافة حساب عميل</h2><form id="accountForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>اسم الحساب *</span><input id="accName" required maxlength="200" placeholder="مثال: أحمد محمد"></label><label class="field"><span>نوع الحساب</span><select id="accType" class="field input" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="CUSTOMER">عميل</option><option value="COMPANY">شركة</option></select></label><label class="field"><span>رقم الحساب (اختياري)</span><input id="accCode" maxlength="80"></label><label class="field"><span>الفرع (اختياري)</span><select id="accBranch" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="">بدون فرع</option></select></label><label class="field"><span>رقم الهاتف</span><input id="accPhone" maxlength="80"></label><label class="field"><span>ملاحظات</span><input id="accNotes" maxlength="1000"></label><div style="grid-column:1/-1"><button class="primary" id="accSubmit" type="submit">حفظ حساب العميل</button><div class="error" id="accError" role="alert"></div></div></form></div><div class="section"><h2>الحسابات المسجلة</h2><div class="list" id="accounts"></div></div><div class="section" id="accountDetail" hidden><div class="welcome"><h2 id="detailTitle">بطاقة الحساب</h2><button class="logout" id="detailClose" type="button">إغلاق</button></div><div class="muted" id="detailMeta"></div><div class="grid" id="detailBalances"></div><div class="section" id="currencyTools"><h2>عملات الحساب</h2><p class="muted">الدولار USD مضاف تلقائياً. يمكنك إضافة العملات التي يتعامل بها هذا الحساب فقط.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><select id="addCurrencySelect" style="flex:1;min-width:150px;padding:12px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:10px"></select><button class="logout" id="addCurrencyButton" type="button">إضافة العملة</button></div><div class="error" id="currencyError" role="status"></div></div><div class="section" id="statementSection"><h2>كشف الحركات</h2><p class="muted">اختر العملة والفترة، ثم اضغط «عرض الكشف». التاريخ بالأرقام: يوم/شهر/سنة.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><select id="statementCurrency" aria-label="العملة" style="flex:1;min-width:120px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><option value="">كل العملات المضافة</option></select><input id="statementFrom" type="text" inputmode="numeric" autocomplete="off" placeholder="من تاريخ: 1/1/2026" aria-label="من تاريخ، يوم/شهر/سنة" style="flex:1;min-width:145px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><input id="statementTo" type="text" inputmode="numeric" autocomplete="off" placeholder="إلى تاريخ: 1/2/2026" aria-label="إلى تاريخ، يوم/شهر/سنة" style="flex:1;min-width:145px;padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px"><button class="logout" id="statementRefresh" type="button">عرض الكشف</button></div><div class="muted" id="statementSummary" style="margin-bottom:10px">جاري تحميل كشف الحركات...</div><div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;min-width:850px;font-size:12px"><thead><tr style="color:var(--gold);text-align:right"><th style="padding:10px">التاريخ</th><th style="padding:10px">رقم القيد</th><th style="padding:10px">البيان</th><th style="padding:10px">العملة</th><th style="padding:10px">حركة له</th><th style="padding:10px">حركة عليه</th><th style="padding:10px">رصيد له</th><th style="padding:10px">رصيد عليه</th></tr></thead><tbody id="statementRows"></tbody></table></div><div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px"><button class="logout" id="statementPrev" type="button">السابق</button><span class="muted" id="statementPage">1</span><button class="logout" id="statementNext" type="button">التالي</button></div></div></div><div class="notice">وضع تجريبي على قاعدة التطوير فقط. استخدم أسماء وبيانات وهمية، ولا تدخل أرصدة أو بيانات عملاء حقيقية. إنشاء الحساب وتعديل بياناته لا ينشئ حركات أو أرصدة محاسبية.</div></section>
</main></div><script>
const $=x=>document.getElementById(x);let token=sessionStorage.getItem("wiki_token")||"";
$("form").addEventListener("submit",async e=>{e.preventDefault();$("submit").disabled=true;$("submit").textContent="جارٍ التحقق...";$("error").textContent="";try{const d=await api("/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:$("username").value.trim(),password:$("password").value})});token=d.token;sessionStorage.setItem("wiki_token",token);dashView();await load()}catch(err){token="";sessionStorage.removeItem("wiki_token");loginView(err.message)}finally{$("submit").disabled=false;$("submit").textContent="تسجيل الدخول"}});
window.addEventListener("error",e=>{const box=document.getElementById("error");if(box)box.textContent="خطأ في تشغيل الواجهة: "+(e.message||"تعذر تشغيل جزء من الصفحة");});function translateApiError(d,status){const codes={invalid_credentials:"اسم المستخدم أو كلمة المرور غير صحيحة.",unauthorized:"انتهت الجلسة، سجّل الدخول مجدداً.",internal_server_error:"حدث خطأ داخلي في النظام. حاول مجدداً، وإذا تكرر أبلغ المدير.",not_found:"الطلب أو البيانات المطلوبة غير موجودة.",account_not_found:"الحساب غير موجود.",account_or_currency_not_available:"الحساب أو العملة غير متاحين أو أن الحساب موقوف.",invalid_amount_precision:"عدد المنازل العشرية لا يناسب العملة المحددة.",invalid_exchange_data:"تحقق من الحساب والعملتين والمبلغين؛ يجب أن تكون العملتان مختلفتين والمبلغان أكبر من الصفر.",exchange_account_not_available:"الحساب المحدد غير موجود أو موقوف.",exchange_currency_not_available:"إحدى العملتين غير مفعلة لهذا الحساب.",exchange_rejected:"لم تُقبل عملية الصرافة. تحقق من الرصيد المتاح والحساب والعملات والمبالغ.",operation_rejected:"لم تُقبل العملية. تحقق من الرصيد المتاح والحساب والعملة والمبلغ.",expense_rejected:"لم يُقبل المصروف. تحقق من رصيد الصندوق والعملة والمبلغ.",transfer_rejected:"لم يُقبل التحويل. تحقق من الحسابات والعملات والمبالغ.",invalid_transfer_data:"بيانات التحويل غير مكتملة أو غير صحيحة.",invalid_transfer_mode:"نوع التحويل غير مدعوم.",invalid_currency:"رمز العملة غير صحيح.",currency_not_available:"العملة غير متاحة في النظام.",currency_not_enabled_for_account:"هذه العملة غير مفعلة لهذا الحساب.",idempotency_key_reused:"تعذر تنفيذ الطلب: مفتاح العملية مستخدم لطلب مختلف. أعد المحاولة.",request_in_progress:"الطلب السابق ما زال قيد المعالجة. انتظر قليلاً ولا تكرر التسجيل.",idempotency_key_required:"تعذر التحقق من رقم العملية. أعد المحاولة.",invalid_date_range:"الفترة الزمنية المحددة غير صحيحة.",invalid_account_data:"تحقق من بيانات الحساب المدخلة.",account_code_exists:"رقم الحساب مستخدم مسبقاً.",username_exists:"اسم المستخدم مستخدم مسبقاً.",invalid_user_data:"تحقق من بيانات المستخدم وكلمة المرور.",invalid_password:"كلمة المرور غير مطابقة للشروط المطلوبة.",current_password_incorrect:"كلمة المرور الحالية غير صحيحة.",cannot_disable_self:"لا يمكنك إيقاف حسابك أو تغيير صلاحية حسابك الحالي بهذه الطريقة.",last_active_manager:"لا يمكن إيقاف آخر مدير نشط في النظام.",reconciliation_currencies_mismatch:"يجب إدخال الرصيد الفعلي لكل العملات المفعلة للصندوق.",invalid_reconciliation_data:"تحقق من بيانات المطابقة المدخلة."};const raw=String(d?.message||"").trim();const cash=raw.match(/Insufficient cash balance:\\s*(.*?),\\s*currency\\s+([A-Z]{3,8}),\\s*available\\s+([0-9.]+),\\s*requested net outflow\\s+([0-9.]+)/i);if(cash){const fmt=v=>Number(v).toLocaleString("en-US",{maximumFractionDigits:6});const names={SYP:"الليرة السورية",USD:"الدولار الأمريكي",EUR:"اليورو",AED:"الدرهم الإماراتي",TRY:"الليرة التركية",USDT:"USDT"};const c=names[cash[2].toUpperCase()]||cash[2].toUpperCase();const available=Number(cash[3]),requested=Number(cash[4]),missing=Math.max(0,requested-available);return "رصيد الصندوق غير كافٍ لإتمام العملية.\\nالصندوق: "+cash[1]+".\\nالعملة: "+c+".\\nالرصيد المتاح: "+fmt(available)+" "+c+".\\nالمبلغ المطلوب إخراجه: "+fmt(requested)+" "+c+".\\nالمبلغ الناقص: "+fmt(missing)+" "+c+"."}if(raw&&/[\\u0600-\\u06FF]/.test(raw))return raw;return codes[d?.error]||"تعذر تنفيذ العملية. يرجى التحقق من البيانات والأرصدة والمحاولة مجدداً."}async function api(path,opts={}){const h={...(opts.headers||{})};if(token)h.Authorization="Bearer "+token;if(opts.method==="POST"&&(/^\/operations\//.test(path)||/^\/cash-transfers/.test(path))&&!h["Idempotency-Key"])h["Idempotency-Key"]=crypto.randomUUID();const r=await fetch(location.origin+path,{...opts,headers:h});const raw=await r.text();let d={};try{d=raw?JSON.parse(raw):{}}catch{d={raw}}if(!r.ok)throw Error(translateApiError(d,r.status)+" ("+r.status+")");return d}
function loginView(msg=""){$("login").hidden=false;$("dash").hidden=true;$("error").textContent=msg;$("state").textContent="● بانتظار تسجيل الدخول"}function dashView(){$("login").hidden=true;$("dash").hidden=false;$("state").textContent="● جلسة نشطة"}function pills(id,items,key){const el=$(id);el.replaceChildren();items.forEach(x=>{const s=document.createElement("span");s.className="pill";s.textContent=String(typeof x==="string"?x:(x[key]??x.code??x.name??"—"));el.append(s)});if(!items.length)el.textContent="لا توجد بيانات"}
let branchRows=[];let currencyRows=[];let accountRows=[];let cashboxRows=[];let reconciliationAccountRows=[];let exchangeAccountRows=[];let selectedAccountId=null;let currentUser=null;

function refreshExchangeForm(){const fill=(id,rows,label)=>{const el=$(id),prior=el.value;el.replaceChildren();rows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=label(x);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior};const accountSelect=$("exchangeAccount"),previousAccount=accountSelect.value;fill("exchangeAccount",exchangeAccountRows,x=>(x.branch_name?x.branch_name+" · ":"")+x.name+" · "+({CASHBOX:"صندوق",WALLET:"محفظة",CUSTOMER:"عميل",COMPANY:"شركة",EXCHANGER:"صراف"}[x.account_type]||x.account_type));if(!previousAccount){const rankous=exchangeAccountRows.find(x=>x.name.includes("رنكوس")&&x.account_type==="CASHBOX")||exchangeAccountRows.find(x=>x.name.includes("رنكوس"));if(rankous)accountSelect.value=rankous.id}for(const id of ["exchangeReceivedCurrency","exchangePaidCurrency"]){const el=$(id),prior=el.value;el.replaceChildren();currencyRows.filter(x=>x.is_active).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior;else{const preferred=id==="exchangeReceivedCurrency"?"USD":"SYP";if([...el.options].some(o=>o.value===preferred))el.value=preferred}}const report=$("exchangeReportAccount"),prior=report.value;report.replaceChildren();const all=document.createElement("option");all.value="";all.textContent="كل الحسابات";report.append(all);exchangeAccountRows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.name;report.append(o)});if([...report.options].some(o=>o.value===prior))report.value=prior;updateExchangePreview()}
function updateExchangePreview(){const received=Number($("exchangeReceivedAmount").value),paid=Number($("exchangePaidAmount").value),from=$("exchangeReceivedCurrency").value,to=$("exchangePaidCurrency").value,el=$("exchangeRatePreview");if(from&&to&&from===to){el.textContent="يجب اختيار عملتين مختلفتين.";return}if(received>0&&paid>0&&Number.isFinite(received)&&Number.isFinite(paid)){if(from==="USD"&&to==="SYP"){el.textContent="سعر الدولار مقابل الليرة السورية: "+(paid/received).toLocaleString("en-US",{maximumFractionDigits:8})+" ليرة سورية لكل 1 دولار.";return}if(from==="SYP"&&to==="USD"){el.textContent="سعر الدولار مقابل الليرة السورية: "+(received/paid).toLocaleString("en-US",{maximumFractionDigits:8})+" ليرة سورية لكل 1 دولار.";return}el.textContent="سعر الصرف الفعلي: "+(paid/received).toLocaleString("en-US",{maximumFractionDigits:8})+" "+to+" لكل 1 "+from+".";return}el.textContent="أدخل المبلغين لاحتساب سعر الصرف الفعلي."}
function ensureUserManagementUI(){
 let self=$("selfPasswordSection");
 if(!self){
  self=document.createElement("div");self.id="selfPasswordSection";self.className="section";
  self.innerHTML='<h2>تغيير كلمة المرور</h2><form id="selfPasswordForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>كلمة المرور الحالية</span><input id="selfCurrentPassword" type="password" autocomplete="current-password" required maxlength="200"></label><label class="field"><span>كلمة المرور الجديدة (10 أحرف على الأقل)</span><input id="selfNewPassword" type="password" autocomplete="new-password" required minlength="10" maxlength="200"></label><div style="grid-column:1/-1"><button class="primary" type="submit">تحديث كلمة المرور</button><div id="selfPasswordMessage" class="error" role="status"></div></div></form>';
  $("dash").append(self);
  $("selfPasswordForm").addEventListener("submit",async e=>{e.preventDefault();const msg=$("selfPasswordMessage");try{await api("/me/password",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({current_password:$("selfCurrentPassword").value,new_password:$("selfNewPassword").value})});token="";sessionStorage.removeItem("wiki_token");$("selfPasswordForm").reset();loginView("تم تغيير كلمة المرور. سجّل الدخول مجدداً.")}catch(err){msg.textContent=err.message}});
 }
 let admin=$("userManagementSection");
 if(!admin){
  admin=document.createElement("div");admin.id="userManagementSection";admin.className="section";
  admin.innerHTML='<h2>إدارة المستخدمين – المدير</h2><p class="muted">إنشاء حسابات الموظفين والمديرين، وتفعيلها أو إيقافها، وإعادة تعيين كلمات المرور.</p><form id="userCreateForm" class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px"><label class="field"><span>اسم المستخدم</span><input id="newUsername" required minlength="3" maxlength="50" autocomplete="off"></label><label class="field"><span>الاسم الظاهر</span><input id="newDisplayName" required maxlength="100"></label><label class="field"><span>الدور</span><select id="newUserRole" style="width:100%;padding:14px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:11px"><option value="EMPLOYEE">موظف</option><option value="MANAGER">مدير</option></select></label><label class="field"><span>كلمة المرور الأولية (10 أحرف على الأقل)</span><input id="newUserPassword" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label><div style="grid-column:1/-1"><button class="primary" type="submit">إنشاء المستخدم</button><div id="userCreateMessage" class="error" role="status"></div></div></form><div class="section"><h2>المستخدمون الحاليون</h2><div id="userList" class="list"></div></div>';
  $("dash").append(admin);
  $("userCreateForm").addEventListener("submit",async e=>{e.preventDefault();const msg=$("userCreateMessage");try{await api("/users",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:$("newUsername").value.trim(),display_name:$("newDisplayName").value.trim(),role:$("newUserRole").value,password:$("newUserPassword").value})});$("userCreateForm").reset();msg.textContent="تم إنشاء المستخدم.";msg.style.color="#65d2a7";await loadUsers()}catch(err){msg.textContent=err.message;msg.style.color="#ffaaaa"}});
 }
 admin.hidden=currentUser?.role!=="MANAGER";
}
async function loadUsers(){
 if(currentUser?.role!=="MANAGER"||!$("userList"))return;
 const target=$("userList");target.replaceChildren();
 const options=[
  ["branchesSection","الفروع"],["currenciesSection","العملات"],
  ["cashOperationSection","الإيداع والسحب"],["expenseSection","المصروفات"],
  ["reconciliationSection","مطابقة الصناديق"],["remittanceSection","الحوالات"],
  ["transferSection","التحويل بين الصناديق"],["exchangeSection","عمليات الصرافة"],
  ["accountsManagementSection","الحسابات والعملاء"],["addCustomerSection","إضافة حساب عميل"]
 ];
 try{
  const result=await api("/users");
  result.data.forEach(u=>{
   const row=document.createElement("div");row.className="item";row.style.gap="10px";row.style.flexWrap="wrap";
   const wrap=document.createElement("div");wrap.style.cssText="display:grid;gap:8px;flex:1;min-width:220px";
   const label=document.createElement("strong");label.textContent=u.display_name+" · "+u.username+" · "+(u.role==="MANAGER"?"مدير":"موظف")+" · "+(u.is_active?"نشط":"موقوف");
   wrap.append(label);
   const actions=document.createElement("div");actions.style.cssText="display:flex;gap:6px;flex-wrap:wrap";
   const toggle=document.createElement("button");toggle.type="button";toggle.className="logout";toggle.textContent=u.is_active?"إيقاف":"تفعيل";toggle.disabled=u.id===currentUser.id;
   toggle.onclick=async()=>{try{await api("/users/"+u.id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({is_active:!u.is_active})});await loadUsers()}catch(e){alert(e.message)}};
   const reset=document.createElement("button");reset.type="button";reset.className="logout";reset.textContent="إعادة تعيين كلمة المرور";
   reset.onclick=async()=>{const pw=prompt("أدخل كلمة المرور الجديدة (10 أحرف على الأقل) للمستخدم "+u.username);if(pw===null)return;if(pw.length<10){alert("كلمة المرور يجب ألا تقل عن 10 أحرف.");return}try{await api("/users/"+u.id+"/password",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({new_password:pw})});alert("تم تحديث كلمة المرور.")}catch(e){alert(e.message)}};
   actions.append(toggle,reset);
   if(u.role==="EMPLOYEE"){
    const details=document.createElement("details");details.style.cssText="width:100%;padding:10px;border:1px solid var(--line);border-radius:10px";
    const summary=document.createElement("summary");summary.textContent="تعديل صلاحيات الأقسام";summary.style.cursor="pointer";details.append(summary);
    const checks=document.createElement("div");checks.style.cssText="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:12px 0";
    const selected=new Set(u.section_permissions||[]);
    for(const [key,title] of options){const lab=document.createElement("label");lab.style.cssText="display:flex;align-items:center;gap:8px;font-size:13px";const cb=document.createElement("input");cb.type="checkbox";cb.value=key;cb.checked=selected.has(key);lab.append(cb,document.createTextNode(title));checks.append(lab)}
    const save=document.createElement("button");save.type="button";save.className="primary";save.style.width="auto";save.style.padding="9px 14px";save.textContent="حفظ الصلاحيات";
    const status=document.createElement("span");status.className="muted";status.style.marginRight="10px";
    save.onclick=async()=>{save.disabled=true;status.textContent="جارٍ الحفظ...";try{const permissions=Array.from(checks.querySelectorAll("input[type=checkbox]:checked")).map(x=>x.value);await api("/users/"+u.id+"/permissions",{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({section_permissions:permissions})});u.section_permissions=permissions;status.textContent="تم حفظ الصلاحيات.";status.style.color="#65d2a7"}catch(e){status.textContent=e.message;status.style.color="#ffaaaa"}finally{save.disabled=false}};
    details.append(checks,save,status);wrap.append(details);
   }else{
    const note=document.createElement("span");note.className="muted";note.textContent="المدير يمتلك جميع الأقسام تلقائياً.";wrap.append(note);
   }
   row.append(wrap,actions);target.append(row);
  });
  if(!result.data.length)target.textContent="لا يوجد مستخدمون.";
 }catch(e){target.textContent=e.message}
}

function refreshOperationCurrencies(){const party=accountRows.find(x=>x.id===$("cashParty").value);const cash=cashboxRows.find(x=>x.id===$("cashbox").value);const allowed=new Set((party?.currencies||[]).filter(code=>(cash?.currencies||[]).includes(code)));const select=$("cashCurrency");const prior=select.value;select.replaceChildren();currencyRows.filter(x=>x.is_active&&allowed.has(x.code)).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);select.append(o)});if([...select.options].some(o=>o.value===prior))select.value=prior;if(!select.options.length){const o=document.createElement("option");o.value="";o.textContent="لا توجد عملة مشتركة مضافة";select.append(o)}}
async function load(){const [me,b,c,a,k,ra,ex]=await Promise.all([api("/me"),api("/branches"),api("/currencies"),api("/accounts"),api("/cashboxes"),api("/reconciliation-accounts"),api("/exchange/accounts")]);currentUser=me.user;currentUser.sectionPermissions=new Set(me.section_permissions||[]);ensureUserManagementUI();$("expenseReportSection").hidden=me.user.role!=="MANAGER";$("financialReportSection").hidden=me.user.role!=="MANAGER";$("cashMovementReportSection").hidden=me.user.role!=="MANAGER";$("currencyPositionSection").hidden=me.user.role!=="MANAGER";$("fiatInventorySection").hidden=me.user.role!=="MANAGER";setupAppNavigation();$("welcome").textContent="أهلاً، "+me.user.display_name;$("bc").textContent=b.data.length;$("cc").textContent=c.data.length;$("ac").textContent=a.data.length;pills("branches",b.data,"name_ar");pills("currencies",c.data,"code");branchRows=b.data;currencyRows=c.data;accountRows=a.data;exchangeAccountRows=ex.data;refreshExchangeForm();loadExchangeReport();if(me.user.role==="MANAGER")loadFiatInventory();const reportBranch=$("cashReportBranch");reportBranch.replaceChildren();const allBranches=document.createElement("option");allBranches.value="";allBranches.textContent="كل الفروع";reportBranch.append(allBranches);b.data.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.name_ar||x.code;reportBranch.append(o)});const reportCurrency=$("cashReportCurrency");reportCurrency.replaceChildren();const allCurrencies=document.createElement("option");allCurrencies.value="";allCurrencies.textContent="كل العملات";reportCurrency.append(allCurrencies);c.data.forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code;reportCurrency.append(o)});cashboxRows=k.data;reconciliationAccountRows=ra.data;if(currentUser.role==="MANAGER"||currentUser.sectionPermissions.has("transferSection")){refreshCashTransferForm();await loadCashTransfers()}refreshTransferForm();refreshRemittanceForm();const reconciliationSelect=$("reconciliationAccount");reconciliationSelect.replaceChildren();reconciliationAccountRows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=(x.branch_name?x.branch_name+" · ":"")+x.name+(x.account_type==="WALLET"?" · محفظة":" · صندوق");reconciliationSelect.append(o)});const partySelect=$("cashParty");partySelect.replaceChildren();accountRows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.name+" · "+({CUSTOMER:"عميل",COMPANY:"شركة"}[x.account_type]||x.account_type);partySelect.append(o)});const cashSelect=$("cashbox");cashSelect.replaceChildren();cashboxRows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=(x.branch_name||x.name)+" · "+x.name;cashSelect.append(o)});refreshOperationCurrencies();const expenseCash=$("expenseCashbox");expenseCash.replaceChildren();cashboxRows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=(x.branch_name||x.name)+" · "+x.name;expenseCash.append(o)});refreshExpenseCurrencies();const bs=$("accBranch");bs.replaceChildren();const none=document.createElement("option");none.value="";none.textContent="بدون فرع";bs.append(none);b.data.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.name_ar||x.code;bs.append(o)});const root=$("accounts");root.replaceChildren();a.data.forEach(x=>{const row=document.createElement("div");row.className="item";const n=document.createElement("button"),t=document.createElement("span"),edit=document.createElement("button");n.textContent=(x.account_code?x.account_code+" · ":"")+x.name;n.type="button";n.className="account-name";n.style.cssText="border:0;background:transparent;color:var(--gold);font:inherit;font-weight:bold;text-align:right;padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:4px";n.onclick=()=>openAccountDetail(x.id);t.className="muted";t.textContent=({CUSTOMER:"عميل",COMPANY:"شركة"}[x.account_type]||x.account_type)+(x.is_active?"":" · موقوف");const detail=document.createElement("button");detail.textContent="فتح البطاقة";detail.className="logout";detail.type="button";detail.onclick=()=>openAccountDetail(x.id);edit.textContent="تعديل";edit.className="logout";edit.type="button";edit.onclick=async()=>{const name=prompt("اسم الحساب",x.name);if(name===null)return;const code=prompt("رقم الحساب (اتركه فارغاً لإزالته)",x.account_code||"");if(code===null)return;try{await api("/accounts/"+x.id,{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({name,account_code:code})});await load()}catch(e){alert(e.message)}};row.append(n,t,detail,edit);root.append(row)});if(!a.data.length)root.textContent="لا توجد حسابات مسجلة حالياً.";if(currentUser?.role==="MANAGER"||currentUser?.sectionPermissions?.has("reconciliationSection")){await refreshReconciliationBalances();await loadReconciliationHistory()}if(currentUser?.role==="MANAGER"){$("expenseReportSection").hidden=false;$("cashMovementReportSection").hidden=false;$("financialReportSection").hidden=false;await loadExpenseReport();await loadCashMovementReport();await loadFinancialReport();await loadCurrencyPositionReport();await loadUsers()}}

$("accountForm").addEventListener("submit",async e=>{e.preventDefault();$("accSubmit").disabled=true;$("accError").textContent="";try{await api("/accounts",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:$("accName").value.trim(),account_type:$("accType").value,account_code:$("accCode").value.trim()||null,branch_id:$("accBranch").value||null,phone:$("accPhone").value.trim()||null,notes:$("accNotes").value.trim()||null})});$("accountForm").reset();await load();$("accError").textContent="تم حفظ الحساب التجريبي.";$("accError").style.color="#65d2a7"}catch(err){$("accError").textContent=err.message;$("accError").style.color="#ffaaaa"}finally{$("accSubmit").disabled=false}});function refreshRemittanceForm(){const fillAccounts=(id,rows)=>{const el=$(id),prior=el.value;el.replaceChildren();rows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=x.name+" · "+({CUSTOMER:"عميل",COMPANY:"شركة"}[x.account_type]||x.account_type);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior};fillAccounts("remitSender",accountRows.filter(x=>x.account_type==="CUSTOMER"&&x.is_active));fillAccounts("remitBroker",accountRows.filter(x=>x.is_active));const fillCurrencies=(id,accountId)=>{const account=accountRows.find(x=>x.id===accountId),allowed=new Set(account?.currencies||[]),el=$(id),prior=el.value;el.replaceChildren();currencyRows.filter(x=>x.is_active&&allowed.has(x.code)).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior;else if([...el.options].some(o=>o.value==="USD"))el.value="USD";if(!el.options.length){const o=document.createElement("option");o.value="";o.textContent="لا توجد عملة مضافة لهذا الحساب";el.append(o)}};const cash=$("remitCashbox"),cashPrior=cash.value;cash.replaceChildren();cashboxRows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=(x.branch_name||"")+" · "+x.name;cash.append(o)});if([...cash.options].some(o=>o.value===cashPrior))cash.value=cashPrior;const paymentMethod=$("remitPaymentMethod").value;if(paymentMethod==="CASH"){const el=$("remitFromCurrency"),prior=el.value;el.replaceChildren();currencyRows.filter(x=>x.is_active&&["USD","EUR","SYP"].includes(x.code)).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior;else if([...el.options].some(o=>o.value==="USD"))el.value="USD";}else{fillCurrencies("remitFromCurrency",$("remitSender").value)}fillCurrencies("remitToCurrency",$("remitBroker").value);refreshRemittanceRates();updateRemittancePreview()}
function refreshRemittanceRates(){for(const [currencyId,wrapId,rateId] of [["remitFromCurrency","remitFromRateWrap","remitFromRate"],["remitToCurrency","remitToRateWrap","remitToRate"]]){const usd=$(currencyId).value==="USD";$(wrapId).style.display=usd?"none":"block";if(usd)$(rateId).value="1"}updateRemittancePreview()}
function updateRemittancePreview(){const parse=v=>/^\d+(?:\.\d{1,12})?$/.test(String(v).trim())&&Number(v)>0?Number(v):null;const fa=parse($("remitFromAmount").value),ta=parse($("remitToAmount").value),fr=$("remitFromCurrency").value==="USD"?1:parse($("remitFromRate").value),tr=$("remitToCurrency").value==="USD"?1:parse($("remitToRate").value);if(fa===null||ta===null||fr===null||tr===null){$("remitProfitPreview").textContent="—";$("remitUsdValues").textContent="أدخل المبالغ وأسعار التحويل لإظهار النتيجة.";return}const fv=fa*fr,tv=ta*tr,p=fv-tv;$("remitProfitPreview").textContent=(p>0?"+":"")+p.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" USD";$("remitProfitPreview").style.color=p<0?"#ffaaaa":"#65d2a7";$("remitUsdValues").textContent="قيمة المرسل: "+fv.toLocaleString("en-US",{maximumFractionDigits:4})+" USD · قيمة المستلم: "+tv.toLocaleString("en-US",{maximumFractionDigits:4})+" USD · "+(p>0?"ربح":p<0?"خسارة":"دون ربح أو خسارة")}
function refreshTransferChargeOptions(){const mode=$("transferMode").value,visible=mode==="DIRECT_PARTY"||mode==="CROSS_CURRENCY";$("transferChargesWrap").style.display=visible?"block":"none";const fill=(id,rows,label,empty)=>{const el=$(id),prior=el.value;el.replaceChildren();if(empty){const o=document.createElement("option");o.value="";o.textContent=empty;el.append(o)}rows.forEach(x=>{const o=document.createElement("option");o.value=x.value??x.id;o.textContent=label(x);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior};fill("transferCommissionCurrency",currencyRows.filter(x=>x.is_active),x=>x.code);fill("transferBrokerCurrency",currencyRows.filter(x=>x.is_active),x=>x.code);if([...$("transferBrokerCurrency").options].some(o=>o.value==="USD"))$("transferBrokerCurrency").value="USD";const parties=[{id:$("transferSender").value,name:accountRows.find(x=>x.id===$("transferSender").value)?.name||"المرسل"},{id:$("transferReceiver").value,name:accountRows.find(x=>x.id===$("transferReceiver").value)?.name||"المستلم"}].filter((x,i,a)=>x.id&&a.findIndex(y=>y.id===x.id)===i);fill("transferCommissionPayer",parties,x=>x.name,"اختر العميل الدافع");fill("transferCommissionCashbox",cashboxRows,x=>(x.branch_name||"")+" · "+x.name,"اختر صندوق التحصيل");fill("transferBrokerAccount",accountRows.filter(x=>x.account_type==="COMPANY"),x=>x.name,"اختر الشركة الوسيطة");$("transferCommissionCashboxWrap").style.display=$("transferCommissionMethod").value==="CASHBOX"?"block":"none";}
function refreshTransferForm(){const mode=$("transferMode").value;const partyModes=mode==="DIRECT_PARTY"||mode==="CROSS_CURRENCY";const cross=mode==="CROSS_CURRENCY";const company=mode==="COMPANY_PARTY";$("transferDirectionWrap").style.display=company?"block":"none";$("transferSenderWrap").style.display=mode==="INTERNAL_CASH"||partyModes?"block":"none";$("transferReceiverWrap").style.display=mode==="INTERNAL_CASH"||partyModes?"block":"none";$("transferCashboxWrap").style.display=company?"block":"none";$("transferToCurrencyWrap").style.display=cross?"block":"none";$("transferToAmountWrap").style.display=cross?"block":"none";$("transferSenderLabel").textContent=mode==="INTERNAL_CASH"?"الصندوق المرسل *":"الحساب المرسل *";$("transferReceiverLabel").textContent=mode==="INTERNAL_CASH"?"الصندوق المستلم *":"الحساب المستلم *";const fill=(id,rows,label)=>{const el=$(id),prior=el.value;el.replaceChildren();rows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=label(x);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior};fill("transferSender",mode==="INTERNAL_CASH"?cashboxRows:accountRows,x=>x.name);fill("transferReceiver",mode==="INTERNAL_CASH"?cashboxRows:accountRows,x=>x.name);fill("transferCashbox",cashboxRows,x=>(x.branch_name||"")+" · "+x.name);refreshTransferCurrencies();refreshTransferChargeOptions();}
function refreshTransferCurrencies(){const mode=$("transferMode").value,partyId=$("transferSender").value,cashId=$("transferCashbox").value;const getCurrencies=id=>{const p=accountRows.find(x=>x.id===id),c=cashboxRows.find(x=>x.id===id);return p?.currencies||c?.currencies||[]};let fromSet=[],toSet=[];if(mode==="INTERNAL_CASH"){fromSet=getCurrencies($("transferSender").value).filter(x=>getCurrencies($("transferReceiver").value).includes(x));toSet=fromSet;}else if(mode==="COMPANY_PARTY"){const partySet=getCurrencies(partyId),cashSet=getCurrencies(cashId);fromSet=$("transferDirection").value==="COMPANY_TO_PARTY"?cashSet.filter(x=>partySet.includes(x)):partySet.filter(x=>cashSet.includes(x));toSet=fromSet;}else if(mode==="DIRECT_PARTY"){fromSet=getCurrencies(partyId).filter(x=>getCurrencies($("transferReceiver").value).includes(x));toSet=fromSet;}else{fromSet=getCurrencies(partyId);toSet=getCurrencies($("transferReceiver").value);}const fill=(id,codes)=>{const el=$(id),prior=el.value;el.replaceChildren();currencyRows.filter(x=>x.is_active&&codes.includes(x.code)).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code;el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior;if(!el.options.length){const o=document.createElement("option");o.value="";o.textContent="لا توجد عملة مضافة";el.append(o)}};fill("transferFromCurrency",fromSet);fill("transferToCurrency",toSet);}
$("remitSender").onchange=()=>{refreshRemittanceForm()};$("remitBroker").onchange=()=>{refreshRemittanceForm()};$("remitPaymentMethod").onchange=()=>{const cash=$("remitPaymentMethod").value==="CASH";$("remitCashboxWrap").style.display=cash?"block":"none";$("remitSenderAccountWrap").style.display=cash?"none":"block";$("remitSenderNameWrap").style.display=cash?"block":"none";$("remitSender").required=!cash;$("remitSenderName").required=cash;refreshRemittanceForm()};$("remitCashbox").onchange=()=>refreshRemittanceForm();$("remitFromCurrency").onchange=refreshRemittanceRates;$("remitToCurrency").onchange=refreshRemittanceRates;["remitFromAmount","remitToAmount","remitFromRate","remitToRate"].forEach(id=>$(id).addEventListener("input",updateRemittancePreview));$("transferMode").onchange=refreshTransferForm;$("transferSender").onchange=()=>{refreshTransferCurrencies();refreshTransferChargeOptions()};$("transferReceiver").onchange=()=>{refreshTransferCurrencies();refreshTransferChargeOptions()};$("transferCommissionMethod").onchange=()=>{$("transferCommissionCashboxWrap").style.display=$("transferCommissionMethod").value==="CASHBOX"?"block":"none"};$("transferCashbox").onchange=refreshTransferCurrencies;$("transferDirection").onchange=()=>{ $("transferSenderLabel").textContent=$("transferDirection").value==="COMPANY_TO_PARTY"?"الطرف المستلم *":"الطرف المرسل *";refreshTransferCurrencies();};
$("remittanceForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("remitSubmit");button.disabled=true;$("remitError").textContent="جارٍ تسجيل الحوالة...";$("remitError").style.color="var(--muted)";try{const fromCurrency=$("remitFromCurrency").value,toCurrency=$("remitToCurrency").value;const paymentMethod=$("remitPaymentMethod").value;const payload={sender_id:paymentMethod==="CASH"?null:$("remitSender").value,sender_name:paymentMethod==="CASH"?$("remitSenderName").value.trim():null,broker_id:$("remitBroker").value,payment_method:paymentMethod,cashbox_id:paymentMethod==="CASH"?$("remitCashbox").value:null,from_amount:$("remitFromAmount").value.trim(),from_currency:fromCurrency,to_amount:$("remitToAmount").value.trim(),to_currency:toCurrency,from_usd_rate:fromCurrency==="USD"?"1":$("remitFromRate").value.trim(),to_usd_rate:toCurrency==="USD"?"1":$("remitToRate").value.trim(),description:$("remitDescription").value.trim()||null};const r=await api("/operations/remittance",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});const profit=Number(r.data.profit_usd||0);$("remitError").textContent="تم تسجيل الحوالة · رقم القيد: "+r.data.entry_number+" · "+(profit>0?"ربح: ":profit<0?"خسارة: ":"النتيجة: ")+Math.abs(profit).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})+" USD";$("remitError").style.color=profit<0?"#ffaaaa":"#65d2a7";$("remitFromAmount").value="";$("remitToAmount").value="";$("remitDescription").value="";$("remitSenderName").value="";updateRemittancePreview();await load();if(selectedAccountId)await openAccountDetail(selectedAccountId)}catch(err){$("remitError").textContent=err.message;$("remitError").style.color="#ffaaaa"}finally{button.disabled=false}});
function refreshCashTransferForm(){const fill=(id,rows,label)=>{const el=$(id),prior=el.value;el.replaceChildren();rows.forEach(x=>{const o=document.createElement("option");o.value=x.id;o.textContent=label(x);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior};fill("ctFrom",cashboxRows,x=>(x.branch_name?x.branch_name+" · ":"")+x.name);fill("ctTo",cashboxRows,x=>(x.branch_name?x.branch_name+" · ":"")+x.name);if(cashboxRows.length>1&&$("ctFrom").value===$("ctTo").value)$("ctTo").selectedIndex=1;refreshCashTransferCurrencies()}function refreshCashTransferCurrencies(){const from=cashboxRows.find(x=>x.id===$("ctFrom").value),to=cashboxRows.find(x=>x.id===$("ctTo").value),allowed=(from?.currencies||[]).filter(c=>(to?.currencies||[]).includes(c)),el=$("ctCurrency"),prior=el.value;el.replaceChildren();currencyRows.filter(x=>x.is_active&&allowed.includes(x.code)).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior}async function loadCashTransfers(){const target=$("cashTransfersList");if(!target)return;target.textContent="جارٍ تحميل التحويلات...";try{const result=await api("/cash-transfers");target.replaceChildren();for(const x of result.data){const row=document.createElement("div");row.style.cssText="padding:12px 0;border-bottom:1px solid var(--line);display:grid;gap:8px";const status=x.status==="RECEIVED"?"مستلم بالكامل":x.status==="PARTIAL"?"استلام جزئي":"بالطريق";const remaining=Math.max(0,Number(x.sent_amount)-Number(x.received_amount));const summary=document.createElement("div");summary.textContent=x.from_name+" ← "+x.to_name+" · "+x.sent_amount+" "+x.currency_code+" · المستلم "+x.received_amount+" · المتبقي "+remaining+" · "+status;summary.style.fontWeight="bold";const meta=document.createElement("div");meta.className="muted";meta.textContent="الناقل: "+x.carrier_name+" · سلّمها: "+x.dispatched_by_name+" · "+new Date(x.dispatched_at).toLocaleString("ar");row.append(summary,meta);if(x.description){const d=document.createElement("div");d.className="muted";d.textContent=x.description;row.append(d)}if(Array.isArray(x.receipts)&&x.receipts.length){const history=document.createElement("div");history.className="muted";history.textContent="سجل الاستلام: "+x.receipts.map(r=>r.received_amount+" بواسطة "+r.received_by+" ("+new Date(r.received_at).toLocaleString("ar")+")").join(" · ");row.append(history)}if(x.status!=="RECEIVED"){const input=document.createElement("input");input.type="text";input.inputMode="decimal";input.value=String(remaining);input.placeholder="المبلغ الذي وصل فعلياً";input.style.cssText="padding:10px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px;max-width:240px";const note=document.createElement("input");note.type="text";note.maxLength=300;note.placeholder="ملاحظة الاستلام (اختياري)";note.style.cssText=input.style.cssText;const button=document.createElement("button");button.type="button";button.className="logout";button.textContent="تأكيد استلام المبلغ";button.onclick=async()=>{button.disabled=true;try{await api("/cash-transfers/"+x.id+"/receive",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({received_amount:input.value.trim(),note:note.value.trim()||null})});await load()}catch(err){alert(err.message);button.disabled=false}};row.append(input,note,button)}target.append(row)}if(!result.data.length)target.textContent="لا توجد تحويلات مسجلة حتى الآن."}catch(err){target.textContent=err.message}}$("ctFrom").onchange=refreshCashTransferCurrencies;$("ctTo").onchange=refreshCashTransferCurrencies;$("cashTransferDispatchForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("ctDispatchSubmit"),message=$("ctDispatchMessage");button.disabled=true;message.textContent="جارٍ تسجيل تسليم الأموال...";message.style.color="var(--muted)";try{const result=await api("/cash-transfers",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({from_cashbox_id:$("ctFrom").value,to_cashbox_id:$("ctTo").value,currency_code:$("ctCurrency").value,amount:$("ctAmount").value.trim(),carrier_name:$("ctCarrier").value.trim(),description:$("ctDescription").value.trim()||null})});message.textContent="تم تسليم الأموال للناقل · رقم القيد: "+result.data.entry_number;message.style.color="#65d2a7";$("ctAmount").value="";$("ctCarrier").value="";$("ctDescription").value="";await load()}catch(err){message.textContent=err.message;message.style.color="#ffaaaa"}finally{button.disabled=false}});$("transferForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("transferSubmit"),mode=$("transferMode").value;button.disabled=true;$("transferError").textContent="جارٍ تسجيل التحويل...";$("transferError").style.color="var(--muted)";try{const payload={mode,from_amount:$("transferFromAmount").value.trim(),from_currency:$("transferFromCurrency").value,description:$("transferDescription").value.trim()||null};if(mode==="INTERNAL_CASH"){payload.from_cashbox_id=$("transferSender").value;payload.to_cashbox_id=$("transferReceiver").value;}else if(mode==="COMPANY_PARTY"){payload.party_account_id=$("transferSender").value;payload.cashbox_id=$("transferCashbox").value;payload.direction=$("transferDirection").value;}else{payload.sender_id=$("transferSender").value;payload.receiver_id=$("transferReceiver").value;if(mode==="CROSS_CURRENCY"){payload.to_amount=$("transferToAmount").value.trim();payload.to_currency=$("transferToCurrency").value;}}if(mode==="DIRECT_PARTY"||mode==="CROSS_CURRENCY"){const commission=$("transferCommissionAmount").value.trim()||"0",broker=$("transferBrokerAmount").value.trim()||"0";if(Number(commission)>0){payload.commission_amount=commission;payload.commission_currency=$("transferCommissionCurrency").value;payload.commission_payer_id=$("transferCommissionPayer").value;payload.commission_collection_method=$("transferCommissionMethod").value;if(payload.commission_collection_method==="CASHBOX")payload.commission_cashbox_id=$("transferCommissionCashbox").value;}if(Number(broker)>0){payload.broker_expense_amount=broker;payload.broker_expense_currency=$("transferBrokerCurrency").value;payload.broker_account_id=$("transferBrokerAccount").value;}}const r=await api("/operations/transfer",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});$("transferError").textContent="تم تسجيل التحويل · رقم القيد: "+r.data.entry_number;$("transferError").style.color="#65d2a7";$("transferFromAmount").value="";$("transferToAmount").value="";$("transferCommissionAmount").value="0";$("transferBrokerAmount").value="0";$("transferDescription").value="";await load();if(selectedAccountId)await openAccountDetail(selectedAccountId);}catch(err){$("transferError").textContent=err.message;$("transferError").style.color="#ffaaaa"}finally{button.disabled=false}});
function refreshExpenseCurrencies(){const cash=cashboxRows.find(x=>x.id===$("expenseCashbox").value),allowed=new Set(cash?.currencies||[]),el=$("expenseCurrency"),prior=el.value;el.replaceChildren();currencyRows.filter(x=>x.is_active&&allowed.has(x.code)).forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);el.append(o)});if([...el.options].some(o=>o.value===prior))el.value=prior;if(!el.options.length){const o=document.createElement("option");o.value="";o.textContent="لا توجد عملة مضافة للصندوق";el.append(o)}}$("expenseCashbox").onchange=refreshExpenseCurrencies;
function parseExpenseDate(value){if(!value)return "";const m=value.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(!m)return null;const day=+m[1],month=+m[2],year=+m[3],d=new Date(Date.UTC(year,month-1,day));if(d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day)return null;return year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0")}
$("expenseForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("expenseSubmit");button.disabled=true;$("expenseError").textContent="جارٍ تسجيل المصروف...";$("expenseError").style.color="var(--muted)";try{const result=await api("/operations/expense",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({cashbox_id:$("expenseCashbox").value,category:$("expenseCategory").value,currency_code:$("expenseCurrency").value,amount:$("expenseAmount").value.trim(),description:$("expenseDescription").value.trim()})});$("expenseError").textContent="تم تسجيل المصروف · رقم القيد: "+result.data.entry_number;$("expenseError").style.color="#65d2a7";$("expenseAmount").value="";$("expenseDescription").value="";await load();if(currentUser?.role==="MANAGER")await loadExpenseReport()}catch(err){$("expenseError").textContent=err.message;$("expenseError").style.color="#ffaaaa"}finally{button.disabled=false}});
async function refreshReconciliationBalances(){const accountId=$("reconciliationAccount").value,box=$("reconciliationBalances");box.replaceChildren();if(!accountId){box.textContent="لا توجد صناديق أو محافظ مفعلة.";return}box.textContent="جارٍ تحميل الأرصدة الدفترية...";try{const r=await api("/cash-reconciliations/balances?account_id="+encodeURIComponent(accountId));box.replaceChildren();r.data.forEach(x=>{const card=document.createElement("div");card.className="tile";const label=document.createElement("small");label.textContent=x.currency_code+" · الرصيد الدفتري: "+Number(x.system_balance).toLocaleString("en-US",{maximumFractionDigits:8});const input=document.createElement("input");input.type="text";input.inputMode="decimal";input.autocomplete="off";input.placeholder="الرصيد الفعلي";input.dataset.currency=x.currency_code;input.dataset.system=x.system_balance;input.style.cssText="width:100%;margin-top:10px;padding:12px;background:#0b1626;color:white;border:1px solid #3a4d66;border-radius:9px";const diff=document.createElement("div");diff.className="muted";diff.style.marginTop="8px";diff.textContent="الفرق: —";input.addEventListener("input",()=>{const v=input.value.trim();if(/^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(v)){const d=Number(v)-Number(x.system_balance);diff.textContent="الفرق: "+(d>0?"+":"")+d.toLocaleString("en-US",{maximumFractionDigits:8})+" "+x.currency_code;diff.style.color=d===0?"#65d2a7":"var(--gold)"}else diff.textContent="الفرق: —"});card.append(label,input,diff);box.append(card)});if(!r.data.length)box.textContent="لا توجد عملات مفعلة لهذا الصندوق."}catch(err){box.textContent=err.message}}
async function loadReconciliationHistory(){const el=$("reconciliationHistory");try{const r=await api("/cash-reconciliations");el.replaceChildren();if(!r.data.length){el.textContent="لا توجد عمليات مطابقة بعد.";return}r.data.forEach(x=>{const row=document.createElement("div");row.className="item";row.style.display="block";const top=document.createElement("div");top.style.display="flex";top.style.justifyContent="space-between";top.style.gap="8px";const name=document.createElement("strong");name.textContent=x.account_name+" · "+x.currency_code;const date=document.createElement("small");date.className="muted";date.textContent=new Date(x.counted_at).toLocaleString("en-GB");top.append(name,date);const detail=document.createElement("div");detail.className="muted";const d=Number(x.difference_amount);detail.textContent="دفتر: "+Number(x.system_balance).toLocaleString("en-US")+" · فعلي: "+Number(x.actual_balance).toLocaleString("en-US")+" · الفرق: "+(d>0?"+":"")+d.toLocaleString("en-US")+" · "+(x.created_by_name||"");row.append(top,detail);if(x.notes){const note=document.createElement("div");note.className="muted";note.textContent="ملاحظة: "+x.notes;row.append(note)}el.append(row)})}catch(err){el.textContent=err.message}}
$("reconciliationAccount").addEventListener("change",refreshReconciliationBalances);
$("reconciliationForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("reconciliationSubmit"),inputs=[...$("reconciliationBalances").querySelectorAll("input[data-currency]")];if(!inputs.length){$("reconciliationError").textContent="اختر صندوقاً أو محفظة أولاً.";return}if(inputs.some(x=>!x.value.trim())){$("reconciliationError").textContent="أدخل الرصيد الفعلي لكل العملات قبل الحفظ.";return}button.disabled=true;$("reconciliationError").textContent="جارٍ حفظ المطابقة...";$("reconciliationError").style.color="var(--muted)";try{await api("/cash-reconciliations",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({account_id:$("reconciliationAccount").value,balances:inputs.map(x=>({currency_code:x.dataset.currency,actual_balance:x.value.trim()})),notes:$("reconciliationNotes").value.trim()||null})});$("reconciliationError").textContent="تم حفظ المطابقة بنجاح. لم يتم تعديل أي رصيد محاسبي.";$("reconciliationError").style.color="#65d2a7";$("reconciliationNotes").value="";await refreshReconciliationBalances();await loadReconciliationHistory()}catch(err){$("reconciliationError").textContent=err.message;$("reconciliationError").style.color="#ffaaaa"}finally{button.disabled=false}});
async function loadFinancialReport(){if(currentUser?.role!=="MANAGER")return;const from=$("financialFrom").value||null,to=$("financialTo").value||null;if(from&&to&&from>to){$("financialSummaryText").textContent="تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.";return}const p=new URLSearchParams();if(from)p.set("from",from);if(to)p.set("to",to);$("financialSummaryText").textContent="جارٍ تحميل التقرير المالي...";try{const r=await api("/reports/financial-summary?"+p.toString()),data=r.data;$("financialSummaryRows").replaceChildren();$("financialCharts").replaceChildren();$("financialIncomeSources").replaceChildren();$("financialExpenseCategories").replaceChildren();$("financialTrend").replaceChildren();if(!data.summary.length){$("financialSummaryText").textContent="لا توجد إيرادات أو مصاريف مرحلة ضمن الفترة المحددة. لن يعرض النظام ربحاً تقديرياً.";return}const fmt=v=>Number(v||0).toLocaleString("en-US",{maximumFractionDigits:6});data.summary.forEach(x=>{const card=document.createElement("div");card.className="tile";const title=document.createElement("small");title.textContent=x.currency_code;const line=document.createElement("div");line.className="muted";line.textContent="الإيرادات: "+fmt(x.total_income);const expense=document.createElement("div");expense.className="muted";expense.textContent="المصاريف: "+fmt(x.total_expense);const net=document.createElement("strong");net.textContent="صافي الربح: "+fmt(x.net_profit)+" "+x.currency_code;card.append(title,line,expense,net);$("financialSummaryRows").append(card);const chart=document.createElement("div");chart.className="tile";const h=document.createElement("strong");h.textContent="مقارنة "+x.currency_code;chart.append(h);const values=[["الإيرادات",Number(x.total_income)],["المصاريف",Number(x.total_expense)],["صافي الربح",Number(x.net_profit)]];const max=Math.max(1,...values.map(v=>Math.abs(v[1])));values.forEach(([label,value])=>{const wrap=document.createElement("div");wrap.style.marginTop="12px";const caption=document.createElement("small");caption.textContent=label+" · "+fmt(value);const track=document.createElement("div");track.style.cssText="height:10px;background:#0b1626;border-radius:8px;overflow:hidden;margin-top:5px";const bar=document.createElement("div");bar.style.cssText="height:100%;width:"+Math.min(100,Math.abs(value)/max*100)+"%;background:"+(label==="المصاريف"?"#d8a35d":label==="صافي الربح"?(value<0?"#d86d6d":"#65d2a7"):"#7da9df")+";border-radius:8px";track.append(bar);wrap.append(caption,track);chart.append(wrap)});$("financialCharts").append(chart)});const fillList=(target,rows,labels)=>{if(!rows.length){target.textContent="لا توجد بيانات.";return}rows.forEach(x=>{const item=document.createElement("div");item.className="item";const left=document.createElement("span");left.textContent=labels(x);const right=document.createElement("b");right.textContent=fmt(x.amount)+" "+x.currency_code;item.append(left,right);target.append(item)})};fillList($("financialIncomeSources"),data.income_sources,x=>x.source);fillList($("financialExpenseCategories"),data.expense_categories,x=>x.category);if(!data.trend.length){$("financialTrend").textContent="لا توجد حركة يومية ضمن الفترة."}else{data.trend.forEach(x=>{const item=document.createElement("div");item.className="item";const left=document.createElement("span");left.textContent=x.report_date+" · "+x.currency_code;const right=document.createElement("b");right.textContent=fmt(x.net_profit)+" "+x.currency_code;right.style.color=Number(x.net_profit)<0?"#ffaaaa":"#65d2a7";item.append(left,right);$("financialTrend").append(item)})}$("financialSummaryText").textContent="تم احتساب "+data.summary.length+" عملة بشكل مستقل. لا تُحتسب حركة الصناديق أو التحويلات الداخلية كإيراد."; }catch(err){$("financialSummaryText").textContent=err.message}}$("financialRefresh").onclick=loadFinancialReport;
async function loadCashMovementReport(){if(currentUser?.role!=="MANAGER")return;const from=$("cashReportFrom").value||null,to=$("cashReportTo").value||null,branch=$("cashReportBranch").value||null,currency=$("cashReportCurrency").value||null;if(from&&to&&from>to){$("cashReportSummary").textContent="تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.";return}const p=new URLSearchParams();if(from)p.set("from",from);if(to)p.set("to",to);if(branch)p.set("branch_id",branch);if(currency)p.set("currency",currency);$("cashReportSummary").textContent="جارٍ تحميل التقرير...";try{const r=await api("/reports/cash-movement?"+p.toString()),body=$("cashReportRows");body.replaceChildren();r.data.forEach(x=>{const tr=document.createElement("tr");tr.style.borderTop="1px solid var(--line)";[x.branch_name||"غير محدد",x.account_name,x.account_type==="WALLET"?"محفظة":"صندوق",x.currency_code,({DEPOSIT:"إيداع",WITHDRAWAL:"سحب",TRANSFER:"تحويل",EXPENSE:"مصروف"}[x.entry_type]||x.entry_type),Number(x.entries_count).toLocaleString("en-US"),Number(x.total_in).toLocaleString("en-US",{maximumFractionDigits:6}),Number(x.total_out).toLocaleString("en-US",{maximumFractionDigits:6}),Number(x.net_amount).toLocaleString("en-US",{maximumFractionDigits:6})].forEach(v=>{const td=document.createElement("td");td.style.padding="9px";td.textContent=String(v);tr.append(td)});body.append(tr)});if(!r.data.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=9;td.textContent="لا توجد حركات للصناديق والمحافظ ضمن الفترة المحددة.";td.style.padding="12px";tr.append(td);body.append(tr)}$("cashReportSummary").textContent="عدد صفوف التقرير: "+r.data.length+" · المبالغ مفصولة حسب العملة والصندوق، والصافي = الداخل − الخارج."}catch(err){$("cashReportSummary").textContent=err.message}}$("cashReportRefresh").onclick=loadCashMovementReport;
async function loadExpenseReport(){if(currentUser?.role!=="MANAGER")return;const from=parseExpenseDate($("expenseFrom").value),to=parseExpenseDate($("expenseTo").value);if(from===null||to===null||from&&to&&from>to){$("expenseReportSummary").textContent="تحقق من التاريخ. الصيغة يوم/شهر/سنة، وتاريخ البداية لا يتجاوز النهاية.";return}const p=new URLSearchParams();if(from)p.set("from",from);if(to)p.set("to",to);$("expenseReportSummary").textContent="جارٍ تحميل التقرير...";try{const r=await api("/expenses/report?"+p.toString()),body=$("expenseReportRows");body.replaceChildren();r.data.forEach(x=>{const tr=document.createElement("tr");tr.style.borderTop="1px solid var(--line)";[x.branch_name||"غير محدد",({SALARIES:"رواتب",RENT:"إيجار",ELECTRICITY:"كهرباء",INTERNET:"إنترنت",TRANSPORT:"نقل",HOSPITALITY:"ضيافة",OTHER:"أخرى"}[x.category]||x.category),x.currency_code,Number(x.operations_count).toLocaleString("en-US"),Number(x.total_amount).toLocaleString("en-US",{maximumFractionDigits:6})].forEach(v=>{const td=document.createElement("td");td.style.padding="9px";td.textContent=String(v);tr.append(td)});body.append(tr)});if(!r.data.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=5;td.textContent="لا توجد مصاريف ضمن الفترة.";td.style.padding="12px";tr.append(td);body.append(tr)}$("expenseReportSummary").textContent="عدد سجلات التجميع: "+r.data.length+" · كل عملة معروضة منفصلة دون جمع عملات مختلفة."}catch(err){$("expenseReportSummary").textContent=err.message}}

async function loadCurrencyPositionReport(){if(currentUser?.role!=="MANAGER")return;const cards=$("currencyPositionCards"),rows=$("currencyPositionRows"),warning=$("currencyPositionWarning");cards.replaceChildren();rows.replaceChildren();$("currencyPositionSummary").textContent="جارٍ تحميل ميزان العملات...";try{const r=await api("/reports/currency-position");warning.hidden=!r.data.is_virtual_opening;warning.textContent=r.data.is_virtual_opening?"تنبيه: توجد أرصدة افتتاحية افتراضية للاختبار. الأرقام الحالية لا تمثل جرداً فعلياً أو موقف الشركة الحقيقي.":"";for(const x of r.data.summary){const card=document.createElement("div");card.className="tile";const title=document.createElement("small");title.textContent=x.currency_code;card.append(title);const metrics=[["النقد في الصناديق",x.cash],["مستحقات لدى الآخرين",x.receivables],["إجمالي الأصول",x.assets],["التزامات الشركة",x.liabilities]];for(const [label,value] of metrics){const line=document.createElement("div");line.style.cssText="margin-top:8px;font-size:13px";line.textContent=label+": "+Number(value).toLocaleString("en-US",{maximumFractionDigits:6});card.append(line)}const net=document.createElement("strong"),netValue=Number(x.assets)-Number(x.liabilities);net.textContent=(netValue>=0?"فائض تغطية: ":"عجز تغطية: ")+Math.abs(netValue).toLocaleString("en-US",{maximumFractionDigits:6})+" "+x.currency_code;net.style.cssText="display:block;margin-top:12px;color:"+(netValue>=0?"#65d2a7":"#ffaaaa");card.append(net);cards.append(card)}for(const x of r.data.details){const row=document.createElement("div");row.className="item";const left=document.createElement("span"),right=document.createElement("strong");const labels={CASH:"نقد في الصندوق",RECEIVABLE:"مستحق للشركة لدى طرف",LIABILITY:"التزام على الشركة"};left.textContent=x.currency_code+" · "+(labels[x.side]||x.side)+" · "+x.account_name+(x.branch_name?" · "+x.branch_name:"");right.textContent=Number(x.amount).toLocaleString("en-US",{maximumFractionDigits:6})+" "+x.currency_code;row.append(left,right);rows.append(row)}$("currencyPositionSummary").textContent="النقد منفصل عن المستحقات لدى العملاء والوسطاء والشركات. إجمالي الأصول = النقد + المستحقات. فائض/عجز التغطية = إجمالي الأصول − الالتزامات. القيود المرحلة فقط، دون حسابات المقاصة أو الأرصدة الافتتاحية المقابلة، وكل عملة مستقلة.";if(!r.data.details.length)$("currencyPositionSummary").textContent+=" لا توجد أرصدة مسجلة بهاتين العملتين."}catch(e){$("currencyPositionSummary").textContent=e.message}}
$("expenseReportRefresh").onclick=loadExpenseReport;
$("cashParty").onchange=refreshOperationCurrencies;$("cashbox").onchange=refreshOperationCurrencies;
$("cashOperationForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("cashSubmit");button.disabled=true;$("cashError").textContent="جارٍ تسجيل العملية...";$("cashError").style.color="var(--muted)";try{const direction=$("cashOperationType").value;const payload={party_account_id:$("cashParty").value,cashbox_id:$("cashbox").value,currency_code:$("cashCurrency").value,amount:$("cashAmount").value.trim(),description:$("cashDescription").value.trim()||null};const result=await api("/operations/cash-"+(direction==="DEPOSIT"?"deposit":"withdrawal"),{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});$("cashError").textContent="تم تسجيل العملية بنجاح · رقم القيد: "+result.data.entry_number;$("cashError").style.color="#65d2a7";$("cashAmount").value="";$("cashDescription").value="";await load();if(selectedAccountId)await openAccountDetail(selectedAccountId)}catch(err){$("cashError").textContent=err.message;$("cashError").style.color="#ffaaaa"}finally{button.disabled=false}});
$("exchangeAccount").onchange=refreshExchangeForm;$("exchangeReceivedCurrency").onchange=updateExchangePreview;$("exchangePaidCurrency").onchange=updateExchangePreview;$("exchangeReceivedAmount").oninput=updateExchangePreview;$("exchangePaidAmount").oninput=updateExchangePreview;$("exchangeReportRefresh").onclick=loadExchangeReport;
$("exchangeForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("exchangeSubmit");button.disabled=true;$("exchangeError").textContent="جارٍ تسجيل العملية...";$("exchangeError").style.color="var(--muted)";try{const payload={account_id:$("exchangeAccount").value,received_currency:$("exchangeReceivedCurrency").value,received_amount:$("exchangeReceivedAmount").value.trim(),paid_currency:$("exchangePaidCurrency").value,paid_amount:$("exchangePaidAmount").value.trim(),description:$("exchangeDescription").value.trim()||null};const result=await api("/operations/exchange",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});$("exchangeError").textContent="تم تسجيل العملية · رقم القيد: "+result.data.entry_number+" · السعر: "+Number(result.data.execution_rate).toLocaleString("en-US",{maximumFractionDigits:8})+" "+payload.paid_currency+" لكل "+payload.received_currency;$("exchangeError").style.color="#65d2a7";$("exchangeReceivedAmount").value="";$("exchangePaidAmount").value="";$("exchangeDescription").value="";updateExchangePreview();await loadExchangeReport();await loadCurrencyPositionReport()}catch(err){$("exchangeError").textContent=err.message;$("exchangeError").style.color="#ffaaaa"}finally{button.disabled=false}});
async function loadFiatInventory(){if(currentUser?.role!=="MANAGER")return;const section=$("fiatInventorySection");section.hidden=false;try{const [accounts,report]=await Promise.all([api("/inventory/accounts"),api("/inventory/report")]);const select=$("fiatOpeningAccount"),prior=select.value;select.replaceChildren();accounts.data.forEach(a=>{const o=document.createElement("option");o.value=a.id;o.textContent=(a.branch_name?a.branch_name+" · ":"")+a.name+" · "+({CASHBOX:"صندوق",WALLET:"محفظة",CUSTOMER:"عميل",EXCHANGER:"صراف",COMPANY:"شركة"}[a.account_type]||a.account_type);select.append(o)});if([...select.options].some(o=>o.value===prior))select.value=prior;if($("fiatOpeningCurrency").value==="USD"&&!$("fiatOpeningAverage").value)$("fiatOpeningAverage").value="1";const summary=$("fiatInventorySummary"),rows=$("fiatInventoryRows");summary.replaceChildren();rows.replaceChildren();for(const x of report.data.summary){const card=document.createElement("div");card.className="tile";const h=document.createElement("strong");h.textContent=x.currency_code;card.append(h);for(const [label,value] of [["الكمية المملوكة",Number(x.quantity).toLocaleString("en-US",{maximumFractionDigits:8})],["نقص المخزون غير المغطى",Number(x.shortage_quantity||0).toLocaleString("en-US",{maximumFractionDigits:8})],["التكلفة الإجمالية بالدولار",Number(x.cost_usd).toLocaleString("en-US",{maximumFractionDigits:8})],["متوسط التكلفة بالدولار",Number(x.average_cost_usd).toLocaleString("en-US",{maximumFractionDigits:8})]]){const p=document.createElement("div");p.style.marginTop="7px";p.textContent=label+": "+value;card.append(p)}summary.append(card)}const profitCard=document.createElement("div");profitCard.className="tile";profitCard.innerHTML="<small>إجمالي الربح / الخسارة المحققة بالدولار</small>";const profitValue=document.createElement("strong");profitValue.textContent=Number(report.data.realized_profit_usd).toLocaleString("en-US",{maximumFractionDigits:8})+" USD";profitCard.append(profitValue);summary.append(profitCard);for(const x of report.data.balances){const row=document.createElement("div");row.className="item";const left=document.createElement("span"),right=document.createElement("strong");left.textContent=x.currency_code+" · "+x.account_name+(x.branch_name?" · "+x.branch_name:"")+" · "+({CASHBOX:"صندوق",WALLET:"محفظة",CUSTOMER:"عميل",EXCHANGER:"صراف",COMPANY:"شركة"}[x.account_type]||x.account_type);right.textContent=Number(x.quantity_on_hand).toLocaleString("en-US",{maximumFractionDigits:8})+" | تكلفة "+Number(x.total_cost_usd).toLocaleString("en-US",{maximumFractionDigits:8})+" USD";row.append(left,right);rows.append(row)}$("fiatActivationStatus").textContent=report.data.is_active?"التكلفة مفعلة منذ "+new Date(report.data.activated_at).toLocaleString("ar")+" · "+(report.data.activation_reason||""):"التكلفة غير مفعلة بعد؛ الأرصدة الافتتاحية لا تؤثر في العمليات حتى الاعتماد.";if(report.data.is_active){$("fiatOpeningForm").hidden=true;$("fiatActivateButton").disabled=true;$("fiatActivateButton").textContent="تم اعتماد الجرد وتفعيل التكلفة"}}catch(e){$("fiatActivationStatus").textContent=e.message}}
$("fiatOpeningForm").addEventListener("submit",async e=>{e.preventDefault();const button=$("fiatOpeningSubmit");button.disabled=true;$("fiatOpeningError").textContent="جارٍ حفظ الرصيد الافتتاحي...";try{const result=await api("/inventory/opening",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({account_id:$("fiatOpeningAccount").value,currency_code:$("fiatOpeningCurrency").value,quantity:$("fiatOpeningQuantity").value.trim(),average_cost_usd:$("fiatOpeningAverage").value.trim(),reason:$("fiatOpeningReason").value.trim()})});$("fiatOpeningError").textContent="تم حفظ الرصيد الافتتاحي."; $("fiatOpeningQuantity").value="";$("fiatOpeningReason").value="";await loadFiatInventory()}catch(err){$("fiatOpeningError").textContent=err.message}finally{button.disabled=false}});
$("fiatOpeningCurrency").onchange=()=>{if($("fiatOpeningCurrency").value==="USD")$("fiatOpeningAverage").value="1"};
$("fiatActivateButton").onclick=async()=>{const reason=$("fiatActivationReason").value.trim();if(reason.length<3){$("fiatActivationStatus").textContent="أدخل سبب اعتماد الجرد وتاريخه أولاً.";return}if(!confirm("هل أدخلت الكميات والتكاليف الافتتاحية الصحيحة لكل صندوق ومحفظة؟ بعد التفعيل لن يمكن تعديلها مباشرة."))return;const button=$("fiatActivateButton");button.disabled=true;try{await api("/inventory/activate",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({reason})});$("fiatActivationReason").value="";await loadFiatInventory()}catch(err){$("fiatActivationStatus").textContent=err.message;button.disabled=false}};
async function loadExchangeReport(){const from=$("exchangeFrom").value||null,to=$("exchangeTo").value||null,account=$("exchangeReportAccount").value||null;if(from&&to&&from>to){$("exchangeReportSummary").textContent="تاريخ البداية يجب ألا يتجاوز تاريخ النهاية.";return}const p=new URLSearchParams();if(from)p.set("from",from);if(to)p.set("to",to);if(account)p.set("account_id",account);$("exchangeReportSummary").textContent="جارٍ تحميل تقرير الصرافة...";try{const result=await api("/exchange/report?"+p.toString());const aggregate=$("exchangeAggregateRows"),detail=$("exchangeDetailRows");aggregate.replaceChildren();detail.replaceChildren();result.data.summary.forEach(x=>{const tr=document.createElement("tr");tr.style.borderTop="1px solid var(--line)";const vals=[x.account_name,x.received_currency+" ← "+x.paid_currency,Number(x.operations_count).toLocaleString("en-US"),Number(x.received_total).toLocaleString("en-US",{maximumFractionDigits:6}),Number(x.paid_total).toLocaleString("en-US",{maximumFractionDigits:6}),Number(x.weighted_rate).toLocaleString("en-US",{maximumFractionDigits:8})+" "+x.paid_currency+" / "+x.received_currency,Number(x.max_rate).toLocaleString("en-US",{maximumFractionDigits:8}),Number(x.min_rate).toLocaleString("en-US",{maximumFractionDigits:8})];vals.forEach(v=>{const td=document.createElement("td");td.style.padding="9px";td.textContent=String(v);tr.append(td)});aggregate.append(tr)});if(!result.data.summary.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=8;td.textContent="لا توجد عمليات صرافة ضمن الفترة المحددة.";td.style.padding="12px";tr.append(td);aggregate.append(tr)}result.data.details.forEach(x=>{const tr=document.createElement("tr");tr.style.borderTop="1px solid var(--line)";const vals=[new Date(x.effective_at).toLocaleString("ar",{dateStyle:"short",timeStyle:"short"}),x.account_name,Number(x.received_amount).toLocaleString("en-US",{maximumFractionDigits:6})+" "+x.received_currency,Number(x.paid_amount).toLocaleString("en-US",{maximumFractionDigits:6})+" "+x.paid_currency,Number(x.execution_rate).toLocaleString("en-US",{maximumFractionDigits:8})+" "+x.paid_currency+" / "+x.received_currency,x.recorded_by||"—",x.description||"—","#"+x.entry_number];vals.forEach(v=>{const td=document.createElement("td");td.style.padding="9px";td.style.whiteSpace="nowrap";td.textContent=String(v);tr.append(td)});detail.append(tr)});if(!result.data.details.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=8;td.textContent="لا توجد تفاصيل لعرضها.";td.style.padding="12px";tr.append(td);detail.append(tr)}$("exchangeReportSummary").textContent="عمليات الصرافة في السجل المعروض: "+result.data.details.length+" · العملات مفصولة حسب الزوج، والمتوسط الموزون = إجمالي المدفوع ÷ إجمالي المستلم."}catch(err){$("exchangeReportSummary").textContent=err.message}}
let statementOffset=0;const statementLimit=100;
function statementNumber(value){return Number(value||0).toLocaleString("en-US",{maximumFractionDigits:6});}
async function loadStatement(reset=false){
 if(!selectedAccountId)return;if(reset)statementOffset=0;
 const params=new URLSearchParams({limit:String(statementLimit),offset:String(statementOffset)});
 const currency=$("statementCurrency").value,fromRaw=$("statementFrom").value.trim(),toRaw=$("statementTo").value.trim();
 const parseStatementDate=value=>{
  if(!value)return "";
  const m=value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(!m)return null;
  const day=Number(m[1]),month=Number(m[2]),year=Number(m[3]);
  const d=new Date(Date.UTC(year,month-1,day));
  if(d.getUTCFullYear()!==year||d.getUTCMonth()!==month-1||d.getUTCDate()!==day)return null;
  return year+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0");
 };
 const from=parseStatementDate(fromRaw),to=parseStatementDate(toRaw);
 if(from===null||to===null){$("statementSummary").textContent="صيغة التاريخ غير صحيحة. اكتب اليوم/الشهر/السنة، مثال: 1/1/2026.";return}
 if(from&&to&&from>to){$("statementSummary").textContent="تاريخ البداية يجب أن يسبق تاريخ النهاية.";return}
 if(currency)params.set("currency",currency);if(from)params.set("from",from);if(to)params.set("to",to);
 $("statementSummary").textContent="جاري تحميل كشف الحركات...";
 try{
  const result=await api("/accounts/"+selectedAccountId+"/statement?"+params.toString());const body=$("statementRows");body.replaceChildren();
  result.data.forEach(x=>{const tr=document.createElement("tr");tr.style.borderTop="1px solid var(--line)";
   const cells=[new Date(x.effective_at).toLocaleString("ar",{dateStyle:"short",timeStyle:"short"}),"#"+x.entry_number+" · "+x.entry_type,x.line_description||x.description,x.currency_code,Number(x.lah_delta)>0?statementNumber(x.lah_delta):"—",Number(x.alayh_delta)>0?statementNumber(x.alayh_delta):"—",statementNumber(x.lah_balance),statementNumber(x.alayh_balance)];
   cells.forEach(v=>{const td=document.createElement("td");td.style.cssText="padding:10px;vertical-align:top;white-space:nowrap";td.textContent=String(v);tr.append(td)});body.append(tr);
  });
  if(!result.data.length){const tr=document.createElement("tr"),td=document.createElement("td");td.colSpan=8;td.textContent="لا توجد حركات ضمن الفترة المحددة.";td.style.padding="16px";tr.append(td);body.append(tr)}
  const total=result.pagination.total;$("statementSummary").textContent="عدد الحركات: "+total+" · الأرصدة التراكمية محسوبة لكل عملة بشكل مستقل.";
  $("statementPage").textContent=(Math.floor(statementOffset/statementLimit)+1)+" / "+Math.max(1,Math.ceil(total/statementLimit));
  $("statementPrev").disabled=statementOffset===0;$("statementNext").disabled=statementOffset+statementLimit>=total;
 }catch(e){$("statementSummary").textContent=e.message;$("statementRows").replaceChildren()}
}
$("statementRefresh").onclick=()=>loadStatement(true);$("statementCurrency").onchange=()=>loadStatement(true);
$("statementPrev").onclick=()=>{statementOffset=Math.max(0,statementOffset-statementLimit);loadStatement()};
$("statementNext").onclick=()=>{statementOffset+=statementLimit;loadStatement()};
async function openAccountDetail(id){
selectedAccountId=id;
const panel=$("accountDetail");panel.hidden=false;
panel.insertBefore($("statementSection"),$("currencyTools"));
$("detailTitle").textContent="جارٍ تحميل بطاقة الحساب...";
$("detailMeta").textContent="";$("detailBalances").replaceChildren();$("currencyError").textContent="";
panel.scrollIntoView({behavior:"smooth",block:"start"});
try{
 const result=await api("/accounts/"+id);const a=result.data.account;
 $("detailTitle").textContent=a.name;
 $("detailMeta").textContent="النوع: "+({CUSTOMER:"عميل",COMPANY:"شركة"}[a.account_type]||a.account_type)+" · الرقم: "+(a.account_code||"غير محدد")+" · الفرع: "+(a.branch_name||"غير محدد")+" · الهاتف: "+(a.phone||"غير مسجل")+" · الحالة: "+(a.is_active?"نشط":"موقوف");
 result.data.balances.forEach(b=>{
  const tile=document.createElement("div");tile.className="tile";
  const title=document.createElement("small");title.textContent=b.currency_code;
  const lah=document.createElement("div");lah.textContent="له: "+Number(b.lah_amount).toLocaleString("en-US",{maximumFractionDigits:6});
  const alayh=document.createElement("div");alayh.textContent="عليه: "+Number(b.alayh_amount).toLocaleString("en-US",{maximumFractionDigits:6});
  const net=document.createElement("strong");net.textContent="الصافي: "+Number(b.net_amount).toLocaleString("en-US",{maximumFractionDigits:6})+" "+b.currency_code;
  tile.append(title,lah,alayh,net);$("detailBalances").append(tile);
 });
 const enabled=new Set(result.data.balances.map(x=>x.currency_code));
 const statementSelect=$("statementCurrency");statementSelect.replaceChildren();
 const allOption=document.createElement("option");allOption.value="";allOption.textContent="كل العملات المضافة";statementSelect.append(allOption);
 result.data.balances.forEach(x=>{const o=document.createElement("option");o.value=x.currency_code;o.textContent=x.currency_code;statementSelect.append(o)});
 await loadStatement(true);
 const select=$("addCurrencySelect");select.replaceChildren();
 const available=currencyRows.filter(x=>x.is_active&&!enabled.has(x.code));
 available.forEach(x=>{const o=document.createElement("option");o.value=x.code;o.textContent=x.code+" · "+(x.name_ar||x.code);select.append(o)});
 $("addCurrencyButton").disabled=available.length===0;select.disabled=available.length===0;
 if(!available.length){const o=document.createElement("option");o.textContent="جميع العملات المتاحة مضافة";select.append(o)}
}catch(e){$("detailTitle").textContent="تعذر تحميل البطاقة";$("detailMeta").textContent=e.message}
}
$("addCurrencyButton").onclick=async()=>{
 if(!selectedAccountId)return;
 const currencyCode=$("addCurrencySelect").value;if(!currencyCode)return;
 const button=$("addCurrencyButton");button.disabled=true;$("currencyError").textContent="جارٍ إضافة العملة...";
 try{
  await api("/accounts/"+selectedAccountId+"/currencies",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({currency_code:currencyCode})});
  await openAccountDetail(selectedAccountId);
  $("currencyError").textContent="تمت إضافة العملة إلى هذا الحساب.";
  $("currencyError").style.color="#65d2a7";
 }catch(e){$("currencyError").textContent=e.message;$("currencyError").style.color="#ffaaaa";button.disabled=false}
};
$("detailClose").onclick=()=>{$("accountDetail").hidden=true};$("logout").onclick=()=>{token="";sessionStorage.removeItem("wiki_token");loginView()};if(token){dashView();load().catch(e=>{token="";sessionStorage.removeItem("wiki_token");loginView(e.message)})}else loginView();

function setupAppNavigation(){
 const dash=$("dash");if(!dash||dash.hidden)return;
 let layout=$("appLayout");
 if(!layout){
  layout=document.createElement("div");layout.id="appLayout";layout.className="app-layout";
  const content=document.createElement("div");content.id="appContent";content.className="app-content";
  const sidebar=document.createElement("aside");sidebar.id="appSidebar";sidebar.className="app-sidebar";
  sidebar.innerHTML='<div class="app-sidebar-title">القائمة الرئيسية</div><nav class="app-nav" id="appNav"></nav>';
  const backdrop=document.createElement("div");backdrop.id="appSidebarBackdrop";backdrop.className="app-sidebar-backdrop";
  const toggle=document.createElement("button");toggle.id="appMenuToggle";toggle.className="app-menu-toggle";toggle.type="button";toggle.textContent="☰ القائمة";
  toggle.onclick=()=>{sidebar.classList.add("open");backdrop.classList.add("show")};
  backdrop.onclick=()=>{sidebar.classList.remove("open");backdrop.classList.remove("show")};
  const welcome=dash.querySelector(".welcome");
  const grid=dash.querySelector(":scope > .grid");
  dash.insertBefore(toggle,welcome.nextSibling);
  dash.insertBefore(layout,grid);
  layout.append(content,sidebar);
  if(grid)content.append(grid);
  const sections=Array.from(dash.children).filter(el=>el.classList?.contains("section"));
  sections.forEach(el=>content.append(el));
  dash.append(backdrop);
 } 
 const content=$("appContent"),nav=$("appNav");
 // Move newly-created sections (password and user administration) into the workspace.
 Array.from(dash.children).filter(el=>el.classList?.contains("section")).forEach(el=>content.append(el));
 // The account list has no stable id in the original markup.
 const accountList=Array.from(content.querySelectorAll(":scope > .section")).find(el=>el.querySelector("#accounts"));
 if(accountList&&!accountList.id)accountList.id="accountsManagementSection";
 const sectionElements=Array.from(content.querySelectorAll(":scope > .section")).filter(el=>el.id!=="accountDetail");
 sectionElements.forEach((el,index)=>{if(!el.id){const heading=el.querySelector(":scope > h2")?.textContent?.trim();el.id=heading==="الفروع"?"branchesSection":heading==="العملات"?"currenciesSection":"workspaceSection"+(index+1)}});
 const sectionPermissionMap={branchesSection:"branchesSection",currenciesSection:"currenciesSection",cashOperationSection:"cashOperationSection",expenseSection:"expenseSection",reconciliationSection:"reconciliationSection",remittanceSection:"remittanceSection",transferSection:"transferSection",exchangeSection:"exchangeSection",accountsManagementSection:"accountsManagementSection",addCustomerSection:"addCustomerSection"};
 const sections=sectionElements.filter(el=>!el.hidden&&(currentUser?.role==="MANAGER"||!sectionPermissionMap[el.id]||currentUser?.sectionPermissions?.has(sectionPermissionMap[el.id])));
 const availableSections=new Set(sections);
 const labels={
 branchesSection:"الفروع",currenciesSection:"العملات",cashOperationSection:"الإيداع والسحب",expenseSection:"المصروفات",expenseReportSection:"تقرير المصروفات",
 financialReportSection:"التقرير المالي",cashMovementReportSection:"حركة الصناديق",
 reconciliationSection:"مطابقة الصناديق",remittanceSection:"الحوالات",transferSection:"التحويل بين الصناديق",
 exchangeSection:"عمليات الصرافة",fiatInventorySection:"تكلفة مخزون العملات",accountsManagementSection:"الحسابات والعملاء",selfPasswordSection:"تغيير كلمة المرور",userManagementSection:"إدارة المستخدمين"
 };
 nav.replaceChildren();
 // Delegate navigation clicks so every generated menu item switches the visible section.
 nav.addEventListener("click",event=>{const button=event.target.closest("button[data-target]");if(!button||!nav.contains(button))return;select(button.dataset.target)});
 const dashboardButton=document.createElement("button");dashboardButton.type="button";dashboardButton.textContent="لوحة التحكم";dashboardButton.dataset.target="dashboard";nav.append(dashboardButton);
 sections.forEach(el=>{
  const heading=el.querySelector(":scope > h2");
  const button=document.createElement("button");button.type="button";button.textContent=labels[el.id]||(heading?.textContent?.trim()||"قسم النظام");button.dataset.target=el.id;nav.append(button);
 });
 function select(target){
  const dashboard=target==="dashboard";
  sectionElements.forEach(el=>{el.hidden=!availableSections.has(el)||(!dashboard&&el.id!==target)});
  const grid=content.querySelector(":scope > .grid");if(grid)grid.hidden=!dashboard;
  nav.querySelectorAll("button").forEach(b=>b.classList.toggle("active",b.dataset.target===target));
  $("appSidebar")?.classList.remove("open");$("appSidebarBackdrop")?.classList.remove("show");
  dash.dataset.activeSection=target;
 }
 window.showAppSection=select;
 const current=dash.dataset.activeSection;
 select(current&&([...sections].some(el=>el.id===current)||current==="dashboard")?current:"dashboard");
}
</script></body></html>`;
async function readBody(request) {
  try { return await request.json(); } catch { return null; }
}


async function withIdempotency(request,user,handler,headers,payload){
 const key=request.headers.get("idempotency-key")||"";
 if(!/^[A-Za-z0-9._:-]{8,128}$/.test(key))return json({error:"idempotency_key_required",message:"أعد إرسال الطلب بمفتاح فريد لمنع تكرار العملية."},400,headers);
 const raw=JSON.stringify(payload??null);
 const hash=createHash("sha256").update(request.method+"\n"+new URL(request.url).pathname+"\n"+raw).digest("hex");
 const client=await db().connect();
 try{
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[user.id+":"+key]);
  const prior=await client.query("SELECT request_hash,response_status,response_body FROM public.api_idempotency WHERE actor_user_id=$1 AND idempotency_key=$2 FOR UPDATE",[user.id,key]);
  if(prior.rowCount){
   if(prior.rows[0].request_hash!==hash){await client.query("ROLLBACK");return json({error:"idempotency_key_reused",message:"هذا المفتاح مستخدم لطلب مختلف. أنشئ مفتاحاً جديداً."},409,headers)}
   if(prior.rows[0].response_status==null){await client.query("ROLLBACK");return json({error:"request_in_progress",message:"الطلب السابق قيد المعالجة. لا تعاود تسجيل العملية."},409,headers)}
   await client.query("COMMIT");return json(prior.rows[0].response_body,prior.rows[0].response_status,headers);
  }
  await client.query("INSERT INTO public.api_idempotency(actor_user_id,idempotency_key,request_hash) VALUES($1,$2,$3)",[user.id,key,hash]);
  const result=await handler(client);
  if(result instanceof Response){await client.query("ROLLBACK");return result}
  await client.query("UPDATE public.api_idempotency SET response_status=$3,response_body=$4::jsonb WHERE actor_user_id=$1 AND idempotency_key=$2",[user.id,key,result.status||201,JSON.stringify(result.body)]);
  await client.query("COMMIT");return json(result.body,result.status||201,headers);
 }catch(error){try{await client.query("ROLLBACK")}catch{}throw error}
 finally{client.release()}
}

async function authenticate(request) {
  const value = request.headers.get("authorization") || "";
  const token = value.startsWith("Bearer ") ? value.slice(7) : "";
  const claims = verifyToken(token);
  if (!claims?.sub) return null;
  const result = await db().query(
    "SELECT id, username, display_name, role, is_active, updated_at FROM app_users WHERE id = $1 LIMIT 1",
    [claims.sub]
  );
  const user = result.rows[0];
  if (!user || !user.is_active || claims.ver !== new Date(user.updated_at).getTime()) return null;
  return user;
}

async function hasSectionAccess(user, sectionKey) {
  if (user?.role === "MANAGER") return true;
  if (!SECTION_PERMISSION_KEYS.includes(sectionKey)) return false;
  const result = await db().query("SELECT is_enabled FROM app_user_section_permissions WHERE user_id=$1 AND section_key=$2",[user.id,sectionKey]);
  return result.rows[0]?.is_enabled === true;
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const headers = corsHeaders(origin, request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    try {
      if (origin && !headers["Access-Control-Allow-Origin"]) return json({ error: "origin_not_allowed" }, 403);

      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        return new Response(APP_HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...headers } });
      }

      if (request.method === "GET" && url.pathname === "/health") {
        await db().query("SELECT 1");
        return json({ ok: true, service: "Wiki Business API v2", database: "connected", auth_configured: Boolean(process.env.JWT_SECRET) }, 200, headers);
      }

      if (request.method === "POST" && url.pathname === "/login") {
        const body = await readBody(request);
        const username = String(body?.username || "").trim();
        const password = String(body?.password || "");
        if (!username || !password || username.length > 100 || password.length > 200) {
          return json({ error: "invalid_credentials" }, 400, headers);
        }
        const now = Date.now();
        const prior = attempts.get(username);
        if (prior && prior.until > now && prior.count >= 8) {
          return json({ error: "too_many_attempts" }, 429, headers);
        }
        const record = prior && prior.until > now ? prior : { count: 0, until: now + 60000 };
        record.count += 1;
        attempts.set(username, record);

        const result = await db().query(
          "SELECT id, username, password_hash, display_name, role, is_active, updated_at FROM app_users WHERE username = $1 LIMIT 1",
          [username]
        );
        const user = result.rows[0];
        const valid = !!user && user.is_active && await bcrypt.compare(password, user.password_hash);
        if (!valid) return json({ error: "invalid_credentials" }, 401, headers);

        attempts.delete(username);
        const issued = Math.floor(now / 1000);
        const token = signToken({ sub: user.id, iat: issued, exp: issued + 8 * 60 * 60, ver: new Date(user.updated_at).getTime() });
        return json({ token, token_type: "Bearer", expires_in: 28800, user: {
          id: user.id, username: user.username, display_name: user.display_name, role: user.role
        } }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/me") {
        const user = await authenticate(request);
        if (!user) return json({ error: "unauthorized" }, 401, headers);
        const permissions = user.role === "MANAGER" ? SECTION_PERMISSION_KEYS : (await db().query("SELECT section_key FROM app_user_section_permissions WHERE user_id=$1 AND is_enabled=true ORDER BY section_key",[user.id])).rows.map(x=>x.section_key);
        return json({ user, section_permissions: permissions }, 200, headers);
      }

      const user = await authenticate(request);
      if (!user) return json({ error: "unauthorized" }, 401, headers);


      if (request.method === "GET" && url.pathname === "/users") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const result=await db().query("SELECT id,username,display_name,role,is_active,created_at,updated_at FROM app_users ORDER BY created_at,username");
        const permissionRows=await db().query("SELECT user_id,section_key FROM app_user_section_permissions WHERE is_enabled=true ORDER BY section_key");
        const byUser=new Map();for(const p of permissionRows.rows){if(!byUser.has(p.user_id))byUser.set(p.user_id,[]);byUser.get(p.user_id).push(p.section_key)}
        return json({data:result.rows.map(u=>({...u,section_permissions:u.role==="MANAGER"?SECTION_PERMISSION_KEYS:(byUser.get(u.id)||[])}))},200,headers);
      }

      if (request.method === "POST" && url.pathname === "/users") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const body=await readBody(request),username=String(body?.username||"").trim().toLowerCase(),displayName=String(body?.display_name||"").trim(),role=String(body?.role||"EMPLOYEE").toUpperCase(),password=String(body?.password||"");
        if(!/^[a-z0-9._-]{3,50}$/.test(username)||!displayName||displayName.length>100||!["MANAGER","EMPLOYEE"].includes(role)||password.length<10||password.length>200)return json({error:"invalid_user_data",message:"تحقق من اسم المستخدم والاسم والدور. كلمة المرور يجب ألا تقل عن 10 أحرف."},400,headers);
        const hash=await bcrypt.hash(password,12),client=await db().connect();
        try{
          await client.query("BEGIN");
          const created=await client.query("INSERT INTO app_users(username,password_hash,display_name,role) VALUES($1,$2,$3,$4) RETURNING id,username,display_name,role,is_active,created_at,updated_at",[username,hash,displayName,role]);
          const u=created.rows[0];
          await client.query("INSERT INTO audit_log(actor_user_id,entity_type,entity_id,action,after_data) VALUES($1,'APP_USER',$2,'USER_CREATED',$3::jsonb)",[user.id,u.id,JSON.stringify({username:u.username,display_name:u.display_name,role:u.role,is_active:u.is_active})]);
          await client.query("COMMIT");
          return json({data:u},201,headers);
        }catch(error){try{await client.query("ROLLBACK")}catch{}if(error?.code==="23505")return json({error:"username_exists",message:"اسم المستخدم مستخدم مسبقاً."},409,headers);throw error}finally{client.release()}
      }

      const userPasswordMatch=url.pathname.match(/^\/users\/([0-9a-f-]{36})\/password$/i);
      if(request.method==="POST"&&userPasswordMatch){
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const targetId=userPasswordMatch[1],body=await readBody(request),password=String(body?.new_password||"");
        if(password.length<10||password.length>200)return json({error:"invalid_password",message:"كلمة المرور يجب أن تكون بين 10 و200 حرف."},400,headers);
        const hash=await bcrypt.hash(password,12),client=await db().connect();
        try{
          await client.query("BEGIN");
          const target=await client.query("SELECT id,username,display_name FROM app_users WHERE id=$1 FOR UPDATE",[targetId]);
          if(!target.rowCount){await client.query("ROLLBACK");return json({error:"user_not_found"},404,headers)}
          await client.query("UPDATE app_users SET password_hash=$1,updated_at=now() WHERE id=$2",[hash,targetId]);
          await client.query("INSERT INTO audit_log(actor_user_id,entity_type,entity_id,action,reason,before_data,after_data) VALUES($1,'APP_USER',$2,'PASSWORD_RESET_BY_MANAGER','إعادة تعيين كلمة المرور من المدير',$3::jsonb,$4::jsonb)",[user.id,targetId,JSON.stringify({username:target.rows[0].username}),JSON.stringify({password_changed:true})]);
          await client.query("COMMIT");
          return json({data:{user_id:targetId,password_updated:true,reauthentication_required:targetId===user.id}},200,headers);
        }catch(error){try{await client.query("ROLLBACK")}catch{}throw error}finally{client.release()}
      }

      const userMatch=url.pathname.match(/^\/users\/([0-9a-f-]{36})$/i);
      if(request.method==="PATCH"&&userMatch){
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const targetId=userMatch[1],body=await readBody(request);
        if(!body||typeof body!=="object"||Array.isArray(body)||!Object.keys(body).length||Object.keys(body).some(k=>!["display_name","role","is_active"].includes(k)))return json({error:"invalid_user_update"},400,headers);
        const displayName=body.display_name===undefined?undefined:String(body.display_name).trim(),role=body.role===undefined?undefined:String(body.role).toUpperCase(),active=body.is_active;
        if((displayName!==undefined&&(!displayName||displayName.length>100))||(role!==undefined&&!["MANAGER","EMPLOYEE"].includes(role))||(active!==undefined&&typeof active!=="boolean"))return json({error:"invalid_user_update"},400,headers);
        if(targetId===user.id&&(active===false||role==="EMPLOYEE"))return json({error:"cannot_disable_self",message:"لا يمكنك إيقاف حسابك أو تحويل حسابك الحالي إلى موظف."},400,headers);
        const client=await db().connect();
        try{
          await client.query("BEGIN");
          const before=await client.query("SELECT id,username,display_name,role,is_active FROM app_users WHERE id=$1 FOR UPDATE",[targetId]);
          if(!before.rowCount){await client.query("ROLLBACK");return json({error:"user_not_found"},404,headers)}
          const old=before.rows[0],newRole=role??old.role,newActive=active??old.is_active;
          if(old.role==="MANAGER"&&old.is_active&&!(newRole==="MANAGER"&&newActive)){
            const managers=await client.query("SELECT count(*)::int AS n FROM app_users WHERE role='MANAGER' AND is_active=true");
            if(managers.rows[0].n<=1){await client.query("ROLLBACK");return json({error:"last_active_manager",message:"لا يمكن إيقاف أو تخفيض صلاحية آخر مدير نشط."},409,headers)}
          }
          const updated=await client.query("UPDATE app_users SET display_name=$1,role=$2,is_active=$3,updated_at=now() WHERE id=$4 RETURNING id,username,display_name,role,is_active,created_at,updated_at",[displayName??old.display_name,newRole,newActive,targetId]);
          await client.query("INSERT INTO audit_log(actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,'APP_USER',$2,'USER_UPDATED',$3::jsonb,$4::jsonb)",[user.id,targetId,JSON.stringify(old),JSON.stringify(updated.rows[0])]);
          await client.query("COMMIT");
          return json({data:updated.rows[0]},200,headers);
        }catch(error){try{await client.query("ROLLBACK")}catch{}throw error}finally{client.release()}
      }

      const userPermissionsMatch=url.pathname.match(/^\/users\/([0-9a-f-]{36})\/permissions$/i);
      if(request.method==="PUT"&&userPermissionsMatch){
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const targetId=userPermissionsMatch[1],body=await readBody(request),permissions=body?.section_permissions;
        if(!Array.isArray(permissions)||permissions.length>SECTION_PERMISSION_KEYS.length||permissions.some(x=>typeof x!=="string"||!SECTION_PERMISSION_KEYS.includes(x))||new Set(permissions).size!==permissions.length)return json({error:"invalid_section_permissions",message:"قائمة الصلاحيات غير صحيحة."},400,headers);
        const client=await db().connect();
        try{
          await client.query("BEGIN");
          const target=await client.query("SELECT id,username,role FROM app_users WHERE id=$1 FOR UPDATE",[targetId]);
          if(!target.rowCount){await client.query("ROLLBACK");return json({error:"user_not_found"},404,headers)}
          if(target.rows[0].role!=="EMPLOYEE"){await client.query("ROLLBACK");return json({error:"employee_only",message:"يمكن تعديل صلاحيات الأقسام للموظف فقط؛ المدير يمتلك جميع الصلاحيات."},400,headers)}
          const before=await client.query("SELECT section_key FROM app_user_section_permissions WHERE user_id=$1 AND is_enabled=true ORDER BY section_key",[targetId]);
          await client.query("DELETE FROM app_user_section_permissions WHERE user_id=$1",[targetId]);
          for(const key of permissions)await client.query("INSERT INTO app_user_section_permissions(user_id,section_key,is_enabled,updated_by,updated_at) VALUES($1,$2,true,$3,now())",[targetId,key,user.id]);
          await client.query("INSERT INTO audit_log(actor_user_id,entity_type,entity_id,action,before_data,after_data) VALUES($1,'APP_USER',$2,'SECTION_PERMISSIONS_UPDATED',$3::jsonb,$4::jsonb)",[user.id,targetId,JSON.stringify({section_permissions:before.rows.map(x=>x.section_key)}),JSON.stringify({section_permissions:permissions})]);
          await client.query("COMMIT");
          return json({data:{user_id:targetId,section_permissions:permissions}},200,headers);
        }catch(error){try{await client.query("ROLLBACK")}catch{}throw error}finally{client.release()}
      }

      if(request.method==="POST"&&url.pathname==="/me/password"){
        const body=await readBody(request),currentPassword=String(body?.current_password||""),newPassword=String(body?.new_password||"");
        if(!currentPassword||newPassword.length<10||newPassword.length>200)return json({error:"invalid_password",message:"كلمة المرور الجديدة يجب ألا تقل عن 10 أحرف."},400,headers);
        const current=await db().query("SELECT password_hash FROM app_users WHERE id=$1 AND is_active=true",[user.id]);
        if(!current.rowCount||!await bcrypt.compare(currentPassword,current.rows[0].password_hash))return json({error:"current_password_incorrect",message:"كلمة المرور الحالية غير صحيحة."},400,headers);
        const hash=await bcrypt.hash(newPassword,12),client=await db().connect();
        try{
          await client.query("BEGIN");
          await client.query("UPDATE app_users SET password_hash=$1,updated_at=now() WHERE id=$2",[hash,user.id]);
          await client.query("INSERT INTO audit_log(actor_user_id,entity_type,entity_id,action,reason,before_data,after_data) VALUES($1,'APP_USER',$2,'PASSWORD_CHANGED_BY_USER','تغيير كلمة المرور من صاحب الحساب',$3::jsonb,$4::jsonb)",[user.id,user.id,JSON.stringify({password_changed:false}),JSON.stringify({password_changed:true})]);
          await client.query("COMMIT");
          return json({data:{password_updated:true,reauthentication_required:true}},200,headers);
        }catch(error){try{await client.query("ROLLBACK")}catch{}throw error}finally{client.release()}
      }

      if (request.method === "GET" && url.pathname === "/branches") {
        const result = await db().query("SELECT * FROM branches ORDER BY id");
        return json({ data: result.rows }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/currencies") {
        const result = await db().query("SELECT * FROM currencies ORDER BY code");
        return json({ data: result.rows }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/cashboxes") {
        const result = await db().query(
          "SELECT a.id,a.name,a.branch_id,b.name_ar AS branch_name,COALESCE(array_agg(ac.currency_code ORDER BY ac.currency_code) FILTER (WHERE ac.currency_code IS NOT NULL),ARRAY[]::varchar[]) AS currencies FROM accounts a LEFT JOIN branches b ON b.id=a.branch_id LEFT JOIN account_currencies ac ON ac.account_id=a.id JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.account_type='CASHBOX' AND a.is_active=true GROUP BY a.id,b.name_ar ORDER BY b.name_ar"
        );
        return json({ data: result.rows }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/reconciliation-accounts") {
        const result = await db().query("SELECT a.id,a.name,a.account_type,a.branch_id,b.name_ar AS branch_name,COALESCE(array_agg(ac.currency_code ORDER BY ac.currency_code) FILTER (WHERE ac.currency_code IS NOT NULL),ARRAY[]::varchar[]) AS currencies FROM accounts a LEFT JOIN branches b ON b.id=a.branch_id LEFT JOIN account_currencies ac ON ac.account_id=a.id JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.account_type IN ('CASHBOX','WALLET') AND a.is_active=true AND COALESCE(a.account_code,'')<>'SYS-CASH-TRANSIT' GROUP BY a.id,b.name_ar ORDER BY a.account_type,a.name");
        return json({ data: result.rows }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/cash-reconciliations/balances") {
        if(!await hasSectionAccess(user,"reconciliationSection"))return json({error:"forbidden"},403,headers);
        const accountId = url.searchParams.get("account_id") || "";
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(accountId)) return json({error:"invalid_account"},400,headers);
        const result = await db().query(
          `SELECT a.id AS account_id,a.name,a.account_type,ac.currency_code,c.minor_units,
                  COALESCE(SUM(CASE WHEN je.id IS NOT NULL THEN jl.debit_amount-jl.credit_amount ELSE 0 END),0)::text AS system_balance
           FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id
           JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true
           LEFT JOIN ledger_accounts la ON la.account_id=a.id AND la.currency_code=ac.currency_code
           LEFT JOIN journal_lines jl ON jl.ledger_account_id=la.id
           LEFT JOIN journal_entries je ON je.id=jl.entry_id AND je.status IN ('POSTED','REVERSED')
           WHERE a.id=$1 AND a.is_active=true AND a.account_type IN ('CASHBOX','WALLET')
           GROUP BY a.id,a.name,a.account_type,ac.currency_code,c.minor_units ORDER BY ac.currency_code`,
          [accountId]
        );
        if (!result.rowCount) return json({error:"reconciliation_account_not_found"},404,headers);
        return json({data:result.rows},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/cash-reconciliations") {
        if(!await hasSectionAccess(user,"reconciliationSection"))return json({error:"forbidden"},403,headers);
        const result = await db().query("SELECT cr.reconciliation_id,cr.account_id,a.name AS account_name,a.account_type,cr.currency_code,cr.system_balance::text,cr.actual_balance::text,cr.difference_amount::text,cr.notes,cr.counted_at,u.display_name AS created_by_name FROM cash_reconciliations cr JOIN accounts a ON a.id=cr.account_id JOIN app_users u ON u.id=cr.created_by ORDER BY cr.counted_at DESC,cr.currency_code LIMIT 100");
        return json({data:result.rows},200,headers);
      }

      if (request.method === "POST" && url.pathname === "/cash-reconciliations") {
        if(!await hasSectionAccess(user,"reconciliationSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request), accountId=String(body?.account_id||""), balances=body?.balances;
        const notes=body?.notes==null?null:String(body.notes).trim()||null;
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const amountPattern=/^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/;
        if(!uuid.test(accountId)||!Array.isArray(balances)||!balances.length||balances.length>10||(notes&&notes.length>500))return json({error:"invalid_reconciliation_data"},400,headers);
        const seen=new Set();
        for(const item of balances){const code=String(item?.currency_code||"").toUpperCase(),amount=String(item?.actual_balance??"").trim();if(!/^[A-Z]{3,8}$/.test(code)||seen.has(code)||!amountPattern.test(amount))return json({error:"invalid_reconciliation_data"},400,headers);seen.add(code)}
        const client=await db().connect();
        try{
          await client.query("BEGIN");
          const account=await client.query("SELECT id,branch_id FROM accounts WHERE id=$1 AND is_active=true AND account_type IN ('CASHBOX','WALLET') FOR UPDATE",[accountId]);
          if(!account.rowCount){await client.query("ROLLBACK");return json({error:"reconciliation_account_not_found"},404,headers)}
          const enabled=await client.query("SELECT ac.currency_code,c.minor_units FROM account_currencies ac JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE ac.account_id=$1 ORDER BY ac.currency_code",[accountId]);
          if(enabled.rowCount!==balances.length||enabled.rows.some(x=>!seen.has(x.currency_code))){await client.query("ROLLBACK");return json({error:"reconciliation_currencies_mismatch",message:"يجب إدخال الرصيد الفعلي لكل العملات المفعلة للصندوق."},400,headers)}
          const group=(await client.query("SELECT gen_random_uuid() AS id")).rows[0].id,saved=[];
          for(const item of balances){
            const code=String(item.currency_code).toUpperCase(),amount=String(item.actual_balance).trim(),currency=enabled.rows.find(x=>x.currency_code===code);
            if((amount.split(".")[1]||"").length>currency.minor_units){await client.query("ROLLBACK");return json({error:"invalid_amount_precision",message:"عدد المنازل العشرية لا يناسب العملة "+code},400,headers)}
            const system=await client.query("SELECT COALESCE(SUM(jl.debit_amount-jl.credit_amount),0)::text AS balance FROM ledger_accounts la JOIN journal_lines jl ON jl.ledger_account_id=la.id JOIN journal_entries je ON je.id=jl.entry_id AND je.status IN ('POSTED','REVERSED') WHERE la.account_id=$1 AND la.currency_code=$2",[accountId,code]);
            const row=await client.query("INSERT INTO cash_reconciliations (reconciliation_id,account_id,branch_id,currency_code,system_balance,actual_balance,notes,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING currency_code,system_balance::text,actual_balance::text,difference_amount::text,counted_at",[group,accountId,account.rows[0].branch_id,code,system.rows[0].balance,amount,notes,user.id]);
            saved.push(row.rows[0]);
          }
          await client.query("COMMIT");
          return json({data:{reconciliation_id:group,account_id:accountId,lines:saved}},201,headers);
        }catch(error){try{await client.query("ROLLBACK")}catch{}throw error}finally{client.release()}
      }

      if (request.method === "POST" && url.pathname === "/operations/exchange") {
        if(!await hasSectionAccess(user,"exchangeSection"))return json({error:"forbidden"},403,headers);
        const body=await readBody(request),accountId=String(body?.account_id||""),receivedCurrency=String(body?.received_currency||"").trim().toUpperCase(),paidCurrency=String(body?.paid_currency||"").trim().toUpperCase(),receivedAmount=String(body?.received_amount??"").trim(),paidAmount=String(body?.paid_amount??"").trim(),description=body?.description==null?null:String(body.description).trim()||null;
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,amountPattern=/^(?:0|[1-9]\d{0,14})(?:\.\d{1,8})?$/;
        if(!uuid.test(accountId)||!/^[A-Z]{3,8}$/.test(receivedCurrency)||!/^[A-Z]{3,8}$/.test(paidCurrency)||receivedCurrency===paidCurrency||!amountPattern.test(receivedAmount)||!amountPattern.test(paidAmount)||!(Number(receivedAmount)>0)||!(Number(paidAmount)>0)||(description&&description.length>500))return json({error:"invalid_exchange_data",message:"تحقق من الحساب والعملتين والمبلغين؛ يجب أن تكون العملتان مختلفتين والمبلغان أكبر من الصفر."},400,headers);
        const [account,currencies]=await Promise.all([db().query("SELECT id FROM accounts WHERE id=$1 AND is_active=true AND account_type IN ('CASHBOX','WALLET','CUSTOMER','EXCHANGER','COMPANY')",[accountId]),db().query("SELECT code,minor_units FROM currencies WHERE code=ANY($1::varchar[]) AND is_active=true",[[receivedCurrency,paidCurrency]])]);
        if(!account.rowCount)return json({error:"exchange_account_not_available",message:"الحساب المحدد غير موجود أو موقوف."},400,headers);
        if(currencies.rowCount!==2)return json({error:"exchange_currency_not_available",message:"إحدى العملتين غير مفعلة في النظام."},400,headers);
        for(const item of [{code:receivedCurrency,amount:receivedAmount},{code:paidCurrency,amount:paidAmount}]){const c=currencies.rows.find(x=>x.code===item.code);if((item.amount.split(".")[1]||"").length>c.minor_units)return json({error:"invalid_amount_precision",message:"عدد المنازل العشرية لا يناسب العملة "+item.code},400,headers)}
        try{return await withIdempotency(request,user,async client=>{const entry=await client.query("SELECT public.record_exchange_operation($1::uuid,$2::uuid,$3::numeric,$4::text,$5::numeric,$6::text,$7::text) AS entry_id",[user.id,accountId,receivedAmount,receivedCurrency,paidAmount,paidCurrency,description]);const number=await client.query("SELECT entry_number FROM journal_entries WHERE id=$1",[entry.rows[0].entry_id]);return {body:{data:{entry_id:entry.rows[0].entry_id,entry_number:number.rows[0]?.entry_number,execution_rate:(Number(paidAmount)/Number(receivedAmount)).toFixed(8)}},status:201}},headers,body)}catch(error){if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"exchange_rejected",message:String(error?.message||"لم تُقبل العملية. تحقق من بيانات العملية والحساب والمبالغ.").slice(0,240)},400,headers);throw error}
      }

      const cashOperationMatch = url.pathname.match(/^\/operations\/cash-(deposit|withdrawal)$/);
      if (request.method === "POST" && cashOperationMatch) {
        if(!await hasSectionAccess(user,"cashOperationSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        const partyId = String(body?.party_account_id || "");
        const cashboxId = String(body?.cashbox_id || "");
        const currencyCode = String(body?.currency_code || "").trim().toUpperCase();
        const amount = String(body?.amount ?? "").trim();
        const description = body?.description == null ? null : String(body.description).trim() || null;
        const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (!uuidPattern.test(partyId) || !uuidPattern.test(cashboxId) || !/^[A-Z]{3,8}$/.test(currencyCode) ||
            !/^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(amount) || !(Number(amount)>0) ||
            (description && description.length>500)) return json({error:"invalid_operation_data"},400,headers);
        const [party,cash,currency] = await Promise.all([
          db().query("SELECT a.id,a.account_type FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 WHERE a.id=$1 AND a.is_active=true",[partyId,currencyCode]),
          db().query("SELECT a.id FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 WHERE a.id=$1 AND a.account_type='CASHBOX' AND a.is_active=true",[cashboxId,currencyCode]),
          db().query("SELECT minor_units FROM currencies WHERE code=$1 AND is_active=true",[currencyCode])
        ]);
        if (!party.rowCount || !["CUSTOMER","COMPANY"].includes(party.rows[0].account_type)) return json({error:"party_or_currency_not_available"},400,headers);
        if (!cash.rowCount) return json({error:"cashbox_or_currency_not_available"},400,headers);
        if (!currency.rowCount || (amount.split(".")[1]||"").length>currency.rows[0].minor_units) return json({error:"invalid_amount_precision"},400,headers);
        try {
          const response=await withIdempotency(request,user,async client=>{
            const fn=cashOperationMatch[1]==="deposit"?"record_cash_party_deposit":"record_cash_party_withdrawal";
            const entry=await client.query("SELECT public."+fn+"($1::uuid,$2::uuid,$3::uuid,$4::numeric,$5::text,$6::text) AS entry_id",[user.id,partyId,cashboxId,amount,currencyCode,description]);
            const number=await client.query("SELECT entry_number FROM journal_entries WHERE id=$1",[entry.rows[0].entry_id]);
            return {body:{data:{entry_id:entry.rows[0].entry_id,entry_number:number.rows[0]?.entry_number,operation_type:cashOperationMatch[1].toUpperCase()}},status:201};
          },headers,body);
          return response;
        } catch (error) {
          if (["P0001","23514","23503","22P02"].includes(error?.code)) return json({error:"operation_rejected",message:String(error?.message||"لم تُقبل العملية. تحقق من الرصيد المتاح والحساب والعملة والمبلغ.").slice(0,240)},400,headers);
          throw error;
        }
      }

      if (request.method === "POST" && url.pathname === "/operations/expense") {
        if(!await hasSectionAccess(user,"expenseSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        const cashboxId=String(body?.cashbox_id||"");
        const category=String(body?.category||"").toUpperCase();
        const currencyCode=String(body?.currency_code||"").toUpperCase();
        const amount=String(body?.amount??"").trim();
        const description=String(body?.description||"").trim();
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if(!uuid.test(cashboxId)||!["SALARIES","RENT","ELECTRICITY","INTERNET","TRANSPORT","HOSPITALITY","OTHER"].includes(category)||! /^[A-Z]{3,8}$/.test(currencyCode)||! /^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(amount)||!(Number(amount)>0)||!description||description.length>500)return json({error:"invalid_expense_data"},400,headers);
        const valid=await db().query("SELECT c.minor_units FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.id=$1 AND a.account_type='CASHBOX' AND a.is_active=true",[cashboxId,currencyCode]);
        if(!valid.rowCount)return json({error:"cashbox_or_currency_not_available"},400,headers);
        if((amount.split(".")[1]||"").length>valid.rows[0].minor_units)return json({error:"invalid_amount_precision"},400,headers);
        try{
          const response=await withIdempotency(request,user,async client=>{
            const entry=await client.query("SELECT public.record_cash_expense($1::uuid,$2::uuid,$3::text,$4::numeric,$5::text,$6::text) AS entry_id",[user.id,cashboxId,category,amount,currencyCode,description]);
            const number=await client.query("SELECT entry_number FROM journal_entries WHERE id=$1",[entry.rows[0].entry_id]);
            return {body:{data:{entry_id:entry.rows[0].entry_id,entry_number:number.rows[0]?.entry_number}},status:201};
          },headers,body);
          return response;
        }catch(error){
          if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"expense_rejected",message:String(error?.message||"لم يُقبل المصروف. تحقق من رصيد الصندوق والعملة والمبلغ.").slice(0,240)},400,headers);
          throw error;
        }
      }

      if (request.method === "GET" && url.pathname === "/inventory/accounts") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const result=await db().query("SELECT a.id,a.name,a.account_type,a.branch_id,b.name_ar AS branch_name,COALESCE(array_agg(ac.currency_code ORDER BY ac.currency_code) FILTER (WHERE ac.currency_code IN ('USD','EUR','SYP')),ARRAY[]::varchar[]) AS currencies FROM accounts a LEFT JOIN branches b ON b.id=a.branch_id LEFT JOIN account_currencies ac ON ac.account_id=a.id WHERE a.is_active=true AND a.account_type IN ('CASHBOX','WALLET','CUSTOMER','EXCHANGER','COMPANY') AND COALESCE(a.account_code,'')<>'SYS-CASH-TRANSIT' GROUP BY a.id,b.name_ar ORDER BY a.account_type,a.name");
        return json({data:result.rows},200,headers);
      }

      if (request.method === "POST" && url.pathname === "/inventory/opening") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const body=await readBody(request),accountId=String(body?.account_id||""),currency=String(body?.currency_code||"").toUpperCase(),quantity=String(body?.quantity??""),average=String(body?.average_cost_usd??""),reason=String(body?.reason||"").trim();
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,number=/^(?:0|[1-9]\d{0,14})(?:\.\d{1,8})?$/;
        if(!uuid.test(accountId)||!["USD","EUR","SYP"].includes(currency)||!number.test(quantity)||!number.test(average)||reason.length<3||reason.length>300)return json({error:"invalid_inventory_opening",message:"تحقق من الحساب والعملة والكمية ومتوسط التكلفة وسبب الجرد."},400,headers);
        try{
          await db().query("SELECT public.set_fiat_inventory_opening($1::uuid,$2::uuid,$3::text,$4::numeric,$5::numeric,$6::text)",[user.id,accountId,currency,quantity,average,reason]);
          return json({data:{saved:true}},201,headers);
        }catch(error){if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"inventory_opening_rejected",message:String(error?.message||"لم يُقبل الرصيد الافتتاحي.").slice(0,300)},400,headers);throw error}
      }

      if (request.method === "POST" && url.pathname === "/inventory/activate") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const body=await readBody(request),reason=String(body?.reason||"").trim();
        if(reason.length<3||reason.length>300)return json({error:"invalid_activation_reason",message:"أدخل سبب اعتماد الجرد."},400,headers);
        try{await db().query("SELECT public.activate_fiat_inventory($1::uuid,$2::text)",[user.id,reason]);return json({data:{activated:true}},200,headers)}
        catch(error){if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"inventory_activation_rejected",message:String(error?.message||"تعذر تفعيل التكلفة.").slice(0,300)},400,headers);throw error}
      }

      if (request.method === "GET" && url.pathname === "/inventory/report") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const [balances,profits,shortages,state]=await Promise.all([
          db().query("SELECT b.account_id,a.name AS account_name,a.account_type,br.name_ar AS branch_name,b.currency_code,b.quantity_on_hand::text,b.total_cost_usd::text,CASE WHEN b.quantity_on_hand>0 THEN (b.total_cost_usd/b.quantity_on_hand)::text ELSE '0' END AS average_cost_usd FROM fiat_inventory_balances b JOIN accounts a ON a.id=b.account_id LEFT JOIN branches br ON br.id=a.branch_id WHERE b.currency_code IN ('USD','EUR','SYP') ORDER BY b.currency_code,a.name"),
          db().query("SELECT COALESCE(sum(realized_profit_usd),0)::text AS realized_profit_usd FROM fiat_inventory_movements"),
          db().query("SELECT currency_code,GREATEST(COALESCE(sum(quantity_delta),0),0)::text AS shortage_quantity FROM fiat_inventory_shortages GROUP BY currency_code"),
          db().query("SELECT is_active,activated_at,activation_reason FROM fiat_inventory_settings WHERE id=true")
        ]);
        const totals=["USD","EUR","SYP"].map(code=>{const rows=balances.rows.filter(x=>x.currency_code===code);const shortage=shortages.rows.find(x=>x.currency_code===code);return {currency_code:code,quantity:rows.reduce((n,x)=>n+Number(x.quantity_on_hand),0).toString(),cost_usd:rows.reduce((n,x)=>n+Number(x.total_cost_usd),0).toString(),average_cost_usd:(()=>{const q=rows.reduce((n,x)=>n+Number(x.quantity_on_hand),0),c=rows.reduce((n,x)=>n+Number(x.total_cost_usd),0);return q?String(c/q):"0"})(),shortage_quantity:shortage?.shortage_quantity||"0"}});
        return json({data:{balances:balances.rows,summary:totals,shortages:shortages.rows,realized_profit_usd:profits.rows[0]?.realized_profit_usd||"0",is_active:Boolean(state.rows[0]?.is_active),activated_at:state.rows[0]?.activated_at||null,activation_reason:state.rows[0]?.activation_reason||null}},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/reports/currency-position") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const [summary,details,opening]=await Promise.all([
          db().query(`SELECT currency_code,
            sum(CASE WHEN category='ASSET' AND account_type='CASHBOX' THEN net_debit ELSE 0 END)::text AS cash,
            sum(CASE WHEN category='ASSET' AND account_type IS DISTINCT FROM 'CASHBOX' THEN net_debit ELSE 0 END)::text AS receivables,
            sum(CASE WHEN category='ASSET' THEN net_debit ELSE 0 END)::text AS assets,
            sum(CASE WHEN category='LIABILITY' THEN net_credit ELSE 0 END)::text AS liabilities
            FROM ledger_account_branch_balances lab
            LEFT JOIN accounts a ON a.id=lab.account_id
            WHERE currency_code IN ('SYP','EUR') AND category IN ('ASSET','LIABILITY')
            GROUP BY currency_code ORDER BY currency_code`),
          db().query(`SELECT currency_code,
            CASE WHEN category='LIABILITY' THEN 'LIABILITY'
                 WHEN account_type='CASHBOX' THEN 'CASH'
                 ELSE 'RECEIVABLE' END AS side,
            ledger_name AS account_name,branch_name,
            CASE WHEN category='LIABILITY' THEN net_credit ELSE net_debit END::text AS amount
            FROM ledger_account_branch_balances lab
            LEFT JOIN accounts a ON a.id=lab.account_id
            WHERE currency_code IN ('SYP','EUR') AND category IN ('ASSET','LIABILITY')
              AND CASE WHEN category='LIABILITY' THEN net_credit ELSE net_debit END<>0
            ORDER BY currency_code,side,branch_name,ledger_name`),
          db().query("SELECT EXISTS(SELECT 1 FROM ledger_accounts WHERE code LIKE 'OPENING-VIRTUAL-%') AS is_virtual_opening")
        ]);
        const byCurrency=new Map(summary.rows.map(x=>[x.currency_code,x]));
        const currencies=['SYP','EUR'].map(code=>byCurrency.get(code)||{currency_code:code,cash:'0',receivables:'0',assets:'0',liabilities:'0'});
        for(const x of currencies){x.net=(Number(x.assets)-Number(x.liabilities)).toString()}
        return json({data:{summary:currencies,details:details.rows,is_virtual_opening:Boolean(opening.rows[0]?.is_virtual_opening)}},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/exchange/report") {
        if(!await hasSectionAccess(user,"exchangeSection"))return json({error:"forbidden"},403,headers);
        const from=url.searchParams.get("from"),to=url.searchParams.get("to"),accountId=url.searchParams.get("account_id"),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if((from&&!/^\d{4}-\d{2}-\d{2}$/.test(from))||(to&&!/^\d{4}-\d{2}-\d{2}$/.test(to))||(from&&to&&from>to)||(accountId&&!uuid.test(accountId)))return json({error:"invalid_exchange_report_filter"},400,headers);
        const filters=[from||null,to||null,accountId||null];
        const [summary,details]=await Promise.all([
          db().query(`SELECT a.id AS account_id,a.name AS account_name,o.from_currency AS received_currency,o.to_currency AS paid_currency,count(*)::int AS operations_count,sum(o.from_amount)::text AS received_total,sum(o.to_amount)::text AS paid_total,(sum(o.to_amount)/NULLIF(sum(o.from_amount),0))::text AS weighted_rate,min(o.execution_rate)::text AS min_rate,max(o.execution_rate)::text AS max_rate FROM operations o JOIN journal_entries je ON je.id=o.journal_entry_id AND je.status='POSTED' JOIN accounts a ON a.id=COALESCE(o.from_account_id,o.to_account_id) WHERE o.details='EXCHANGE_OPERATION' AND ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day')) AND ($3::uuid IS NULL OR a.id=$3) GROUP BY a.id,a.name,o.from_currency,o.to_currency ORDER BY a.name,o.from_currency,o.to_currency`,filters),
          db().query(`SELECT o.id,je.entry_number,je.effective_at,a.name AS account_name,o.from_amount::text AS received_amount,o.from_currency AS received_currency,o.to_amount::text AS paid_amount,o.to_currency AS paid_currency,o.execution_rate::text,je.description,u.display_name AS recorded_by FROM operations o JOIN journal_entries je ON je.id=o.journal_entry_id AND je.status='POSTED' JOIN accounts a ON a.id=COALESCE(o.from_account_id,o.to_account_id) JOIN app_users u ON u.id=je.created_by WHERE o.details='EXCHANGE_OPERATION' AND ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day')) AND ($3::uuid IS NULL OR a.id=$3) ORDER BY je.effective_at DESC,je.entry_number DESC LIMIT 500`,filters)
        ]);
        return json({data:{summary:summary.rows,details:details.rows}},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/reports/financial-summary") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const from=url.searchParams.get("from"),to=url.searchParams.get("to");
        const validDate=v=>!v||/^\d{4}-\d{2}-\d{2}$/.test(v);
        if(!validDate(from)||!validDate(to)||from&&to&&from>to)return json({error:"invalid_date_range"},400,headers);
        const range=[from||null,to||null];
        const summary=await db().query(
          `WITH income AS (
             SELECT jl.currency_code,sum(jl.credit_amount-jl.debit_amount) AS amount
             FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id AND je.status='POSTED'
             JOIN ledger_accounts la ON la.id=jl.ledger_account_id AND la.category='INCOME'
             WHERE ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
             GROUP BY jl.currency_code
           ), usdt AS (
             SELECT 'USD'::varchar AS currency_code,sum(m.realized_profit_usd) AS amount
             FROM usdt_inventory_movements m JOIN journal_entries je ON je.id=m.journal_entry_id AND je.status='POSTED'
             WHERE m.movement_type='SELL' AND m.reversed_by_entry_id IS NULL
               AND ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
           ), expense AS (
             SELECT jl.currency_code,sum(jl.debit_amount-jl.credit_amount) AS amount
             FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id AND je.status='POSTED'
             JOIN ledger_accounts la ON la.id=jl.ledger_account_id AND la.category='EXPENSE'
             WHERE ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
             GROUP BY jl.currency_code
           ), currencies AS (
             SELECT currency_code FROM income UNION SELECT currency_code FROM usdt WHERE amount IS NOT NULL UNION SELECT currency_code FROM expense
           )
           SELECT c.currency_code,coalesce(i.amount,0)::text AS ledger_income,coalesce(u.amount,0)::text AS usdt_realized_profit,
             (coalesce(i.amount,0)+coalesce(u.amount,0))::text AS total_income,coalesce(e.amount,0)::text AS total_expense,
             (coalesce(i.amount,0)+coalesce(u.amount,0)-coalesce(e.amount,0))::text AS net_profit
           FROM currencies c LEFT JOIN income i USING(currency_code) LEFT JOIN usdt u USING(currency_code) LEFT JOIN expense e USING(currency_code)
           ORDER BY c.currency_code`,range);
        const trend=await db().query(
          `WITH amounts AS (
             SELECT je.effective_at::date AS report_date,jl.currency_code,
               sum(CASE WHEN la.category='INCOME' THEN jl.credit_amount-jl.debit_amount ELSE 0 END) AS income_amount,
               sum(CASE WHEN la.category='EXPENSE' THEN jl.debit_amount-jl.credit_amount ELSE 0 END) AS expense_amount,
               0::numeric AS usdt_profit
             FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id AND je.status='POSTED'
             JOIN ledger_accounts la ON la.id=jl.ledger_account_id AND la.category IN ('INCOME','EXPENSE')
             WHERE ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
             GROUP BY je.effective_at::date,jl.currency_code
             UNION ALL
             SELECT je.effective_at::date,'USD'::varchar,0::numeric,0::numeric,sum(m.realized_profit_usd)
             FROM usdt_inventory_movements m JOIN journal_entries je ON je.id=m.journal_entry_id AND je.status='POSTED'
             WHERE m.movement_type='SELL' AND m.reversed_by_entry_id IS NULL
               AND ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
             GROUP BY je.effective_at::date
           )
           SELECT report_date::text,currency_code,sum(income_amount)::text AS income_amount,sum(usdt_profit)::text AS usdt_profit,
             sum(expense_amount)::text AS expense_amount,(sum(income_amount)+sum(usdt_profit)-sum(expense_amount))::text AS net_profit
           FROM amounts GROUP BY report_date,currency_code ORDER BY report_date,currency_code`,range);
        const incomeSources=await db().query(
          `SELECT la.name_ar AS source,jl.currency_code,sum(jl.credit_amount-jl.debit_amount)::text AS amount
           FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id AND je.status='POSTED'
           JOIN ledger_accounts la ON la.id=jl.ledger_account_id AND la.category='INCOME'
           WHERE ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
           GROUP BY la.name_ar,jl.currency_code
           UNION ALL
           SELECT 'أرباح بيع مخزون USDT (متوسط التكلفة)','USD',sum(m.realized_profit_usd)::text
           FROM usdt_inventory_movements m JOIN journal_entries je ON je.id=m.journal_entry_id AND je.status='POSTED'
           WHERE m.movement_type='SELL' AND m.reversed_by_entry_id IS NULL
             AND ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
           HAVING count(*)>0
           ORDER BY 2,1`,range);
        const expenseCategories=await db().query(
          `SELECT CASE e.category WHEN 'BROKER' THEN 'مصاريف الوسيط' WHEN 'SALARIES' THEN 'رواتب' WHEN 'RENT' THEN 'إيجار' WHEN 'ELECTRICITY' THEN 'كهرباء' WHEN 'INTERNET' THEN 'إنترنت' WHEN 'TRANSPORT' THEN 'نقل' WHEN 'HOSPITALITY' THEN 'ضيافة' ELSE 'أخرى' END AS category,
             e.currency_code,sum(e.amount)::text AS amount
           FROM expenses e JOIN journal_entries je ON je.id=e.journal_entry_id AND je.status='POSTED'
           WHERE ($1::date IS NULL OR je.effective_at >= $1::date) AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
           GROUP BY e.category,e.currency_code ORDER BY e.currency_code,e.category`,range);
        return json({data:{summary:summary.rows,trend:trend.rows,income_sources:incomeSources.rows,expense_categories:expenseCategories.rows}},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/expenses/report") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const from=url.searchParams.get("from"),to=url.searchParams.get("to");
        const validDate=v=>!v||/^\d{4}-\d{2}-\d{2}$/.test(v);
        if(!validDate(from)||!validDate(to)||from&&to&&from>to)return json({error:"invalid_date_range"},400,headers);
        const result=await db().query(
          "SELECT b.name_ar AS branch_name,e.category,e.currency_code,count(*)::int AS operations_count,sum(e.amount)::text AS total_amount FROM expenses e LEFT JOIN branches b ON b.id=e.branch_id JOIN journal_entries je ON je.id=e.journal_entry_id WHERE je.status='POSTED' AND ($1::date IS NULL OR e.created_at >= $1::date) AND ($2::date IS NULL OR e.created_at < ($2::date+interval '1 day')) GROUP BY b.name_ar,e.category,e.currency_code ORDER BY b.name_ar,e.category,e.currency_code",
          [from||null,to||null]);
        return json({data:result.rows},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/reports/cash-movement") {
        if(user.role!=="MANAGER")return json({error:"forbidden"},403,headers);
        const from=url.searchParams.get("from"),to=url.searchParams.get("to"),branchId=url.searchParams.get("branch_id"),currency=url.searchParams.get("currency")?.trim().toUpperCase()||null;
        const validDate=v=>!v||/^\d{4}-\d{2}-\d{2}$/.test(v);
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if(!validDate(from)||!validDate(to)||from&&to&&from>to)return json({error:"invalid_date_range"},400,headers);
        if(branchId&&!uuid.test(branchId))return json({error:"invalid_branch"},400,headers);
        if(currency&&!/^[A-Z]{3,8}$/.test(currency))return json({error:"invalid_currency"},400,headers);
        const result=await db().query(
          `SELECT b.name_ar AS branch_name,a.name AS account_name,a.account_type,jl.currency_code,je.entry_type,
                  count(DISTINCT je.id)::int AS entries_count,
                  sum(jl.debit_amount)::text AS total_in,sum(jl.credit_amount)::text AS total_out,
                  sum(jl.debit_amount-jl.credit_amount)::text AS net_amount
           FROM journal_lines jl
           JOIN journal_entries je ON je.id=jl.entry_id AND je.status='POSTED'
           JOIN ledger_accounts la ON la.id=jl.ledger_account_id
           JOIN accounts a ON a.id=la.account_id AND a.account_type IN ('CASHBOX','WALLET')
           LEFT JOIN branches b ON b.id=COALESCE(jl.branch_id,a.branch_id)
           WHERE ($1::date IS NULL OR je.effective_at >= $1::date)
             AND ($2::date IS NULL OR je.effective_at < ($2::date+interval '1 day'))
             AND ($3::uuid IS NULL OR COALESCE(jl.branch_id,a.branch_id)=$3)
             AND ($4::text IS NULL OR jl.currency_code=$4)
           GROUP BY b.name_ar,a.id,a.name,a.account_type,jl.currency_code,je.entry_type
           ORDER BY b.name_ar,a.name,jl.currency_code,je.entry_type`,
          [from||null,to||null,branchId||null,currency]);
        return json({data:result.rows},200,headers);
      }

      if (request.method === "POST" && url.pathname === "/operations/remittance") {
        if(!await hasSectionAccess(user,"remittanceSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const amountPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/;
        const ratePattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,12})?$/;
        const validAmount = v => typeof v === "string" && amountPattern.test(v) && Number(v)>0;
        const validRate = v => typeof v === "string" && ratePattern.test(v) && Number(v)>0;
        const fromAmount = String(body?.from_amount ?? "").trim();
        const toAmount = String(body?.to_amount ?? "").trim();
        const fromCurrency = String(body?.from_currency ?? "");
        const toCurrency = String(body?.to_currency ?? "");
        const fromRate = fromCurrency === "USD" ? "1" : String(body?.from_usd_rate ?? "").trim();
        const toRate = toCurrency === "USD" ? "1" : String(body?.to_usd_rate ?? "").trim();
        const description = body?.description == null ? null : String(body.description).trim() || null;
        const paymentMethod = body?.payment_method === "CASH" ? "CASH" : "BALANCE";
        const senderName=String(body?.sender_name??"").trim();
        if ((body?.payment_method != null && !["BALANCE","CASH"].includes(body.payment_method)) ||
            (paymentMethod==="BALANCE" && !uuid.test(String(body?.sender_id||""))) ||
            (paymentMethod==="CASH" && (!senderName || senderName.length>200 || !uuid.test(String(body?.cashbox_id||"")))) ||
            !uuid.test(String(body?.broker_id||"")) ||
            !validAmount(fromAmount) || !validAmount(toAmount) ||
            !/^[A-Z]{3,8}$/.test(fromCurrency) || !/^[A-Z]{3,8}$/.test(toCurrency) ||
            !validRate(fromRate) || !validRate(toRate) || (description && description.length>500)) {
          return json({error:"invalid_remittance_data",message:"تحقق من اسم المرسل والحساب المستلم والصندوق والمبالغ."},400,headers);
        }
        try {
          const ids=[body.broker_id];
          if(paymentMethod==="BALANCE")ids.push(body.sender_id);
          if(paymentMethod==="CASH")ids.push(body.cashbox_id);
          const checks = await db().query(
            "SELECT a.id,a.account_type,ac.currency_code,c.minor_units FROM accounts a LEFT JOIN account_currencies ac ON ac.account_id=a.id LEFT JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.id=ANY($1::uuid[]) AND a.is_active=true",
            [ids]
          );
          const sender = paymentMethod==="BALANCE"?checks.rows.find(x=>x.id===body.sender_id && x.currency_code===fromCurrency):null;
          const broker = checks.rows.find(x=>x.id===body.broker_id && x.currency_code===toCurrency);
          const cashbox = paymentMethod==="CASH"?checks.rows.find(x=>x.id===body.cashbox_id && x.currency_code===fromCurrency):null;
          const senderType = paymentMethod==="BALANCE"?checks.rows.find(x=>x.id===body.sender_id)?.account_type:null;
          const brokerType = checks.rows.find(x=>x.id===body.broker_id)?.account_type;
          const cashboxType = paymentMethod==="CASH"?checks.rows.find(x=>x.id===body.cashbox_id)?.account_type:null;
          if((paymentMethod==="BALANCE" && (senderType!=="CUSTOMER" || !sender)) ||
             !["CUSTOMER","COMPANY"].includes(brokerType) || !broker ||
             (paymentMethod==="CASH" && (!cashbox || cashboxType!=="CASHBOX")))
            return json({error:"remittance_account_or_currency_unavailable"},400,headers);
          const fromMinor=paymentMethod==="CASH"?cashbox.minor_units:sender.minor_units;
          if((fromAmount.split(".")[1]||"").length>fromMinor || (toAmount.split(".")[1]||"").length>broker.minor_units)
            return json({error:"invalid_amount_precision"},400,headers);
          const response=await withIdempotency(request,user,async client=>{
            const result=paymentMethod==="CASH"
              ?await client.query("SELECT public.record_broker_remittance_cash_unregistered($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS entry_id",
                [user.id,senderName,body.broker_id,fromAmount,fromCurrency,toAmount,toCurrency,fromRate,toRate,description,body.cashbox_id])
              :await client.query("SELECT public.record_broker_remittance_cash($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) AS entry_id",
                [user.id,body.sender_id,body.broker_id,fromAmount,fromCurrency,toAmount,toCurrency,fromRate,toRate,description,null]);
            const details=await client.query("SELECT je.entry_number,o.details FROM journal_entries je JOIN operations o ON o.journal_entry_id=je.id WHERE je.id=$1",[result.rows[0].entry_id]);
            let metadata={};try{metadata=JSON.parse(details.rows[0]?.details||"{}")}catch{}
            return {body:{data:{entry_id:result.rows[0].entry_id,entry_number:details.rows[0]?.entry_number,profit_usd:metadata.profit_usd??null}},status:201};
          },headers,body);
          return response;
        } catch(error) {
          if(["P0001","23514","23503","22P02"].includes(error?.code))
            return json({error:"remittance_rejected",message:String(error?.message||"لم تُقبل الحوالة. تحقق من الحسابات والعملات والأسعار.").slice(0,240)},400,headers);
          throw error;
        }
      }


      if (request.method === "GET" && url.pathname === "/cash-transfers") {
        if(!await hasSectionAccess(user,"transferSection"))return json({error:"forbidden"},403,headers);
        const result=await db().query("SELECT t.id,t.from_cashbox_id,t.to_cashbox_id,t.currency_code,t.sent_amount::text,t.received_amount::text,t.carrier_name,t.description,t.status,t.dispatched_at,t.dispatched_by,fa.name AS from_name,ta.name AS to_name,u.display_name AS dispatched_by_name,COALESCE((SELECT jsonb_agg(jsonb_build_object('received_amount',r.received_amount::text,'received_by',ru.display_name,'received_at',r.received_at,'entry_number',je.entry_number,'note',r.note) ORDER BY r.received_at) FROM public.cash_transfer_receipts r JOIN public.app_users ru ON ru.id=r.received_by LEFT JOIN public.journal_entries je ON je.id=r.journal_entry_id WHERE r.transfer_id=t.id),'[]'::jsonb) AS receipts FROM public.cash_transfers t JOIN public.accounts fa ON fa.id=t.from_cashbox_id JOIN public.accounts ta ON ta.id=t.to_cashbox_id JOIN public.app_users u ON u.id=t.dispatched_by ORDER BY t.dispatched_at DESC LIMIT 100");
        return json({data:result.rows},200,headers);
      }
      if (request.method === "POST" && url.pathname === "/cash-transfers") {
        if(!await hasSectionAccess(user,"transferSection"))return json({error:"forbidden"},403,headers);
        const body=await readBody(request);
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const amount=String(body?.amount??"").trim(),currency=String(body?.currency_code||"");
        const carrier=String(body?.carrier_name||"").trim(),description=body?.description==null?null:String(body.description).trim()||null;
        if(!uuid.test(String(body?.from_cashbox_id||""))||!uuid.test(String(body?.to_cashbox_id||""))||!/^(?:0|[1-9]\d{0,14})(?:\.\d{1,8})?$/.test(amount)||Number(amount)<=0||!["USD","EUR","SYP"].includes(currency)||!carrier||carrier.length>120||(description&&description.length>500))
          return json({error:"invalid_cash_transfer_data",message:"تحقق من الصندوقين والعملة والمبلغ واسم الناقل."},400,headers);
        try{
          return await withIdempotency(request,user,async client=>{
            const created=await client.query("SELECT public.dispatch_cash_transfer($1,$2,$3,$4,$5,$6,$7) AS transfer_id",[user.id,body.from_cashbox_id,body.to_cashbox_id,currency,amount,carrier,description]);
            const details=await client.query("SELECT t.id,je.entry_number FROM public.cash_transfers t JOIN public.journal_entries je ON je.id=t.dispatch_entry_id WHERE t.id=$1",[created.rows[0].transfer_id]);
            return {body:{data:{id:details.rows[0].id,entry_number:details.rows[0].entry_number}},status:201};
          },headers,body);
        }catch(error){
          if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"cash_transfer_rejected",message:String(error?.message||"لم يتم تسليم التحويل. تحقق من الرصيد والصندوقين والعملة.").slice(0,240)},400,headers);
          throw error;
        }
      }
      const cashReceiveMatch=url.pathname.match(/^\/cash-transfers\/([0-9a-f-]{36})\/receive$/i);
      if(request.method==="POST"&&cashReceiveMatch){
        if(!await hasSectionAccess(user,"transferSection"))return json({error:"forbidden"},403,headers);
        const body=await readBody(request),amount=String(body?.received_amount??"").trim(),note=body?.note==null?null:String(body.note).trim()||null;
        if(!/^(?:0|[1-9]\d{0,14})(?:\.\d{1,8})?$/.test(amount)||Number(amount)<=0||(note&&note.length>300))
          return json({error:"invalid_cash_receipt_data",message:"أدخل المبلغ الذي وصل فعلياً بشكل صحيح."},400,headers);
        try{
          return await withIdempotency(request,user,async client=>{
            const received=await client.query("SELECT public.receive_cash_transfer($1,$2,$3,$4) AS entry_id",[user.id,cashReceiveMatch[1],amount,note]);
            const details=await client.query("SELECT entry_number FROM public.journal_entries WHERE id=$1",[received.rows[0].entry_id]);
            return {body:{data:{entry_id:received.rows[0].entry_id,entry_number:details.rows[0]?.entry_number}},status:201};
          },headers,body);
        }catch(error){
          if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"cash_receipt_rejected",message:String(error?.message||"لم يتم تأكيد الاستلام. تحقق من المبلغ المتبقي.").slice(0,240)},400,headers);
          throw error;
        }
      }

      if (request.method === "POST" && url.pathname === "/operations/transfer") {
        if(!await hasSectionAccess(user,"transferSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        const mode = String(body?.mode || "");
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        const amountPattern = /^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/;
        const validAmount = value => typeof value === "string" && amountPattern.test(value) && Number(value)>0;
        const currencyCode = value => typeof value === "string" && /^[A-Z]{3,8}$/.test(value);
        const description = body?.description == null ? null : String(body.description).trim() || null;
        if (description && description.length>500) return json({error:"invalid_transfer_data"},400,headers);
        let fn,args=[],checks=[];
        if(mode==="INTERNAL_CASH"){
          if(!uuid.test(String(body.from_cashbox_id||""))||!uuid.test(String(body.to_cashbox_id||""))||!validAmount(String(body.from_amount??""))||!currencyCode(body.from_currency))return json({error:"invalid_transfer_data"},400,headers);
          fn="record_internal_cash_transfer";args=[user.id,body.from_cashbox_id,body.to_cashbox_id,String(body.from_amount),body.from_currency,description];
          checks=[[body.from_cashbox_id,body.from_currency,"CASHBOX"],[body.to_cashbox_id,body.from_currency,"CASHBOX"]];
        } else if(mode==="COMPANY_PARTY"){
          if(!uuid.test(String(body.party_account_id||""))||!uuid.test(String(body.cashbox_id||""))||!["COMPANY_TO_PARTY","PARTY_TO_COMPANY"].includes(body.direction)||!validAmount(String(body.from_amount??""))||!currencyCode(body.from_currency))return json({error:"invalid_transfer_data"},400,headers);
          fn="record_company_party_transfer";args=[user.id,body.party_account_id,body.cashbox_id,body.direction,String(body.from_amount),body.from_currency,description];
          checks=[[body.party_account_id,body.from_currency,"PARTY"],[body.cashbox_id,body.from_currency,"CASHBOX"]];
        } else if(mode==="DIRECT_PARTY"){
          if(!uuid.test(String(body.sender_id||""))||!uuid.test(String(body.receiver_id||""))||!validAmount(String(body.from_amount??""))||!currencyCode(body.from_currency))return json({error:"invalid_transfer_data"},400,headers);
          fn="record_direct_party_transfer";args=[user.id,body.sender_id,body.receiver_id,String(body.from_amount),body.from_currency,description];
          checks=[[body.sender_id,body.from_currency,"PARTY"],[body.receiver_id,body.from_currency,"PARTY"]];
        } else if(mode==="CROSS_CURRENCY"){
          if(!uuid.test(String(body.sender_id||""))||!uuid.test(String(body.receiver_id||""))||!validAmount(String(body.from_amount??""))||!validAmount(String(body.to_amount??""))||!currencyCode(body.from_currency)||!currencyCode(body.to_currency)||body.from_currency===body.to_currency)return json({error:"invalid_transfer_data"},400,headers);
          fn="record_direct_cross_currency_transfer";args=[user.id,body.sender_id,body.receiver_id,String(body.from_amount),body.from_currency,String(body.to_amount),body.to_currency,description];
          checks=[[body.sender_id,body.from_currency,"PARTY"],[body.receiver_id,body.to_currency,"PARTY"]];
        } else return json({error:"invalid_transfer_mode"},400,headers);
        for(const [accountId,code,type] of checks){
          const q=await db().query("SELECT a.account_type,c.minor_units FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.id=$1 AND a.is_active=true",[accountId,code]);
          if(!q.rowCount || (type==="CASHBOX"?q.rows[0].account_type!=="CASHBOX":!["CUSTOMER","COMPANY"].includes(q.rows[0].account_type)))return json({error:"account_or_currency_not_available"},400,headers);
          const val=(mode==="CROSS_CURRENCY"&&accountId===body.receiver_id)?String(body.to_amount):String(body.from_amount);
          if((val.split(".")[1]||"").length>q.rows[0].minor_units)return json({error:"invalid_amount_precision"},400,headers);
        }
        try{
          const response=await withIdempotency(request,user,async client=>{
          let entry;if(mode==="DIRECT_PARTY"||mode==="CROSS_CURRENCY"){const commission=String(body.commission_amount??"0").trim(),broker=String(body.broker_expense_amount??"0").trim();if(!/^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(commission)||! /^(?:0|[1-9]\d{0,14})(?:\.\d{1,6})?$/.test(broker))return json({error:"invalid_transfer_charges"},400,headers);if(Number(commission)>0){if(!currencyCode(body.commission_currency)||!uuid.test(String(body.commission_payer_id||""))||!["CASHBOX","ON_ACCOUNT"].includes(body.commission_collection_method)||(body.commission_collection_method==="CASHBOX"&&!uuid.test(String(body.commission_cashbox_id||""))))return json({error:"invalid_commission_data"},400,headers);const payerCheck=await db().query("SELECT a.account_type,c.minor_units FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.id=$1 AND a.is_active=true",[body.commission_payer_id,body.commission_currency]);if(!payerCheck.rowCount||!["CUSTOMER","COMPANY"].includes(payerCheck.rows[0].account_type)||![body.sender_id,body.receiver_id].includes(body.commission_payer_id)||(commission.split(".")[1]||"").length>payerCheck.rows[0].minor_units)return json({error:"invalid_commission_payer_or_currency"},400,headers);if(body.commission_collection_method==="CASHBOX"){const cb=await db().query("SELECT c.minor_units FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.id=$1 AND a.account_type='CASHBOX' AND a.is_active=true",[body.commission_cashbox_id,body.commission_currency]);if(!cb.rowCount||(commission.split(".")[1]||"").length>cb.rows[0].minor_units)return json({error:"invalid_commission_cashbox"},400,headers);}}if(Number(broker)>0){if(!uuid.test(String(body.broker_account_id||""))||!currencyCode(body.broker_expense_currency||"USD"))return json({error:"invalid_broker_expense_data"},400,headers);const br=await db().query("SELECT a.account_type,c.minor_units FROM accounts a JOIN account_currencies ac ON ac.account_id=a.id AND ac.currency_code=$2 JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true WHERE a.id=$1 AND a.is_active=true",[body.broker_account_id,body.broker_expense_currency||"USD"]);if(!br.rowCount||br.rows[0].account_type!=="COMPANY"||(broker.split(".")[1]||"").length>br.rows[0].minor_units)return json({error:"invalid_broker_account_or_currency"},400,headers);}const wrapperArgs=[user.id,mode,body.sender_id,body.receiver_id,String(body.from_amount),body.from_currency,mode==="CROSS_CURRENCY"?String(body.to_amount):String(body.from_amount),mode==="CROSS_CURRENCY"?body.to_currency:body.from_currency,description,Number(commission)>0?commission:"0",Number(commission)>0?body.commission_currency:null,Number(commission)>0?body.commission_payer_id:null,Number(commission)>0?body.commission_collection_method:null,Number(commission)>0&&body.commission_collection_method==="CASHBOX"?body.commission_cashbox_id:null,Number(broker)>0?body.broker_account_id:null,Number(broker)>0?broker:"0",Number(broker)>0?(body.broker_expense_currency||"USD"):"USD"];entry=await client.query("SELECT public.record_direct_transfer_with_charges("+wrapperArgs.map((_,i)=>"$"+(i+1)).join(",")+") AS entry_id",wrapperArgs);}else{entry=await client.query("SELECT public."+fn+"("+args.map((_,i)=>"$"+(i+1)).join(",")+") AS entry_id",args);}
          const number=await client.query("SELECT entry_number FROM journal_entries WHERE id=$1",[entry.rows[0].entry_id]);
          return {body:{data:{entry_id:entry.rows[0].entry_id,entry_number:number.rows[0]?.entry_number,mode}},status:201};
          },headers,body);
          return response;
        }catch(error){
          if(["P0001","23514","23503","22P02"].includes(error?.code))return json({error:"transfer_rejected",message:String(error?.message||"لم يُقبل التحويل. تحقق من الحسابات والعملات والمبالغ ثم حاول مجدداً.").slice(0,240)},400,headers);
          throw error;
        }
      }

      if (request.method === "POST" && url.pathname === "/accounts") {
        if(!await hasSectionAccess(user,"addCustomerSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        const name = String(body?.name || "").trim();
        const accountType = String(body?.account_type || "").trim().toUpperCase();
        const accountCode = body?.account_code == null || String(body.account_code).trim() === "" ? null : String(body.account_code).trim();
        const branchId = body?.branch_id || null;
        const phone = body?.phone == null ? null : String(body.phone).trim() || null;
        const notes = body?.notes == null ? null : String(body.notes).trim() || null;
        if (!name || name.length > 200 || !["CUSTOMER", "COMPANY"].includes(accountType) ||
            (accountCode && accountCode.length > 80) || (phone && phone.length > 80) ||
            (branchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(branchId))) {
          return json({ error: "invalid_account_data" }, 400, headers);
        }
        try {
          const result = await db().query(
            "INSERT INTO accounts (account_code, name, account_type, branch_id, phone, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, account_code, name, account_type, branch_id, phone, notes, is_active, created_at",
            [accountCode, name, accountType, branchId, phone, notes, user.id]
          );
          return json({ data: result.rows[0] }, 201, headers);
        } catch (error) {
          if (error?.code === "23505") return json({ error: "account_code_exists" }, 409, headers);
          if (error?.code === "23503") return json({ error: "invalid_branch" }, 400, headers);
          throw error;
        }
      }

      const accountMatch = url.pathname.match(/^\/accounts\/([0-9a-f-]{36})$/i);
      if (request.method === "PATCH" && accountMatch) {
        if(!await hasSectionAccess(user,"accountsManagementSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) return json({ error: "invalid_account_data" }, 400, headers);
        const allowed = ["account_code", "name", "account_type", "branch_id", "phone", "notes", "is_active"];
        if (Object.keys(body).some(key => !allowed.includes(key))) return json({ error: "unsupported_field" }, 400, headers);
        const current = await db().query("SELECT id FROM accounts WHERE id = $1", [accountMatch[1]]);
        if (!current.rowCount) return json({ error: "account_not_found" }, 404, headers);
        const name = body.name === undefined ? undefined : String(body.name).trim();
        const accountType = body.account_type === undefined ? undefined : String(body.account_type).trim().toUpperCase();
        const accountCode = body.account_code === undefined ? undefined : (body.account_code == null || String(body.account_code).trim() === "" ? null : String(body.account_code).trim());
        const branchId = body.branch_id === undefined ? undefined : (body.branch_id || null);
        const phone = body.phone === undefined ? undefined : (body.phone == null ? null : String(body.phone).trim() || null);
        const notes = body.notes === undefined ? undefined : (body.notes == null ? null : String(body.notes).trim() || null);
        const active = body.is_active === undefined ? undefined : body.is_active;
        if ((name !== undefined && (!name || name.length > 200)) ||
            (accountType !== undefined && !["CUSTOMER", "COMPANY"].includes(accountType)) ||
            (accountCode && accountCode.length > 80) || (phone && phone.length > 80) ||
            (branchId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(branchId)) ||
            (active !== undefined && typeof active !== "boolean")) {
          return json({ error: "invalid_account_data" }, 400, headers);
        }
        try {
          const result = await db().query(
            "UPDATE accounts SET account_code=CASE WHEN $1::boolean THEN $2::varchar ELSE account_code END, name=COALESCE($3,name), account_type=COALESCE($4,account_type), branch_id=CASE WHEN $5::boolean THEN $6::uuid ELSE branch_id END, phone=CASE WHEN $7::boolean THEN $8::varchar ELSE phone END, notes=CASE WHEN $9::boolean THEN $10::text ELSE notes END, is_active=COALESCE($11,is_active), updated_by=$12, updated_at=now() WHERE id=$13 RETURNING id, account_code, name, account_type, branch_id, phone, notes, is_active, created_at",
            [accountCode !== undefined, accountCode ?? null, name ?? null, accountType ?? null, branchId !== undefined, branchId ?? null, phone !== undefined, phone ?? null, notes !== undefined, notes ?? null, active ?? null, user.id, accountMatch[1]]
          );
          return json({ data: result.rows[0] }, 200, headers);
        } catch (error) {
          if (error?.code === "23505") return json({ error: "account_code_exists" }, 409, headers);
          if (error?.code === "23503") return json({ error: "invalid_branch" }, 400, headers);
          throw error;
        }
      }

      const accountCurrencyMatch = url.pathname.match(/^\/accounts\/([0-9a-f-]{36})\/currencies$/i);
      if (request.method === "POST" && accountCurrencyMatch) {
        if(!await hasSectionAccess(user,"accountsManagementSection"))return json({error:"forbidden"},403,headers);
        const body = await readBody(request);
        const currencyCode = String(body?.currency_code || "").trim().toUpperCase();
        if (!/^[A-Z]{3,8}$/.test(currencyCode)) return json({ error: "invalid_currency" }, 400, headers);
        const account = await db().query("SELECT id FROM accounts WHERE id=$1", [accountCurrencyMatch[1]]);
        if (!account.rowCount) return json({ error: "account_not_found" }, 404, headers);
        const currency = await db().query("SELECT code FROM currencies WHERE code=$1 AND is_active=true", [currencyCode]);
        if (!currency.rowCount) return json({ error: "currency_not_available" }, 400, headers);
        await db().query("INSERT INTO account_currencies (account_id,currency_code,added_by) VALUES ($1,$2,$3) ON CONFLICT (account_id,currency_code) DO NOTHING", [accountCurrencyMatch[1], currencyCode, user.id]);
        return json({ data: { account_id: accountCurrencyMatch[1], currency_code: currencyCode } }, 201, headers);
      }

      const statementMatch = url.pathname.match(/^\/accounts\/([0-9a-f-]{36})\/statement$/i);
      if (request.method === "GET" && statementMatch) {
        if(!await hasSectionAccess(user,"accountsManagementSection"))return json({error:"forbidden"},403,headers);
        const accountId = statementMatch[1];
        const currency = url.searchParams.get("currency")?.trim().toUpperCase() || null;
        const fromDate = url.searchParams.get("from") || null;
        const toDate = url.searchParams.get("to") || null;
        const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get("limit") || "100", 10) || 100));
        const offset = Math.max(0, Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0);
        const account = await db().query("SELECT id FROM accounts WHERE id=$1", [accountId]);
        if (!account.rowCount) return json({ error: "account_not_found" }, 404, headers);
        const validDate = value => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value);
        if (!validDate(fromDate) || !validDate(toDate) || (fromDate && toDate && fromDate > toDate)) return json({ error: "invalid_date_range" }, 400, headers);
        if (currency) {
          const enabled = await db().query("SELECT 1 FROM account_currencies WHERE account_id=$1 AND currency_code=$2", [accountId, currency]);
          if (!enabled.rowCount) return json({ error: "currency_not_enabled_for_account" }, 400, headers);
        }
        const result = await db().query(
          `WITH base AS (
             SELECT je.id AS entry_id, je.entry_number, je.entry_type, je.description, je.effective_at, je.status, jl.line_no, jl.currency_code,
                    COALESCE(NULLIF(je.description,''), jl.memo) AS line_description,
                    CASE WHEN jl.party_effect='LAH' THEN CASE WHEN jl.credit_amount>0 THEN jl.party_amount ELSE -jl.party_amount END ELSE 0 END AS lah_delta,
                    CASE WHEN jl.party_effect='ALAYH' THEN CASE WHEN jl.debit_amount>0 THEN jl.party_amount ELSE -jl.party_amount END ELSE 0 END AS alayh_delta
             FROM journal_lines jl JOIN journal_entries je ON je.id=jl.entry_id
             WHERE jl.party_account_id=$1 AND je.status IN ('POSTED','REVERSED')
               AND ($2::text IS NULL OR jl.currency_code=$2)
               AND ($3::date IS NULL OR je.effective_at < ($3::date + INTERVAL '1 day'))
           ), running AS (
             SELECT *, SUM(lah_delta) OVER (PARTITION BY currency_code ORDER BY effective_at, entry_number, line_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS lah_balance,
                       SUM(alayh_delta) OVER (PARTITION BY currency_code ORDER BY effective_at, entry_number, line_no ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS alayh_balance
             FROM base
           ), filtered AS (SELECT * FROM running WHERE ($4::date IS NULL OR effective_at >= $4::date))
           SELECT *, COUNT(*) OVER() AS total_count FROM filtered
           ORDER BY effective_at DESC, entry_number DESC, line_no DESC LIMIT $5 OFFSET $6`,
          [accountId, currency, toDate, fromDate, limit, offset]
        );
        return json({ data: result.rows, pagination: { limit, offset, total: Number(result.rows[0]?.total_count || 0) } }, 200, headers);
      }

      const accountDetailMatch = url.pathname.match(/^\/accounts\/([0-9a-f-]{36})$/i);
      if (request.method === "GET" && accountDetailMatch) {
        if(!await hasSectionAccess(user,"accountsManagementSection"))return json({error:"forbidden"},403,headers);
        const accountResult = await db().query(
          "SELECT a.id, a.account_code, a.name, a.account_type, a.branch_id, b.name_ar AS branch_name, a.phone, a.notes, a.is_active, a.created_at, a.updated_at FROM accounts a LEFT JOIN branches b ON b.id = a.branch_id WHERE a.id = $1 LIMIT 1",
          [accountDetailMatch[1]]
        );
        if (!accountResult.rowCount) return json({ error: "account_not_found" }, 404, headers);
        const balances = await db().query(
          "SELECT c.code AS currency_code, COALESCE(p.lah_amount,0) AS lah_amount, COALESCE(p.alayh_amount,0) AS alayh_amount, COALESCE(p.net_amount,0) AS net_amount, COALESCE(p.net_position,'ZERO') AS net_position FROM account_currencies ac JOIN currencies c ON c.code=ac.currency_code AND c.is_active=true LEFT JOIN party_account_balances p ON p.currency_code=c.code AND p.account_id=ac.account_id WHERE ac.account_id=$1 ORDER BY CASE WHEN c.code='USD' THEN 0 ELSE 1 END,c.code",
          [accountDetailMatch[1]]
        );
        return json({ data: { account: accountResult.rows[0], balances: balances.rows } }, 200, headers);
      }

      if (request.method === "GET" && url.pathname === "/exchange/accounts") {
        const result=await db().query("SELECT a.id,a.name,a.account_type,a.branch_id,b.name_ar AS branch_name,COALESCE(array_agg(ac.currency_code ORDER BY ac.currency_code) FILTER (WHERE ac.currency_code IS NOT NULL),ARRAY[]::varchar[]) AS currencies FROM accounts a LEFT JOIN branches b ON b.id=a.branch_id LEFT JOIN account_currencies ac ON ac.account_id=a.id WHERE a.is_active=true AND a.account_type IN ('CASHBOX','WALLET','CUSTOMER','EXCHANGER','COMPANY') AND COALESCE(a.account_code,'')<>'SYS-CASH-TRANSIT' GROUP BY a.id,b.name_ar ORDER BY a.account_type,a.name");
        return json({data:result.rows},200,headers);
      }

      if (request.method === "GET" && url.pathname === "/accounts") {
        const result = await db().query(
          "SELECT a.id,a.account_code,a.name,a.account_type,a.branch_id,a.phone,a.notes,a.is_active,a.created_at,COALESCE(array_agg(ac.currency_code ORDER BY ac.currency_code) FILTER (WHERE ac.currency_code IS NOT NULL),ARRAY[]::varchar[]) AS currencies FROM accounts a LEFT JOIN account_currencies ac ON ac.account_id=a.id WHERE a.account_type IN ('CUSTOMER','COMPANY') GROUP BY a.id ORDER BY a.name"
        );
        return json({ data: result.rows }, 200, headers);
      }

      return json({ error: "not_found" }, 404, headers);
    } catch (error) {
      // Server-side diagnostic only; never return database details or secrets to the browser.
      console.error("wikiapi2 request failed", {
        path: url.pathname,
        method: request.method,
        error_name: error?.name || "Error",
        error_message: String(error?.message || "unknown").slice(0, 240)
      });
      return json({ error: "internal_server_error" }, 500, headers);
    }
  }
};
// Cashbox exchange inventory correction: DB functions are migrated separately.

// Rebuild trigger: cash-paid remittance UI currency source selection.
