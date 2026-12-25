'use strict';
/* Majestic Auction — self-contained, zero npm dependencies. Node >=22.5 (node:sqlite).
   Owner-only selling: every lot is Majestic Cars property; customers bid/buy only.
   Env: PORT, DATABASE_PATH, OWNER_PIN, BENEFITPAY_IBAN,
        WHATSAPP, PAYMENT_DEADLINE_HOURS. No secrets in code. No commission. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { DatabaseSync } = require('node:sqlite');

try { for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\n/)) {
  const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; } } catch {}
const PORT = +process.env.PORT || 3000;
const OWNER_PIN = process.env.OWNER_PIN || 'CHANGE_ME_1234';
const DB_PATH = process.env.DATABASE_PATH || path.join(__dirname, 'data.db');
fs.mkdirSync(path.dirname(path.resolve(DB_PATH)), { recursive: true });
const db = new DatabaseSync(DB_PATH);
db.exec(`
CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, name TEXT, phone TEXT UNIQUE, email TEXT, pass TEXT, cpr TEXT,
  deposit INTEGER, deposit_status TEXT DEFAULT 'pending', created INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, account_id INTEGER, owner INTEGER DEFAULT 0, created INTEGER);
CREATE TABLE IF NOT EXISTS lots(id INTEGER PRIMARY KEY, type TEXT, title TEXT, details TEXT, image TEXT,
  opening INTEGER, increment INTEGER DEFAULT 50, reserve INTEGER DEFAULT 0, buy_now INTEGER DEFAULT 0,
  current_price INTEGER DEFAULT 0, leader_id INTEGER, status TEXT DEFAULT 'live', ends_at INTEGER, created INTEGER);
CREATE TABLE IF NOT EXISTS max_bids(lot_id INTEGER, account_id INTEGER, max_amount INTEGER, updated INTEGER, PRIMARY KEY(lot_id,account_id));
CREATE TABLE IF NOT EXISTS bids(id INTEGER PRIMARY KEY, lot_id INTEGER, account_id INTEGER, amount INTEGER, created INTEGER);
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, account_id INTEGER, kind TEXT, amount INTEGER, note TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS watchlist(account_id INTEGER, lot_id INTEGER, created INTEGER, PRIMARY KEY(account_id,lot_id));
CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY, account_id INTEGER, text TEXT, created INTEGER, seen INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS reset_codes(account_id INTEGER PRIMARY KEY, code TEXT, expires INTEGER);
CREATE TABLE IF NOT EXISTS bid_requests(key TEXT PRIMARY KEY, account_id INTEGER, lot_id INTEGER, kind TEXT, response TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS leads(id INTEGER PRIMARY KEY, kind TEXT, lang TEXT, data TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS questions(id INTEGER PRIMARY KEY, q TEXT, lang TEXT, created INTEGER);`);
// Idempotent migrations so the live Render disk DB upgrades in place.
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
const addCol = (t, c, def) => { if (!cols(t).includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
addCol('accounts', 'verified', 'INTEGER DEFAULT 0');
// Rev29: one account per email, enforced in the DB itself (case-insensitive).
// Root cause of the duplicates Majestic saw: before rev16 the signup had NO
// email check at all (email was an optional free-text field; the only UNIQUE
// column was phone), so the same email could be registered repeatedly with
// different phone numbers. Rev16 added an app-level SELECT guard, but no DB
// constraint and no cleanup of rows already duplicated. This partial unique
// index on LOWER(email) is the real fix — legacy rows with a blank email are
// excluded so they can never block it. Dedupe-tolerant: the live DB still
// holds the pre-rev16 duplicates, so if they block index creation we log and
// carry on (the signup guard still rejects new duplicates); the owner
// delete-account flow re-runs this after every deletion, so the constraint
// installs itself as soon as the last duplicate is removed — no crash.
function ensureEmailUniqueIndex() {
  try { db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_email_ci
      ON accounts(LOWER(email)) WHERE email IS NOT NULL AND TRIM(email) <> ''`); return true; }
  catch (e) { console.warn('[rev29] email unique index deferred (duplicates still present):', e.message); return false; } }
ensureEmailUniqueIndex();
addCol('lots', 'images', "TEXT DEFAULT '[]'");
addCol('lots', 'extra', "TEXT DEFAULT '{}'"); // car: year/mileage/condition/accidents/service · plate: plateType
addCol('lots', 'winner_paid', 'INTEGER DEFAULT 0');

const getSet = (k, d) => { const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k); return r ? r.v : d; };
db.prepare("DELETE FROM settings WHERE k='commission'").run(); // commissions removed
const setSet = (k, v) => db.prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));
if (!getSet('seeded')) {
  const now = Date.now();
  const ins = db.prepare("INSERT INTO lots(type,title,details,opening,increment,ends_at,created,extra) VALUES('plate',?,?,500,50,?,?,?)");
  ['606066', '600033', '600004', '666262'].forEach((p, i) =>
    ins.run('Bahrain Plate ' + p, 'Majestic Cars property · لوحة بحرينية ملك الفخامة للسيارات',
      now + (i + 2) * 864e5, now, JSON.stringify({ plate: p, plateType: 'Bahrain private' })));
  setSet('seeded', '1');
}
const hash = p => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(p, s, 32).toString('hex'); };
const verify = (p, h) => { try { const [s, x] = h.split(':');
  return crypto.timingSafeEqual(Buffer.from(x, 'hex'), crypto.scryptSync(p, s, 32)); } catch { return false; } };
// Rev34: gzip for JSON responses (node:zlib — still zero dependencies). The
// request handler stashes the request on res._req so this helper can see
// Accept-Encoding. Bodies under 1 KB are sent as-is (gzip framing would grow
// them); the SSE stream never goes through here.
const wantGzip = req => !!req && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
const json = (res, code, o) => { const buf = Buffer.from(JSON.stringify(o));
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  if (buf.length > 1024 && wantGzip(res._req)) { const gz = zlib.gzipSync(buf);
    res.writeHead(code, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length, Vary: 'Accept-Encoding' });
    return res.end(gz); }
  res.writeHead(code, headers); return res.end(buf); };
const body = req => new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 14e6) req.destroy(); });
  req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';')
  .map(s => { const i = s.indexOf('='); return i < 0 ? [s.trim(), ''] : [s.slice(0, i).trim(), decodeURIComponent(s.slice(i + 1).trim())]; })
  .filter(a => a[0]));
function session(req) { const t = cookies(req).ma_session; if (!t) return null;
  return db.prepare('SELECT * FROM sessions WHERE token=?').get(t) || null; }
function newSession(res, accountId, owner) { const t = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,account_id,owner,created) VALUES(?,?,?,?)').run(t, accountId || null, owner ? 1 : 0, Date.now());
  res.setHeader('Set-Cookie', `ma_session=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`); }
const publicSettings = () => ({ whatsapp: process.env.WHATSAPP || '36709990',
  deadlineHours: +getSet('deadline', process.env.PAYMENT_DEADLINE_HOURS || 48) });
// Rev31 SECURITY: the owner's BenefitPay banking details (IBAN + QR) are NOT
// public settings. Before rev31 they rode along in every unauthenticated
// /api/state response (and the QR image was served to anyone) — anyone on the
// internet could read the receiving IBAN. They now leave the server only for
// (a) the owner, or (b) an authenticated winner of an ended lot who still
// owes payment — the only two parties who ever need them. Everyone else's
// /api/state carries public settings only (whatsapp + deadlineHours).
const paymentSettings = () => ({ iban: getSet('iban', process.env.BENEFITPAY_IBAN || 'BH00XXXX00000000000000'),
  qr: qrView(getSet('qr', '')) });
const owesPayment = uid => !!uid && !!db.prepare(
  "SELECT 1 FROM lots WHERE leader_id=? AND status='won' AND winner_paid=0 LIMIT 1").get(uid);
function canSeePayment(req) { const s = session(req); if (!s) return false;
  return !!s.owner || owesPayment(s.account_id); }
const ledger = (accountId, kind, amount, note) =>
  db.prepare('INSERT INTO ledger(account_id,kind,amount,note,created) VALUES(?,?,?,?,?)').run(accountId, kind, amount, note, Date.now());
const notify = (accountId, text) => { if (accountId)
  db.prepare('INSERT INTO notifications(account_id,text,created) VALUES(?,?,?)').run(accountId, text, Date.now()); };
const parse = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };
const imgTag = s => s.length + '-' + crypto.createHash('sha1').update(s.slice(0, 512) + s.slice(-512)).digest('hex').slice(0, 10);
const isDataImg = s => typeof s === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(s);
const lotImgView = (lotId, idx, s) => !s ? s : isDataImg(s) ? `/api/lot-image/${lotId}/${idx}?v=${imgTag(s)}` : s;
const qrView = s => !s ? '' : isDataImg(s) ? `/api/qr-image?v=${imgTag(s)}` : s;
function sendDataImg(res, s) { const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(s || '');
  if (!m) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' });
  return res.end(Buffer.from(m[2], 'base64')); }
const MAX_IMG_CHARS = 1600000, MAX_IMGS_TOTAL = 10000000;
function cleanImages(list, curLot) { // returns stored strings, or null if invalid
  if (!Array.isArray(list)) return null;
  const out = []; let total = 0;
  for (const x of list.slice(0, 8)) {
    if (typeof x !== 'string' || !x) continue;
    let v = x;
    const ref = /^\/api\/lot-image\/(\d+)\/(\d+)(?:\?.*)?$/.exec(x); // existing photo kept on edit
    if (ref) { if (!curLot || +ref[1] !== curLot.id) return null;
      v = parse(curLot.images, [])[+ref[2]] || ''; if (!v) return null; }
    else if (isDataImg(x)) { if (x.length > MAX_IMG_CHARS) return null; }
    else if (/^https?:\/\//.test(x) && x.length < 2000) { /* legacy URL lots keep working */ }
    else return null;
    total += v.length; if (total > MAX_IMGS_TOTAL) return null;
    out.push(v);
  }
  return out;
}
const MAX_BID = 10000000;
const isInt = v => Number.isInteger(v) && Number.isFinite(v);
const err = (res, code, error, codeName, extra={}) => json(res, code, { error, code: codeName, ...extra });
// Live push (SSE): only a version ping, never private data. Clients refetch /api/state.
let stateVersion = 1; const sseClients = new Set();
function bump(lotId, kind) { stateVersion++;
  const msg = `data: ${JSON.stringify({ v: stateVersion, lotId: lotId || null, kind: kind || 'state' })}\n\n`;
  for (const c of sseClients) { try { c.write(msg); } catch { sseClients.delete(c); } } }
