/**
 * dash.js — the parents' dashboard for Snowbi: a web page, separate from the app.
 * An adult signs in with Google, adds a child once with the code the app shows ("קוד להורה"), and from
 * then on sees what the child did: days, minutes, activities, what was new, what was missed, how much of
 * each stage was met. It can also make a read-only key (for an agent or a tool), connect a new phone,
 * remove a phone and invite another adult.
 *
 * It only talks to the functions of backend/migrations/0002_accounts.sql; what it may read is decided there.
 * This page holds no address and no key: it gets the project's address and public key once from a setup
 * link (#setup=<base64url of {url,key}>) and keeps them in this browser.
 * The numbers come from the same code the tests use (insight.js = js/insight.js of the app).
 */
(function () {
  'use strict';
  const CFG = 'snowbi_dash_cfg', SES = 'snowbi_dash_session';
  const app = document.getElementById('app'), Insight = window.WMInsight;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const en = s => '<span class="ltr" lang="en">' + esc(s) + '</span>';
  const $ = (sel, root) => (root || app).querySelector(sel);
  const store = {
    get(k) { try { return JSON.parse(window.localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { window.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* this visit still works */ } },
    del(k) { try { window.localStorage.removeItem(k); } catch (e) { /* ignore */ } },
  };
  const state = { cfg: null, ses: null, learners: [], cur: null, days: 7, stages: [] };

  // ---------- setup link and sign-in ----------
  function readHash() {
    const h = window.location.hash || '';
    const setup = /[#&]setup=([A-Za-z0-9_-]+)/.exec(h);
    if (setup) {
      try {
        const o = JSON.parse(decodeURIComponent(escape(atob(setup[1].replace(/-/g, '+').replace(/_/g, '/')))));
        if (o && /^https:\/\/|^http:\/\/(localhost|127\.)/.test(o.url) && o.key) store.set(CFG, { url: String(o.url).replace(/\/+$/, ''), key: String(o.key) });
      } catch (e) { /* a broken link changes nothing */ }
    }
    const tok = /[#&]access_token=([^&]+)/.exec(h), rt = /[#&]refresh_token=([^&]+)/.exec(h), exp = /[#&]expires_in=(\d+)/.exec(h);
    if (tok) store.set(SES, { at: decodeURIComponent(tok[1]), rt: rt ? decodeURIComponent(rt[1]) : '', exp: Math.floor(Date.now() / 1000) + (exp ? Number(exp[1]) : 3600) });
    if (setup || tok || /[#&]error/.test(h)) { try { window.history.replaceState(null, '', window.location.pathname); } catch (e) { /* ignore */ } }
    return /[#&]error_description=([^&]+)/.exec(h);
  }
  async function session() {
    let s = store.get(SES);
    if (!s || !s.at) return null;
    if (Number(s.exp) - 60 > Date.now() / 1000) return s;
    if (!s.rt) return null;
    try {
      const res = await fetch(state.cfg.url + '/auth/v1/token?grant_type=refresh_token', { method: 'POST', headers: { apikey: state.cfg.key, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.rt }) });
      if (res.status !== 200) { if (res.status < 500 && res.status !== 429) store.del(SES); return null; }
      const d = await res.json();
      s = { at: d.access_token, rt: d.refresh_token || '', exp: Number(d.expires_at) || Math.floor(Date.now() / 1000) + (Number(d.expires_in) || 3600) };
      store.set(SES, s);
      return s;
    } catch (e) { return null; }
  }
  /** One of the server's functions. Throws a word the screens turn into a sentence. */
  async function rpc(fn, args) {
    const s = await session();
    if (!s) { const e = new Error('signed_out'); e.code = 'signed_out'; throw e; }
    let res = null;
    try { res = await fetch(state.cfg.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: state.cfg.key, Authorization: 'Bearer ' + s.at, 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) }); }
    catch (e) { const x = new Error('offline'); x.code = 'offline'; throw x; }
    let data = null;
    try { const t = await res.text(); data = t ? JSON.parse(t) : null; } catch (e) { data = null; }
    if (res.status >= 400) { const m = data && /^[a-z_]{3,40}$/.test(String(data.message)) ? data.message : (res.status === 404 ? 'not_ready' : 'error'); const x = new Error(m); x.code = m; throw x; }
    return data;
  }
  const WHY = { offline: 'אין חיבור לאינטרנט כרגע', signed_out: 'צריך להיכנס מחדש', not_ready: 'השרת עוד לא עודכן לגרסה הזאת', not_allowed: 'אין הרשאה לפעולה הזאת', too_many_tries: 'יותר מדי ניסיונות. מחכים רבע שעה',
    too_many_keys: 'יש כבר עשרה מפתחות פעילים. מבטלים אחד קודם', last_owner: 'אי אפשר להסיר את המנהל האחרון', adult_only: 'צריך להיכנס עם חשבון Google' };
  const why = e => WHY[e && e.code] || 'משהו לא הצליח. מנסים שוב בעוד רגע';

  // ---------- screens ----------
  function showSetup() {
    app.innerHTML = '<h1>הדף עוד לא מחובר</h1><div class="card"><p>כדי לחבר את הדף הזה ל-Snowbi פותחים פעם אחת את קישור ההגדרה שקיבלתם. אחר כך הדף זוכר.</p></div>';
  }
  function showSignIn(msg) {
    app.innerHTML = '<h1>כניסה להורים</h1><div class="card"><p>כאן רואים מה הילדים עשו ב-Snowbi: כמה זמן, מה תרגלו, מה היה חדש ומה קשה.</p>' +
      (msg ? '<p class="err">' + esc(msg) + '</p>' : '') +
      '<p><button class="main" id="google">כניסה עם Google</button></p><p class="muted small">נכנסים רק מבוגרים. לילדים אין חשבון, ואין צורך בכתובת מייל שלהם.</p></div>';
    $('#google').onclick = () => { window.location.href = state.cfg.url + '/auth/v1/authorize?provider=google&redirect_to=' + encodeURIComponent(window.location.origin + window.location.pathname); };
  }
  const ROLE = { owner: 'ניהול מלא', manager: 'ניהול', viewer: 'צפייה' };
  const ago = iso => { if (!iso) return 'עוד אין פעילות'; const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000); return d <= 0 ? 'פעילות היום' : d === 1 ? 'פעילות אתמול' : 'פעילות לפני ' + d + ' ימים'; };

  async function showLearners(note) {
    document.getElementById('signOut').classList.remove('hidden');
    app.innerHTML = '<p class="muted">טוען…</p>';
    try { state.learners = await rpc('analytics_learners'); } catch (e) { if (e.code === 'signed_out') return showSignIn(); app.innerHTML = '<p class="err">' + esc(why(e)) + '</p>'; return; }
    app.innerHTML = '<h1>הילדים</h1>' + (note ? '<p class="ok">' + esc(note) + '</p>' : '') +
      (state.learners.length ? '<div class="kids">' + state.learners.map((l, i) => '<button class="card kid" data-i="' + i + '"><b>' + esc(l.display_name) + '</b><span>' + esc(ago(l.last_event_at)) + '</span><span>' + ROLE[l.role] + '</span></button>').join('') + '</div>'
        : '<div class="card"><p>עוד לא חיברתם ילד או ילדה.</p></div>') +
      '<h2>חיבור ילד או ילדה</h2><div class="card"><p>באפליקציה, במכשיר שבו השחקן נוצר: הגדרות ← ״קוד להורה — לדשבורד״. את הקוד כותבים כאן.</p>' +
      '<div class="row"><input id="code" dir="ltr" maxlength="9" placeholder="ABCD-EFGH" autocomplete="off" autocapitalize="characters"><button class="main" id="claim">לחבר</button></div><p id="claimMsg" class="err" role="status"></p></div>';
    app.querySelectorAll('.kid').forEach(b => { b.onclick = () => showLearner(state.learners[Number(b.dataset.i)]); });
    $('#claim').onclick = async () => {
      const code = $('#code').value.trim(), msg = $('#claimMsg');
      if (code.replace(/[^A-Za-z0-9]/g, '').length !== 8) { msg.textContent = 'בקוד יש 8 אותיות וספרות'; return; }
      msg.textContent = 'בודקים…';
      try {
        const rows = await rpc('redeem_claim_code', { p_code: code });
        if (!rows || !rows.length) { msg.textContent = 'הקוד לא נכון, או שכבר לא בתוקף'; return; }
        showLearners(rows[0].display_name + ' — מחובר');
      } catch (e) { msg.textContent = why(e); }
    };
  }

  const KIND = { stage: 'קרב', boss: 'קרב בוס', escaped: 'חזרה על מילים', blitz: 'בליץ', scene: 'סצנה', game: 'משחק' };
  const OUT = { won: 'ניצחון', lost: 'הפסד', done: 'הושלם', over: 'הסתיים', quit: 'יציאה באמצע', left: 'נעזב באמצע' };
  const SRC = { map: 'מהמפה', daily: 'מהמשימה היומית', next: 'המשך לדרגה הבאה', again: 'שוב', list: 'מהרשימה', tab: 'מהלשונית', album: 'מהאלבום', study: 'אחרי הצצה במילים' };
  const min = sec => Math.round(sec / 60), pct = (a, b) => (b ? Math.round(100 * a / b) + '%' : '—');
  const sum = (list, f) => list.reduce((n, x) => n + f(x), 0);
  const offset = () => -new Date().getTimezoneOffset();
  const hhmm = iso => { const d = new Date(iso); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); };
  const dayName = key => { const d = new Date(key + 'T12:00:00'); return ['א׳', 'ב׳', 'ג׳', 'ד׳', 'ה׳', 'ו׳', 'ש׳'][d.getDay()] + ' ' + d.getDate() + '.' + (d.getMonth() + 1); };

  async function showLearner(l) {
    state.cur = l;
    app.innerHTML = '<p class="muted">טוען את ' + esc(l.display_name) + '…</p>';
    let events = [], player = null;
    try {
      const from = new Date(Date.now() - state.days * 86400000).toISOString();
      events = await rpc('analytics_events', { p_learner: l.learner_id, p_from: from, p_to: null, p_limit: 20000 });
      const st = await rpc('analytics_state', { p_learner: l.learner_id, p_day: null });
      player = st && st[0] && st[0].doc ? st[0].doc.player : null;
    } catch (e) { if (e.code === 'signed_out') return showSignIn(); app.innerHTML = '<p class="err">' + esc(why(e)) + '</p><p><button id="back">חזרה</button></p>'; $('#back').onclick = () => showLearners(); return; }
    const days = Insight.days(events, offset()), visits = Insight.visits(events), missed = Insight.missed(events, 12), cov = Insight.coverage(player, state.stages).filter(c => c.seen || c.stars);
    const t = f => sum(days, f), kinds = {}, src = {}, scenes = {};
    for (const d of days) {
      for (const k of Object.keys(d.started)) { kinds[k] = kinds[k] || { s: 0, f: 0, l: 0 }; kinds[k].s += d.started[k]; kinds[k].f += d.finished[k] || 0; kinds[k].l += d.left[k] || 0; }
      for (const k of Object.keys(d.bySource)) src[k] = (src[k] || 0) + d.bySource[k];
      for (const k of Object.keys(d.scenes)) { scenes[k] = scenes[k] || { s: 0, f: 0 }; scenes[k].s += d.scenes[k].started; scenes[k].f += d.scenes[k].finished; }
    }
    const top = Math.max(1, Math.max.apply(null, days.map(d => d.learnSec + d.gameSec).concat([60])));
    const answers = t(d => d.answers), right = t(d => d.right);
    const html = [];
    html.push('<p><button class="link" id="back">→ כל הילדים</button></p><h1>' + esc(l.display_name) + '</h1>');
    html.push('<div class="row"><label for="range">תקופה:</label><select id="range">' + [7, 14, 30].map(n => '<option value="' + n + '"' + (n === state.days ? ' selected' : '') + '>' + n + ' הימים האחרונים</option>').join('') + '</select></div>');
    if (!events.length) html.push('<div class="card"><p>אין פעילות רשומה בתקופה הזאת.</p><p class="muted small">הרישום התחיל בגרסה 0.1.17 של האפליקציה. מה שנעשה לפניה לא נרשם.</p></div>');
    html.push('<div class="tiles"><div class="tile"><b>' + days.length + '</b><span>ימים עם פעילות</span></div><div class="tile"><b>' + min(t(d => d.learnSec)) + '</b><span>דקות למידה</span></div>' +
      '<div class="tile"><b>' + min(t(d => d.gameSec)) + '</b><span>דקות משחק</span></div><div class="tile"><b>' + answers + '</b><span>תשובות</span></div><div class="tile"><b>' + pct(right, answers) + '</b><span>נכונות</span></div></div>');
    if (days.length) {
      html.push('<h2>כל יום</h2><div class="legend"><span><i style="background:var(--learn)"></i>למידה</span><span><i style="background:var(--game)"></i>משחקים</span><span class="muted">המספר: דקות</span></div>');
      html.push('<div class="days" role="img" aria-label="דקות למידה ומשחק בכל יום">' + days.map(d => '<div class="day"><span class="n">' + min(d.learnSec + d.gameSec) + '</span><div class="bar" style="height:' + Math.max(2, Math.round(130 * (d.learnSec + d.gameSec) / top)) + 'px">' +
        '<i class="l" style="flex:' + d.learnSec + '"></i><i class="g" style="flex:' + d.gameSec + '"></i></div></div>').join('') + '</div>');
      html.push('<div class="daynames">' + days.map(d => '<span>' + dayName(d.day) + '</span>').join('') + '</div>');
      html.push('<table><tr><th>יום</th><th class="num">למידה</th><th class="num">משחקים</th><th class="num">תשובות</th><th class="num">נכונות</th><th class="num">חדש</th><th class="num">חזרה</th></tr>' +
        days.map(d => '<tr><td>' + dayName(d.day) + '</td><td class="num">' + min(d.learnSec) + ' דק׳</td><td class="num">' + min(d.gameSec) + ' דק׳</td><td class="num">' + d.answers + '</td><td class="num">' + pct(d.right, d.answers) + '</td><td class="num">' + d.newItems + '</td><td class="num">' + d.repeatItems + '</td></tr>').join('') + '</table>');
      html.push('<h2>חדש מול חזרה</h2><table><tr><th></th><th class="num">תשובות</th><th class="num">נכונות</th></tr>' +
        '<tr><td>פעם ראשונה שפוגשים פריט</td><td class="num">' + t(d => d.first.n) + '</td><td class="num">' + pct(t(d => d.first.right), t(d => d.first.n)) + '</td></tr>' +
        '<tr><td>פריט שכבר ראו</td><td class="num">' + t(d => d.later.n) + '</td><td class="num">' + pct(t(d => d.later.right), t(d => d.later.n)) + '</td></tr>' +
        '<tr><td>מילים</td><td class="num">' + t(d => d.words.n) + '</td><td class="num">' + pct(t(d => d.words.right), t(d => d.words.n)) + '</td></tr>' +
        '<tr><td>משפטים</td><td class="num">' + t(d => d.sentences.n) + '</td><td class="num">' + pct(t(d => d.sentences.right), t(d => d.sentences.n)) + '</td></tr></table>');
      html.push('<h2>פעילויות</h2><table><tr><th>סוג</th><th class="num">התחילו</th><th class="num">סיימו</th><th class="num">נעזבו</th></tr>' +
        Object.keys(kinds).map(k => '<tr><td>' + (KIND[k] || esc(k)) + '</td><td class="num">' + kinds[k].s + '</td><td class="num">' + kinds[k].f + '</td><td class="num">' + kinds[k].l + '</td></tr>').join('') + '</table>');
      html.push('<p class="small">מאיפה התחילו: ' + (Object.keys(src).map(k => (SRC[k] || esc(k)) + ' — ' + src[k]).join(' · ') || '—') + '. המשימה היומית הציעה ' + t(d => d.suggested.shown) + ' צעדים, ו-' + t(d => d.suggested.taken) + ' פעילויות התחילו ממנה.</p>');
      if (Object.keys(scenes).length) html.push('<h3>סצנות</h3><table><tr><th>סצנה</th><th class="num">התחילו</th><th class="num">סיימו</th></tr>' + Object.keys(scenes).map(k => '<tr><td>' + en(k) + '</td><td class="num">' + scenes[k].s + '</td><td class="num">' + scenes[k].f + '</td></tr>').join('') + '</table>');
      if (missed.length) html.push('<h2>מה הכי קשה</h2><table><tr><th>פריט</th><th class="num">טעויות</th><th class="num">נכון</th></tr>' + missed.map(m => '<tr><td>' + en(m.en) + '</td><td class="num">' + m.wrong + '</td><td class="num">' + m.right + '</td></tr>').join('') + '</table>');
    }
    if (cov.length) html.push('<h2>כמה מכל שלב כבר פגשו</h2><p class="muted small">הכוכבים הם על קרבות שנוצחו. הפס הוא על למידה: כמה מהמילים והמשפטים של השלב כבר הופיעו.</p><table><tr><th>שלב</th><th>פגשו</th><th class="num">חלשים</th><th class="num">כוכבים</th></tr>' +
      cov.map(c => '<tr><td>' + esc(c.name) + ' <span class="muted small">' + esc(c.world) + '</span></td><td><span class="cov"><i style="width:' + (c.total ? Math.round(100 * c.seen / c.total) : 0) + '%"></i></span> ' + c.seen + ' / ' + c.total + '</td><td class="num">' + c.weak + '</td><td class="num">' + c.stars + '</td></tr>').join('') + '</table>');
    if (visits.length) {
      html.push('<h2>ביקורים אחרונים</h2>' + visits.slice(-12).reverse().map(v => '<details class="visit card"><summary>' + dayName(Insight.days([{ id: 'x', t: v.from, seq: 1, type: 'x', data: {} }], offset())[0].day) + ' · ' + hhmm(v.from) + '–' + hhmm(v.to) +
        ' · למידה ' + min(v.time.learn) + ' דק׳, משחקים ' + min(v.time.game) + ' דק׳ · ' + v.activities.length + ' פעילויות</summary><ul>' +
        v.activities.map(a => '<li>' + hhmm(a.at) + ' · ' + (KIND[a.kind] || esc(a.kind)) + ' ' + en(a.id) + (a.tier ? ' · דרגה ' + a.tier : '') + (a.src ? ' · ' + (SRC[a.src] || esc(a.src)) : '') + ' ← ' + (OUT[a.out] || esc(a.out)) +
          (a.kind === 'game' ? (a.score ? ' · ניקוד ' + a.score : '') : ' · ' + a.right + ' נכון, ' + a.wrong + ' לא') + (a.answers.length ? ' · חדשים: ' + a.answers.filter(x => x.first).length + ' מתוך ' + a.answers.length : '') + '</li>').join('') + '</ul></details>').join(''));
    }
    html.push(l.role === 'viewer' ? '' : '<details class="manage" id="manage"><summary>ניהול: מכשירים, מפתח קריאה, מבוגר נוסף</summary><div id="manageBody"><p class="muted">טוען…</p></div></details>');
    app.innerHTML = html.join('');
    $('#back').onclick = () => showLearners();
    $('#range').onchange = e => { state.days = Number(e.target.value); showLearner(l); };
    const m = $('#manage');
    if (m) m.addEventListener('toggle', () => { if (m.open) showManage(l); });
  }

  async function showManage(l) {
    const body = $('#manageBody'), isOwner = l.role === 'owner';
    let devices = [], keys = [];
    try { devices = await rpc('learner_devices', { p_learner: l.learner_id }); keys = await rpc('list_access_keys'); } catch (e) { body.innerHTML = '<p class="err">' + esc(why(e)) + '</p>'; return; }
    const live = keys.filter(k => !k.revoked_at && Date.parse(k.expires_at) > Date.now());
    body.innerHTML = '<h3>מכשירים שמחוברים ל' + esc(l.display_name) + '</h3><table><tr><th>מכשיר</th><th>מחובר מאז</th><th></th></tr>' +
      devices.map((d, i) => '<tr><td>' + esc(d.platform || 'מכשיר') + ' <span class="muted small ltr">' + esc(String(d.device_id).slice(0, 8)) + '</span></td><td>' + esc(new Date(d.granted_at).toLocaleDateString('he-IL')) + '</td><td><button class="link" data-dev="' + i + '">להסיר</button></td></tr>').join('') + '</table>' +
      '<p><button id="newPhone">קוד לחיבור טלפון חדש</button> <b id="phoneCode" class="ltr"></b></p>' +
      '<h3>מפתח קריאה</h3><p class="muted small">למי שמנתח את הנתונים בשבילכם — כלי או סוכן. המפתח רק קורא, נגמר לבד, ואפשר לבטל אותו. הוא מוצג פעם אחת.</p>' +
      '<div class="row"><input id="keyLabel" maxlength="60" placeholder="בשביל מה המפתח"><select id="keyDays"><option value="7">שבוע</option><option value="30" selected>30 יום</option><option value="90">90 יום</option></select><button id="newKey">ליצור מפתח</button></div>' +
      '<p id="keyOut"></p><table><tr><th>מפתח</th><th>עד</th><th class="num">שימושים</th><th></th></tr>' +
      (live.map((k, i) => '<tr><td>' + esc(k.label || 'בלי שם') + '</td><td>' + esc(new Date(k.expires_at).toLocaleDateString('he-IL')) + '</td><td class="num">' + k.uses + '</td><td><button class="link" data-key="' + i + '">לבטל</button></td></tr>').join('') || '<tr><td colspan="4" class="muted">אין מפתחות פעילים</td></tr>') + '</table>' +
      (isOwner ? '<h3>מבוגר נוסף</h3><div class="row"><select id="role"><option value="viewer">צפייה בלבד</option><option value="manager">ניהול</option><option value="owner">ניהול מלא</option></select><button id="invite">קוד הזמנה</button> <b id="inviteCode" class="ltr"></b></div>' +
        '<p class="muted small">המבוגר השני נכנס לדף הזה עם Google שלו וכותב את הקוד. הקוד טוב ל־10 דקות.</p>' : '') +
      '<p id="manageMsg" class="err" role="status"></p>';
    const msg = $('#manageMsg'), codeText = c => c.slice(0, 4) + '-' + c.slice(4);
    const guard = fn => async () => { msg.textContent = ''; try { await fn(); } catch (e) { msg.textContent = why(e); } };
    body.querySelectorAll('[data-dev]').forEach(b => { b.onclick = guard(async () => { if (!window.confirm('להסיר את המכשיר? המשחק שעליו יפסיק להישמר בענן.')) return; await rpc('revoke_device', { p_learner: l.learner_id, p_device: devices[Number(b.dataset.dev)].device_id }); showManage(l); }); });
    body.querySelectorAll('[data-key]').forEach(b => { b.onclick = guard(async () => { await rpc('revoke_access_key', { p_id: live[Number(b.dataset.key)].id }); showManage(l); }); });
    $('#newPhone').onclick = guard(async () => { const r = await rpc('create_pairing_code', { p_learner: l.learner_id }); $('#phoneCode').textContent = codeText(r[0].code); });
    $('#newKey').onclick = guard(async () => {
      const r = await rpc('create_access_key', { p_label: $('#keyLabel').value.trim(), p_learners: [l.learner_id], p_days: Number($('#keyDays').value) });
      $('#keyOut').innerHTML = '<span class="ok">המפתח נוצר. מעתיקים אותו עכשיו — הוא לא יוצג שוב:</span><input class="keybox" id="keyValue" readonly value="' + esc(r[0].key) + '">';
      $('#keyValue').onfocus = e => e.target.select();
    });
    if (isOwner) $('#invite').onclick = guard(async () => { const r = await rpc('create_claim_code', { p_learner: l.learner_id, p_role: $('#role').value }); $('#inviteCode').textContent = codeText(r[0].code); });
  }

  // ---------- start ----------
  async function start() {
    const err = readHash();
    state.cfg = store.get(CFG);
    document.getElementById('signOut').onclick = () => { store.del(SES); showSignIn(); document.getElementById('signOut').classList.add('hidden'); };
    if (!state.cfg || !state.cfg.url || !state.cfg.key) return showSetup();
    try { state.stages = await (await fetch('stages.json?v=1', { cache: 'no-cache' })).json(); } catch (e) { state.stages = []; }
    if (!(await session())) return showSignIn(err ? 'הכניסה לא הצליחה. מנסים שוב' : '');
    showLearners();
  }
  window.SnowbiDash = { start, state };
  // A setup link opened while the page is already open changes only the part after "#": read it then too.
  window.addEventListener('hashchange', () => { if (/[#&](setup|access_token)=/.test(window.location.hash || '')) start(); });
  start();
})();