function nextMinimum(l, hasBids) {
  // Direct bidding (rev16): no proxy, no hidden maximum. The first bid must
  // reach the opening price; every later bid must reach the current price
  // PLUS the lot's configured increment — and the lot's price becomes exactly
  // that bid. (Rev31: was current_price + 1, which silently ignored the
  // increment — a lot at 75,000 with a 50 increment demanded only 75,001.)
  return hasBids ? l.current_price + (l.increment || 50) : l.opening;
}
function tx(fn) { db.exec('BEGIN IMMEDIATE'); try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; } }

function lotView(l, uid, full = true) {
  // Public bid history is fully anonymous: stable per-lot labels (Bidder #1, #2…)
  // assigned in order of each bidder's first bid on this lot. Names, phones and
  // account ids never leave the server here; only the owner admin sees names.
  // Rev34: full=false is the LIST summary — no bid history at all, and the two
  // history queries are skipped entirely. The client fetches the full view
  // per lot from /api/lot/:id only when a detail opens or that lot changes.
  let bids;
  if (full) {
    const anon = new Map(db.prepare(`SELECT account_id, MIN(id) AS first FROM bids WHERE lot_id=?
      GROUP BY account_id ORDER BY first`).all(l.id).map((r, i) => [r.account_id, i + 1]));
    bids = db.prepare(`SELECT amount,created,account_id FROM bids
      WHERE lot_id=? ORDER BY id DESC LIMIT 30`).all(l.id)
      .map(b => ({ amount: b.amount, created: b.created, bidderNo: anon.get(b.account_id),
        mine: !!(uid && b.account_id === uid) }));
  }
  const bidCount = db.prepare('SELECT COUNT(*) AS c FROM bids WHERE lot_id=?').get(l.id).c;
  const watchCount = db.prepare('SELECT COUNT(*) AS c FROM watchlist WHERE lot_id=?').get(l.id).c;
  const myBidRow = uid ? db.prepare('SELECT MAX(amount) AS m FROM bids WHERE lot_id=? AND account_id=?').get(l.id, uid) : null;
  const myBid = myBidRow && myBidRow.m !== null && myBidRow.m !== undefined ? myBidRow.m : null;
  const storedImgs = parse(l.images, []);
  return { id: l.id, type: l.type, title: l.title, details: l.details,
    image: storedImgs.length ? lotImgView(l.id, 0, storedImgs[0]) : lotImgView(l.id, 0, l.image || ''),
    images: storedImgs.map((s, i) => lotImgView(l.id, i, s)), extra: parse(l.extra, {}), opening: l.opening, increment: l.increment,
    buyNow: l.buy_now, currentPrice: l.current_price, status: l.status, endsAt: l.ends_at,
    created: l.created, watchCount,
    hasReserve: !!l.reserve,
    reserveMet: !l.reserve ? true : (bidCount > 0 && l.current_price >= l.reserve), // amount stays hidden
    leading: !!(uid && l.leader_id === uid),
    outbid: !!(uid && myBid && l.leader_id !== uid && l.status === 'live'),
    myBid,
    wonByMe: !!(uid && l.status === 'won' && l.leader_id === uid),
    nextMinimum: nextMinimum(l, bidCount > 0),
    bidCount, ...(full ? { bids } : {}) };
}
function closeLot(l) {
  if (l.status !== 'live') return;
  const won = !!(l.leader_id && (!l.reserve || l.current_price >= l.reserve));
  db.prepare('UPDATE lots SET status=? WHERE id=?').run(won ? 'won' : 'unsold', l.id);
  if (won) {
    const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(l.leader_id);
    const s = publicSettings();
    const deposit = acc ? acc.deposit : 0, due = Math.max(0, l.current_price - deposit);
    ledger(l.leader_id, 'winner_due', due,
      `${l.title}: price ${l.current_price} − deposit ${deposit} = ${due} BD due within ${s.deadlineHours}h`);
    notify(l.leader_id, `You won ${l.title}. Amount due ${due} BD (deposit deducted), pay within ${s.deadlineHours}h via BenefitPay.`);
  }
}
function refresh() { const due = db.prepare("SELECT * FROM lots WHERE status='live' AND ends_at<=?").all(Date.now());
  if (due.length) { due.forEach(closeLot); bump(null, 'closed'); } }
function requireBidder(s, res) {
  if (!s || !s.account_id) { err(res, 401, 'Create an account first', 'AUTH_REQUIRED'); return null; }
  const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(s.account_id);
  if (!acc || acc.deposit_status !== 'confirmed') {
    err(res, 403, 'Deposit not confirmed yet — pay via BenefitPay, Majestic confirms, then you can bid', 'DEPOSIT_NOT_CONFIRMED'); return null; }
  return acc;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res._req = req; // Rev34: lets the json() helper honour Accept-Encoding.
  try {
    if (p === '/api/state') { refresh(); const s = session(req);
      const user = s && s.account_id
        ? db.prepare('SELECT id,name,phone,email,cpr,deposit,deposit_status,verified FROM accounts WHERE id=?').get(s.account_id) : null;
      if (user) user.needsCpr = !user.cpr; // legacy accounts (created before CPR login) are prompted to add it once
      // Rev34: ?lots=summary returns list summaries (no bid histories) — that
      // is what the client loads for browsing. The default keeps the full
      // shape (bid/buynow responses and older callers rely on it).
      const lots = db.prepare("SELECT * FROM lots WHERE status!='hidden' ORDER BY (status='live') DESC, ends_at").all()
        .map(l => lotView(l, user && user.id, url.searchParams.get('lots') !== 'summary'));
      // Rev31: banking details join the state ONLY for the owner or a winner
      // who owes payment on an ended lot; guests and ordinary bidders get
      // public settings only — no iban key, no qr key, anywhere in the body.
      const settings = publicSettings();
      if (s && (s.owner || (user && owesPayment(user.id)))) Object.assign(settings, paymentSettings());
      const out = { lots, user, owner: !!(s && s.owner), settings, ledger: [], watchlist: [], myBids: [], wins: [], notifications: [] };
      if (user) {
        out.ledger = db.prepare('SELECT * FROM ledger WHERE account_id=? ORDER BY id DESC LIMIT 50').all(user.id);
        out.watchlist = db.prepare('SELECT lot_id FROM watchlist WHERE account_id=?').all(user.id).map(r => r.lot_id);
        out.myBids = db.prepare(`SELECT b.lot_id, MAX(b.amount) AS my_bid, l.title, l.current_price, l.leader_id, l.status, l.ends_at
          FROM bids b JOIN lots l ON l.id=b.lot_id WHERE b.account_id=? GROUP BY b.lot_id ORDER BY l.ends_at`).all(user.id)
          .map(r => ({ lotId: r.lot_id, myBid: r.my_bid, title: r.title, currentPrice: r.current_price,
            leading: r.leader_id === user.id, status: r.status, endsAt: r.ends_at }));
        out.wins = db.prepare("SELECT * FROM lots WHERE leader_id=? AND status='won' ORDER BY ends_at DESC").all(user.id)
          .map(l => { const s2 = publicSettings();
            return { lotId: l.id, title: l.title, price: l.current_price, deposit: user.deposit,
              due: Math.max(0, l.current_price - user.deposit), deadlineHours: s2.deadlineHours, paid: !!l.winner_paid }; });
        out.notifications = db.prepare('SELECT * FROM notifications WHERE account_id=? ORDER BY id DESC LIMIT 30').all(user.id);
      }
      return json(res, 200, out); }
    const lotRef = /^\/api\/lot\/(\d+)$/.exec(p);
    if (lotRef && req.method === 'GET') { refresh(); const s = session(req);
      const l = db.prepare("SELECT * FROM lots WHERE id=? AND status!='hidden'").get(+lotRef[1]);
      if (!l) return json(res, 404, { error: 'Lot not found', code: 'LOT_NOT_FOUND' });
      return json(res, 200, { lot: lotView(l, s && s.account_id ? s.account_id : null) }); }
    if (p === '/api/qr-image') { // Rev31: the BenefitPay QR image is banking data — same gate as the IBAN.
      if (!canSeePayment(req)) { res.writeHead(404); return res.end('Not found'); }
      return sendDataImg(res, getSet('qr', '')); }
    const imgRef = /^\/api\/lot-image\/(\d+)\/(\d+)$/.exec(p);
    if (imgRef) { const l = db.prepare('SELECT image,images FROM lots WHERE id=?').get(+imgRef[1]);
      const stored = l ? parse(l.images, []) : [];
      return sendDataImg(res, stored[+imgRef[2]] || (+imgRef[2] === 0 && l ? l.image : '')); }
    if (p === '/api/events') { res.writeHead(200, { 'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`data: ${JSON.stringify({ v: stateVersion, kind: 'hello' })}\n\n`);
      sseClients.add(res);
      const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch {} }, 25000);
      req.on('close', () => { clearInterval(hb); sseClients.delete(res); });
      return; }
    if (req.method === 'POST') { const b = await body(req); const s = session(req);
      if (p === '/api/lead') { // Revision 7 (additive): showroom lead memory for the finance / sell / trade-in forms.
        const kind = ['finance', 'sell', 'tradein'].includes(b.kind) ? b.kind : 'other';
        const clean = {};
        for (const [k, v] of Object.entries(b)) { if (k === 'kind' || k === 'lang') continue;
          if (typeof v === 'string' || typeof v === 'number') clean[String(k).slice(0, 40)] = String(v).slice(0, 500); }
        db.prepare('INSERT INTO leads(kind,lang,data,created) VALUES(?,?,?,?)')
          .run(kind, b.lang === 'ar' ? 'ar' : 'en', JSON.stringify(clean), Date.now());
        return json(res, 200, { ok: true }); }
      if (p === '/api/question') { // Revision 22 (additive): unanswered Ask Majestic chat questions, for the owner to review.
        const q = typeof b.q === 'string' ? b.q.slice(0, 500).trim() : '';
        if (q) db.prepare('INSERT INTO questions(q,lang,created) VALUES(?,?,?)').run(q, b.lang === 'ar' ? 'ar' : 'en', Date.now());
        return json(res, 200, { ok: true }); }
      if (p === '/api/signup') {
        // Rev16: full registration — full name, CPR (exactly 9 digits), phone,
        // email, password + confirm password. Deposit step after signup unchanged.
        const name = String(b.name || '').trim(), phone = String(b.phone || '').trim(),
          email = String(b.email || '').trim().toLowerCase(), cpr = String(b.cpr || '').replace(/[\s-]/g, ''),
          pass = String(b.password || '');
        if (!name) return json(res, 400, { error: 'Full name required' });
        if (!/^\d{9}$/.test(cpr)) return json(res, 400, { error: 'CPR must be exactly 9 digits' });
        if (!phone) return json(res, 400, { error: 'Phone number required' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Enter a valid email address' });
        if (pass.length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
        if (b.confirmPassword !== undefined && String(b.confirmPassword) !== pass)
          return json(res, 400, { error: 'Passwords do not match' });
        if (![100, 200, 500].includes(+b.deposit)) return json(res, 400, { error: 'Choose fixed deposit 100, 200 or 500 BD' });
        if (db.prepare('SELECT 1 FROM accounts WHERE LOWER(email)=LOWER(?)').get(email))
          return json(res, 400, { error: 'This email already has an account — please log in' });
        try { const r = db.prepare('INSERT INTO accounts(name,phone,email,pass,cpr,deposit,created) VALUES(?,?,?,?,?,?,?)')
            .run(name.slice(0, 80), phone.slice(0, 20), email.slice(0, 120),
              hash(pass), cpr, +b.deposit, Date.now());
          ledger(r.lastInsertRowid, 'deposit_pending', +b.deposit, 'Deposit pending BenefitPay + owner confirmation');
          notify(r.lastInsertRowid, 'Welcome to Majestic Auction. Pay your deposit via BenefitPay; bidding unlocks after Majestic confirms.');
          newSession(res, r.lastInsertRowid, false); return json(res, 200, { ok: true }); }
        catch { // UNIQUE failure: email index (rev29) or phone column — say which.
          if (db.prepare('SELECT 1 FROM accounts WHERE LOWER(email)=LOWER(?)').get(email))
            return json(res, 400, { error: 'This email already has an account — please log in' });
          return json(res, 400, { error: 'Phone already registered — log in' }); } }
      if (p === '/api/login') { // Rev16: login is email + password + CPR — all three must match the account.
        const email = String(b.email || '').trim().toLowerCase(), cpr = String(b.cpr || '').replace(/[\s-]/g, '');
        const a = db.prepare('SELECT * FROM accounts WHERE LOWER(email)=LOWER(?)').get(email);
        if (!a || !verify(b.password || '', a.pass)) return json(res, 401, { error: 'Wrong email or password' });
        const stored = String(a.cpr || '').replace(/[\s-]/g, '');
        if (stored && stored !== cpr)
          return json(res, 401, { error: 'Wrong CPR — enter the CPR you registered with' });
        newSession(res, a.id, false); return json(res, 200, { ok: true, needsCpr: !stored }); }
      if (p === '/api/account/cpr') { // Rev16: legacy accounts with no CPR on file set it once, while signed in.
        if (!s || !s.account_id) return json(res, 401, { error: 'Create an account first' });
        const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(s.account_id);
        if (!a) return json(res, 404, { error: 'Account not found' });
        if (a.cpr) return json(res, 400, { error: 'CPR already on file — ask Majestic on WhatsApp to change it' });
        const cpr = String(b.cpr || '').replace(/[\s-]/g, '');
        if (!/^\d{9}$/.test(cpr)) return json(res, 400, { error: 'CPR must be exactly 9 digits' });
        db.prepare('UPDATE accounts SET cpr=? WHERE id=?').run(cpr, a.id);
        return json(res, 200, { ok: true }); }
      if (p === '/api/logout') { const t = cookies(req).ma_session;
        if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
        res.setHeader('Set-Cookie', 'ma_session=; Path=/; Max-Age=0'); return json(res, 200, { ok: true }); }
      if (p === '/api/reset') { // code generated by owner in admin, sent to customer on WhatsApp
        const a = db.prepare('SELECT * FROM accounts WHERE phone=?').get(b.phone || '');
        const r = a && db.prepare('SELECT * FROM reset_codes WHERE account_id=?').get(a.id);
        if (!a || !r || r.code !== String(b.code || '') || r.expires < Date.now())
          return json(res, 400, { error: 'Invalid or expired reset code — ask Majestic on WhatsApp' });
        if (String(b.newPassword || '').length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
        db.prepare('UPDATE accounts SET pass=? WHERE id=?').run(hash(b.newPassword), a.id);
        db.prepare('DELETE FROM reset_codes WHERE account_id=?').run(a.id);
        db.prepare('DELETE FROM sessions WHERE account_id=?').run(a.id);
        return json(res, 200, { ok: true }); }
      if (p === '/api/watch') { if (!s || !s.account_id) return json(res, 401, { error: 'Create an account first' });
        const lotId = +b.lotId, ex = db.prepare('SELECT 1 FROM watchlist WHERE account_id=? AND lot_id=?').get(s.account_id, lotId);
        if (ex) db.prepare('DELETE FROM watchlist WHERE account_id=? AND lot_id=?').run(s.account_id, lotId);
        else db.prepare('INSERT INTO watchlist(account_id,lot_id,created) VALUES(?,?,?)').run(s.account_id, lotId, Date.now());
        return json(res, 200, { ok: true, watching: !ex }); }
      if (p === '/api/notifications/seen') { if (s && s.account_id)
          db.prepare('UPDATE notifications SET seen=1 WHERE account_id=?').run(s.account_id);
        return json(res, 200, { ok: true }); }
      if (p === '/api/bid') { refresh(); const acc = requireBidder(s, res); if (!acc) return;
        const key = typeof b.idempotencyKey === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(b.idempotencyKey) ? b.idempotencyKey : null;
        if (key) { const dup = db.prepare('SELECT * FROM bid_requests WHERE key=?').get(key);
          if (dup) { if (dup.account_id !== acc.id || dup.lot_id !== +b.lotId || dup.kind !== 'bid')
              return err(res, 409, 'Duplicate request', 'DUPLICATE');
            const lot0 = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
            return json(res, 200, { ...parse(dup.response, {}), duplicate: true,
              lot: lot0 ? lotView(lot0, acc.id) : null }); } }
        const out = tx(() => {
          const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
          if (!l) return { status: 404, body: { error: 'Lot not found', code: 'LOT_NOT_FOUND' } };
          if (l.status !== 'live' || l.ends_at <= Date.now())
            return { status: 409, body: { error: 'Auction closed', code: 'AUCTION_CLOSED', lot: lotView(l, acc.id) } };
          // Rev16 DIRECT bidding: the amount sent IS the new price. No maximum,
          // no proxy, no automatic counter-bids — the bidder leads at exactly
          // the amount they entered. (b.maxAmount tolerated from stale pages.)
          const amount = b.amount !== undefined ? b.amount : b.maxAmount;
          if (!isInt(amount) || amount <= 0 || amount > MAX_BID)
            return { status: 400, body: { error: `Enter a whole amount between 1 and ${MAX_BID} BD`, code: 'INVALID_AMOUNT' } };
          const bidCount = db.prepare('SELECT COUNT(*) AS c FROM bids WHERE lot_id=?').get(l.id).c;
          const min = nextMinimum(l, bidCount > 0);
          if (amount < min)
            return { status: 400, body: { error: bidCount > 0
                ? `Minimum bid is ${min} BD (current price ${l.current_price} BD + ${l.increment} BD increment)`
                : `Minimum bid ${min} BD`, code: 'MIN_BID', minimum: min, lot: lotView(l, acc.id) } };
          const prevLeader = l.leader_id, now = Date.now();
          db.prepare('INSERT INTO bids(lot_id,account_id,amount,created) VALUES(?,?,?,?)').run(l.id, acc.id, amount, now);
          // Anti-sniping: an accepted bid in the last 5 minutes extends the auction to 5 minutes remaining.
          let ends = l.ends_at, extended = false;
          if (ends - now < 5 * 60e3) { ends = now + 5 * 60e3; extended = true; }
          db.prepare('UPDATE lots SET current_price=?,leader_id=?,ends_at=? WHERE id=?').run(amount, acc.id, ends, l.id);
          if (prevLeader && prevLeader !== acc.id)
            notify(prevLeader, `You were outbid on ${l.title}. Current price ${amount} BD. / تجاوزوك على ${l.title}. السعر الحالي ${amount} دينار.`);
          const fresh = db.prepare('SELECT * FROM lots WHERE id=?').get(l.id);
          const bodyOut = { ok: true, leading: true, outbid: false,
            currentPrice: amount, endsAt: ends, extended,
            reserveMet: !l.reserve || amount >= l.reserve, hasReserve: !!l.reserve,
            nextMinimum: nextMinimum(fresh, true), lot: lotView(fresh, acc.id) };
          if (key) db.prepare('INSERT INTO bid_requests(key,account_id,lot_id,kind,response,created) VALUES(?,?,?,?,?,?)')
            .run(key, acc.id, l.id, 'bid', JSON.stringify(bodyOut), now);
          return { status: 200, body: bodyOut, bumpLot: l.id };
        });
        if (out.bumpLot) bump(out.bumpLot, 'bid');
        return json(res, out.status, out.body); }
      if (p === '/api/buynow') { refresh(); const acc = requireBidder(s, res); if (!acc) return;
        const key = typeof b.idempotencyKey === 'string' && /^[A-Za-z0-9-]{8,80}$/.test(b.idempotencyKey) ? b.idempotencyKey : null;
        if (key) { const dup = db.prepare('SELECT * FROM bid_requests WHERE key=?').get(key);
          if (dup) { if (dup.account_id !== acc.id || dup.lot_id !== +b.lotId || dup.kind !== 'buynow')
              return err(res, 409, 'Duplicate request', 'DUPLICATE');
            const lot0 = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
            return json(res, 200, { ...parse(dup.response, {}), duplicate: true, lot: lot0 ? lotView(lot0, acc.id) : null }); } }
        const out = tx(() => {
          const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
          if (!l) return { status: 404, body: { error: 'Lot not found', code: 'LOT_NOT_FOUND' } };
          if (l.status !== 'live' || l.ends_at <= Date.now())
            return { status: 409, body: { error: 'Auction closed', code: 'AUCTION_CLOSED', lot: lotView(l, acc.id) } };
          if (!l.buy_now) return { status: 400, body: { error: 'Buy now not available', code: 'BUYNOW_UNAVAILABLE', lot: lotView(l, acc.id) } };
          if (l.current_price >= l.buy_now)
            return { status: 409, body: { error: 'Current bid already reached the buy-now price — bid normally', code: 'BUYNOW_PASSED', lot: lotView(l, acc.id) } };
          if (b.expectedPrice !== undefined && +b.expectedPrice !== l.buy_now)
            return { status: 409, body: { error: `Buy-now price changed to ${l.buy_now} BD`, code: 'PRICE_CHANGED', lot: lotView(l, acc.id) } };
          const prevLeader = l.leader_id, now = Date.now();
          db.prepare('UPDATE lots SET current_price=?,leader_id=?,ends_at=? WHERE id=?').run(l.buy_now, acc.id, now, l.id);
          db.prepare('INSERT INTO bids(lot_id,account_id,amount,created) VALUES(?,?,?,?)').run(l.id, acc.id, l.buy_now, now);
          closeLot(db.prepare('SELECT * FROM lots WHERE id=?').get(l.id));
          if (prevLeader && prevLeader !== acc.id)
            notify(prevLeader, `${l.title} was bought now for ${l.buy_now} BD. / تم شراء ${l.title} فوراً بـ ${l.buy_now} دينار.`);
          const fresh = db.prepare('SELECT * FROM lots WHERE id=?').get(l.id);
          const bodyOut = { ok: true, won: fresh.status === 'won', currentPrice: l.buy_now, lot: lotView(fresh, acc.id) };
          if (key) db.prepare('INSERT INTO bid_requests(key,account_id,lot_id,kind,response,created) VALUES(?,?,?,?,?,?)')
            .run(key, acc.id, l.id, 'buynow', JSON.stringify(bodyOut), now);
          return { status: 200, body: bodyOut, bumpLot: l.id };
        });
        if (out.bumpLot) bump(out.bumpLot, 'buynow');
        return json(res, out.status, out.body); }
      // ---- Owner only: customers can NEVER add/sell lots ----
      if (p === '/api/owner/login') { if (String(b.pin) !== OWNER_PIN) return json(res, 401, { error: 'Wrong PIN' });
        newSession(res, null, true); return json(res, 200, { ok: true }); }
      if (p.startsWith('/api/owner/')) { if (!s || !s.owner) return json(res, 403, { error: 'Owner only' });
        if (p === '/api/owner/accounts') return json(res, 200, {
          accounts: db.prepare('SELECT id,name,phone,email,cpr,deposit,deposit_status,verified,created FROM accounts ORDER BY id DESC').all(),
          ledger: db.prepare('SELECT l.*,a.name FROM ledger l LEFT JOIN accounts a ON a.id=l.account_id ORDER BY l.id DESC LIMIT 150').all(),
          lots: db.prepare("SELECT id,type,title,current_price,reserve,buy_now,status,ends_at,winner_paid FROM lots WHERE status!='hidden' ORDER BY ends_at").all() });
        if (p === '/api/owner/deposit') { const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (!a) return json(res, 404, { error: 'Account not found' });
          if (a.deposit_status !== 'confirmed') { db.prepare("UPDATE accounts SET deposit_status='confirmed' WHERE id=?").run(a.id);
            ledger(a.id, 'deposit_confirmed', a.deposit, 'BenefitPay deposit confirmed by owner');
            notify(a.id, 'Deposit confirmed — you can bid now.'); }
          bump(null, 'account'); // online user unlocks bidding live, no re-login
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/refund') { const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (!a) return json(res, 404, { error: 'Account not found' });
          const leading = db.prepare("SELECT title FROM lots WHERE leader_id=? AND status IN ('live','won') AND winner_paid=0").get(a.id);
          if (leading) return json(res, 409, { error: 'Cannot refund: this bidder is leading/won ' + leading.title });
          db.prepare("UPDATE accounts SET deposit_status='refunded' WHERE id=?").run(a.id);
          ledger(a.id, 'deposit_refunded', -a.deposit, 'Deposit refunded by owner');
          notify(a.id, 'Your deposit was refunded by Majestic Cars.'); bump(null, 'account'); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/verify') { db.prepare('UPDATE accounts SET verified=? WHERE id=?').run(b.verified ? 1 : 0, +b.accountId);
          bump(null, 'account'); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/delete-account') { // Rev29: owner can delete a customer account.
          const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (!a) return json(res, 404, { error: 'Account not found' });
          // The Owner PIN identity has no accounts row, so it can never be the
          // target; this guard covers a hypothetical account-linked session.
          if (s.account_id && s.account_id === a.id)
            return json(res, 400, { error: 'You cannot delete your own account' });
          // Money / live-state safety — never orphan a lot or held money:
          // (1) leading a live lot, or winner of a won-but-unpaid lot (same
          // predicate the refund flow uses) blocks until that lot is settled;
          // (2) a CONFIRMED deposit is money held — refund it first. A merely
          // 'pending' deposit was never received, so it does not block; its
          // ledger rows stay as history either way.
          const blocking = db.prepare(`SELECT id,title,status FROM lots WHERE leader_id=?
            AND (status='live' OR (status='won' AND winner_paid=0))`).get(a.id);
          if (blocking) return json(res, 409, { error: blocking.status === 'live'
            ? `Cannot delete: this account is currently leading "${blocking.title}" — wait for the auction to end or close the lot first`
            : `Cannot delete: this account won "${blocking.title}" and has not paid yet — settle that lot first` });
          if (a.deposit_status === 'confirmed')
            return json(res, 409, { error: 'Cannot delete: this account has a confirmed deposit — refund the deposit first, then delete' });
          tx(() => {
            // Bids stay as anonymous history, detached: public history labels
            // bidders by first-bid order per account_id, so the rows move to
            // a per-account tombstone id (-accountId) — amounts, order and
            // labels are unchanged, nothing dangles to a real account, and
            // lot prices/leaders (guarded above) are untouched.
            db.prepare('UPDATE bids SET account_id=? WHERE account_id=?').run(-a.id, a.id);
            db.prepare('UPDATE lots SET leader_id=? WHERE leader_id=?').run(-a.id, a.id); // finished/paid lots only reach here
            db.prepare('DELETE FROM max_bids WHERE account_id=?').run(a.id);
            db.prepare('DELETE FROM watchlist WHERE account_id=?').run(a.id);
            db.prepare('DELETE FROM notifications WHERE account_id=?').run(a.id);
            db.prepare('DELETE FROM reset_codes WHERE account_id=?').run(a.id);
            db.prepare('DELETE FROM sessions WHERE account_id=?').run(a.id);
            db.prepare('DELETE FROM bid_requests WHERE account_id=?').run(a.id);
            // Ledger rows are KEPT (financial audit trail; the owner list
            // LEFT JOINs names, so history survives the account). This row is
            // the deletion's own audit entry, in the same ledger style.
            ledger(a.id, 'account_deleted', 0,
              `Account deleted by owner: ${a.name} <${a.email || 'no email'}> · ${a.phone}`);
            db.prepare('DELETE FROM accounts WHERE id=?').run(a.id); });
          console.log(`[owner] deleted account #${a.id} ${a.email || ''} (${a.name})`);
          ensureEmailUniqueIndex(); // installs itself once the last duplicate email is gone
          bump(null, 'account'); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/reset-code') { const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (!a) return json(res, 404, { error: 'Account not found' });
          const code = String(crypto.randomInt(100000, 1000000));
          db.prepare('INSERT INTO reset_codes(account_id,code,expires) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET code=excluded.code,expires=excluded.expires')
            .run(a.id, code, Date.now() + 3600e3);
          return json(res, 200, { ok: true, code, phone: a.phone }); }
        if (p === '/api/owner/lot' || p === '/api/owner/lot-edit') {
          const opening = +b.opening, increment = b.increment === undefined || b.increment === '' ? 50 : +b.increment;
          const reserve = +b.reserve || 0, buyNow = +b.buyNow || 0;
          if (!['car', 'plate'].includes(b.type) || !b.title || !isInt(opening) || opening <= 0 || opening > MAX_BID)
            return json(res, 400, { error: 'Type, title, whole opening price required' });
          if (!isInt(increment) || increment < 1 || increment > 100000)
            return json(res, 400, { error: 'Increment must be a whole number 1–100000' });
          if (!isInt(reserve) || reserve < 0 || (reserve && reserve < opening))
            return json(res, 400, { error: 'Reserve must be 0 or at least the opening price' });
          if (!isInt(buyNow) || buyNow < 0 || (buyNow && (buyNow <= opening || (reserve && buyNow <= reserve))))
            return json(res, 400, { error: 'Buy now must be 0 or above opening and reserve' });
          const ends = b.endsAt ? +b.endsAt : Date.now() + 3 * 864e5;
          if (!(ends > Date.now())) return json(res, 400, { error: 'End time must be in the future' });
          const extra = b.extra && typeof b.extra === 'object' ? b.extra : {};
          let cur = null;
          if (p === '/api/owner/lot-edit') { cur = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
            if (!cur) return json(res, 404, { error: 'Lot not found' }); }
          const images = cleanImages(b.images === undefined && b.image ? [b.image] : b.images, cur);
          if (!images) return json(res, 400, { error: 'Photos must be JPG/PNG files (max 8, each under ~1.2 MB after compression)' });
          if (p === '/api/owner/lot-edit') {
            const hasBids = db.prepare('SELECT COUNT(*) AS c FROM bids WHERE lot_id=?').get(cur.id).c > 0;
            if (hasBids && (opening !== cur.opening || increment !== cur.increment || reserve !== cur.reserve))
              return json(res, 409, { error: 'Opening/increment/reserve cannot change after bids — price would jump unfairly' });
            if (buyNow && cur.current_price >= buyNow)
              return json(res, 409, { error: 'Buy now must be above the current price' });
            db.prepare(`UPDATE lots SET type=?,title=?,details=?,image=?,images=?,extra=?,opening=?,increment=?,reserve=?,buy_now=?,ends_at=? WHERE id=?`)
              .run(b.type, b.title, b.details || '', images[0] || '', JSON.stringify(images), JSON.stringify(extra),
                opening, increment, reserve, buyNow, ends, +b.lotId);
          } else {
            db.prepare(`INSERT INTO lots(type,title,details,image,images,extra,opening,increment,reserve,buy_now,ends_at,created)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
              .run(b.type, b.title, b.details || '', images[0] || '', JSON.stringify(images), JSON.stringify(extra),
                opening, increment, reserve, buyNow, ends, Date.now());
          }
          bump(+b.lotId || null, 'lot');
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/close') { const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
          if (l) { closeLot(l); bump(l.id, 'closed'); } return json(res, 200, { ok: true }); }
        if (p === '/api/owner/delete') { db.prepare("UPDATE lots SET status='hidden' WHERE id=?").run(+b.lotId);
          bump(+b.lotId, 'lot'); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/winner-paid') { const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
          if (l && l.leader_id) { db.prepare('UPDATE lots SET winner_paid=1 WHERE id=?').run(l.id);
            ledger(l.leader_id, 'winner_paid', 0, `${l.title} — winner payment confirmed by owner`);
            notify(l.leader_id, `Payment confirmed for ${l.title}. Contact Majestic on WhatsApp for transfer.`);
            bump(l.id, 'lot'); }
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/settings') {
          if (b.deadline !== undefined) setSet('deadline', +b.deadline);
          if (b.iban) setSet('iban', String(b.iban).replace(/\s/g, ''));
          if (b.qr !== undefined && b.qr !== '') {
            if (!(isDataImg(b.qr) && b.qr.length <= MAX_IMG_CHARS) && !/^https?:\/\//.test(b.qr))
              return json(res, 400, { error: 'QR must be a JPG/PNG image file' });
            setSet('qr', b.qr); }
          bump(null, 'settings'); return json(res, 200, { ok: true }); } }
      return json(res, 404, { error: 'Not found' }); }
    const file = p === '/' ? 'index.html' : p.slice(1);
    let fp = path.join(__dirname, 'public', path.normalize(file));
    if (fs.existsSync(fp) && fs.statSync(fp).isDirectory()) fp = path.join(fp, 'index.html'); // Revision 7: /cars/<slug>/ style URLs
    if (!fp.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('Not found'); }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
      '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
      '.txt': 'text/plain; charset=utf-8' };
    const ext = path.extname(fp);
    // Revision 12: app-shell files (HTML pages, catalog.js, sw.js, manifest)
    // must revalidate on every load. The old 24h HTTP cache on catalog.js
    // stranded phones on stale galleries after deploys — the network-first
    // service worker still honours the HTTP cache. Long caching stays only
    // for immutable image assets (logo, icon).
    // Revision 13: stock photos (.jpg) join the immutable long-cache list —
    // a photo at a given /stock/ path never changes; new batches get new paths.
    const cc = ['.png', '.svg', '.ico', '.jpg', '.jpeg'].includes(ext) ? 'public, max-age=86400' : 'no-cache';
    // Rev34: an ETag on every static file, so the no-cache shell files
    // revalidate as a body-less 304 instead of a full re-download, and text
    // assets (HTML/JS/CSS/JSON/SVG/TXT) are gzip-compressed on the wire.
    const buf = fs.readFileSync(fp);
    const etag = '"' + buf.length + '-' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12) + '"';
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ETag: etag, 'Cache-Control': cc }); return res.end(); }
    const headers = { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': cc, ETag: etag };
    if (buf.length > 1024 && ['.html', '.js', '.css', '.json', '.txt', '.svg'].includes(ext) && wantGzip(req)) {
      const gz = zlib.gzipSync(buf);
      res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', 'Content-Length': gz.length, Vary: 'Accept-Encoding' });
      return res.end(gz); }
    res.writeHead(200, { ...headers, 'Content-Length': buf.length });
    return res.end(buf);
  } catch (e) { console.error(e); json(res, 500, { error: 'Server error' }); }
});
server.listen(PORT, () => console.log(`Majestic Auction on http://localhost:${PORT}`));
