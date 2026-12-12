'use strict';
/* Majestic Auction — self-contained, zero npm dependencies. Node >=22.5 (node:sqlite).
   Owner-only selling: every lot is Majestic Cars property; customers bid/buy only.
   Env: PORT, DATABASE_PATH, OWNER_PIN, BENEFITPAY_IBAN, BENEFITPAY_QR_URL,
        WHATSAPP, COMMISSION_PERCENT, PAYMENT_DEADLINE_HOURS. No secrets in code. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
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
CREATE TABLE IF NOT EXISTS reset_codes(account_id INTEGER PRIMARY KEY, code TEXT, expires INTEGER);`);
// Idempotent migrations so the live Render disk DB upgrades in place.
const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name);
const addCol = (t, c, def) => { if (!cols(t).includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`); };
addCol('accounts', 'verified', 'INTEGER DEFAULT 0');
addCol('lots', 'images', "TEXT DEFAULT '[]'");
addCol('lots', 'extra', "TEXT DEFAULT '{}'"); // car: year/mileage/condition/accidents/service · plate: plateType
addCol('lots', 'winner_paid', 'INTEGER DEFAULT 0');

const getSet = (k, d) => { const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k); return r ? r.v : d; };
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
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const body = req => new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 4e6) req.destroy(); });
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
  iban: getSet('iban', process.env.BENEFITPAY_IBAN || 'BH00XXXX00000000000000'),
  qr: getSet('qr', process.env.BENEFITPAY_QR_URL || ''),
  commission: +getSet('commission', process.env.COMMISSION_PERCENT || 0),
  deadlineHours: +getSet('deadline', process.env.PAYMENT_DEADLINE_HOURS || 48) });
const ledger = (accountId, kind, amount, note) =>
  db.prepare('INSERT INTO ledger(account_id,kind,amount,note,created) VALUES(?,?,?,?,?)').run(accountId, kind, amount, note, Date.now());
const notify = (accountId, text) => { if (accountId)
  db.prepare('INSERT INTO notifications(account_id,text,created) VALUES(?,?,?)').run(accountId, text, Date.now()); };
const parse = (s, d) => { try { return JSON.parse(s || ''); } catch { return d; } };

function lotView(l, uid) {
  // Public bid history is fully anonymous: stable per-lot labels (Bidder #1, #2…)
  // assigned in order of each bidder's first bid on this lot. Names, phones and
  // account ids never leave the server here; only the owner admin sees names.
  const anon = new Map(db.prepare(`SELECT account_id, MIN(id) AS first FROM bids WHERE lot_id=?
    GROUP BY account_id ORDER BY first`).all(l.id).map((r, i) => [r.account_id, i + 1]));
  const bids = db.prepare(`SELECT amount,created,account_id FROM bids
    WHERE lot_id=? ORDER BY id DESC LIMIT 30`).all(l.id)
    .map(b => ({ amount: b.amount, created: b.created, bidderNo: anon.get(b.account_id),
      mine: !!(uid && b.account_id === uid) }));
  const bidCount = db.prepare('SELECT COUNT(*) AS c FROM bids WHERE lot_id=?').get(l.id).c;
  const watchCount = db.prepare('SELECT COUNT(*) AS c FROM watchlist WHERE lot_id=?').get(l.id).c;
  const mine = uid ? db.prepare('SELECT max_amount FROM max_bids WHERE lot_id=? AND account_id=?').get(l.id, uid) : null;
  return { id: l.id, type: l.type, title: l.title, details: l.details, image: l.image,
    images: parse(l.images, []), extra: parse(l.extra, {}), opening: l.opening, increment: l.increment,
    buyNow: l.buy_now, currentPrice: l.current_price, status: l.status, endsAt: l.ends_at,
    created: l.created, watchCount,
    reserveMet: !l.reserve || l.current_price >= l.reserve, // reserve amount itself stays hidden
    leading: !!(uid && l.leader_id === uid), myMax: mine ? mine.max_amount : null,
    bidCount, bids };
}
function closeLot(l) {
  if (l.status !== 'live') return;
  const won = !!(l.leader_id && (!l.reserve || l.current_price >= l.reserve));
  db.prepare('UPDATE lots SET status=? WHERE id=?').run(won ? 'won' : 'unsold', l.id);
  if (won) {
    const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(l.leader_id);
    const s = publicSettings(), commission = Math.round(l.current_price * s.commission / 100);
    const deposit = acc ? acc.deposit : 0, due = l.current_price + commission - deposit;
    ledger(l.leader_id, 'winner_due', due,
      `${l.title}: price ${l.current_price} + commission ${commission} − deposit ${deposit} = ${due} BD due within ${s.deadlineHours}h`);
    notify(l.leader_id, `🏆 You won ${l.title}. Amount due ${due} BD (deposit deducted), pay within ${s.deadlineHours}h via BenefitPay.`);
  }
}
function refresh() { db.prepare("SELECT * FROM lots WHERE status='live' AND ends_at<?").all(Date.now()).forEach(closeLot); }
function requireBidder(s, res) {
  if (!s || !s.account_id) { json(res, 401, { error: 'Create an account first' }); return null; }
  const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(s.account_id);
  if (!acc || acc.deposit_status !== 'confirmed') {
    json(res, 403, { error: 'Deposit not confirmed yet — pay via BenefitPay, Majestic confirms, then you can bid' }); return null; }
  return acc;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (p === '/api/state') { refresh(); const s = session(req);
      const user = s && s.account_id
        ? db.prepare('SELECT id,name,phone,email,cpr,deposit,deposit_status,verified FROM accounts WHERE id=?').get(s.account_id) : null;
      const lots = db.prepare("SELECT * FROM lots WHERE status!='hidden' ORDER BY (status='live') DESC, ends_at").all()
        .map(l => lotView(l, user && user.id));
      const out = { lots, user, owner: !!(s && s.owner), settings: publicSettings(), ledger: [], watchlist: [], myBids: [], wins: [], notifications: [] };
      if (user) {
        out.ledger = db.prepare('SELECT * FROM ledger WHERE account_id=? ORDER BY id DESC LIMIT 50').all(user.id);
        out.watchlist = db.prepare('SELECT lot_id FROM watchlist WHERE account_id=?').all(user.id).map(r => r.lot_id);
        out.myBids = db.prepare(`SELECT m.lot_id,m.max_amount,l.title,l.current_price,l.leader_id,l.status,l.ends_at
          FROM max_bids m JOIN lots l ON l.id=m.lot_id WHERE m.account_id=? ORDER BY l.ends_at`).all(user.id)
          .map(r => ({ lotId: r.lot_id, myMax: r.max_amount, title: r.title, currentPrice: r.current_price,
            leading: r.leader_id === user.id, status: r.status, endsAt: r.ends_at }));
        out.wins = db.prepare("SELECT * FROM lots WHERE leader_id=? AND status='won' ORDER BY ends_at DESC").all(user.id)
          .map(l => { const s2 = publicSettings(), commission = Math.round(l.current_price * s2.commission / 100);
            return { lotId: l.id, title: l.title, price: l.current_price, commission, deposit: user.deposit,
              due: l.current_price + commission - user.deposit, deadlineHours: s2.deadlineHours, paid: !!l.winner_paid }; });
        out.notifications = db.prepare('SELECT * FROM notifications WHERE account_id=? ORDER BY id DESC LIMIT 30').all(user.id);
      }
      return json(res, 200, out); }
    if (req.method === 'POST') { const b = await body(req); const s = session(req);
      if (p === '/api/signup') {
        if (!b.name || !b.phone || !b.password) return json(res, 400, { error: 'Name, phone and password required' });
        if (String(b.password).length < 6) return json(res, 400, { error: 'Password must be at least 6 characters' });
        if (![100, 200, 500].includes(+b.deposit)) return json(res, 400, { error: 'Choose fixed deposit 100, 200 or 500 BD' });
        try { const r = db.prepare('INSERT INTO accounts(name,phone,email,pass,cpr,deposit,created) VALUES(?,?,?,?,?,?,?)')
            .run(String(b.name).slice(0, 80), String(b.phone).slice(0, 20), String(b.email || '').slice(0, 120),
              hash(b.password), String(b.cpr || '').slice(0, 30), +b.deposit, Date.now());
          ledger(r.lastInsertRowid, 'deposit_pending', +b.deposit, 'Deposit pending BenefitPay + owner confirmation');
          notify(r.lastInsertRowid, 'Welcome to Majestic Auction. Pay your deposit via BenefitPay; bidding unlocks after Majestic confirms.');
          newSession(res, r.lastInsertRowid, false); return json(res, 200, { ok: true }); }
        catch { return json(res, 400, { error: 'Phone already registered — log in' }); } }
      if (p === '/api/login') { const a = db.prepare('SELECT * FROM accounts WHERE phone=?').get(b.phone || '');
        if (!a || !verify(b.password || '', a.pass)) return json(res, 401, { error: 'Wrong phone or password' });
        newSession(res, a.id, false); return json(res, 200, { ok: true }); }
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
        const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
        if (!l || l.status !== 'live') return json(res, 400, { error: 'Auction closed' });
        const max = Math.floor(+b.maxAmount), min = l.current_price ? l.current_price + l.increment : l.opening;
        const mine = db.prepare('SELECT max_amount FROM max_bids WHERE lot_id=? AND account_id=?').get(l.id, acc.id);
        if (!max || (max < min && !(mine && max > mine.max_amount))) return json(res, 400, { error: `Minimum bid ${min} BD` });
        const prevLeader = l.leader_id;
        db.prepare(`INSERT INTO max_bids(lot_id,account_id,max_amount,updated) VALUES(?,?,?,?)
          ON CONFLICT(lot_id,account_id) DO UPDATE SET max_amount=MAX(max_amount,excluded.max_amount),updated=excluded.updated`)
          .run(l.id, acc.id, max, Date.now());
        const tops = db.prepare('SELECT * FROM max_bids WHERE lot_id=? ORDER BY max_amount DESC, updated ASC').all(l.id);
        let price = tops[1] ? Math.min(tops[0].max_amount, tops[1].max_amount + l.increment) : l.opening;
        if (l.reserve && tops[0].max_amount >= l.reserve) price = Math.max(price, l.reserve); // lone bidder at/above reserve wins at reserve
        price = Math.min(price, tops[0].max_amount);
        let ends = l.ends_at; if (ends - Date.now() < 5 * 60e3) ends = Date.now() + 5 * 60e3; // anti-sniping
        db.prepare('UPDATE lots SET current_price=?,leader_id=?,ends_at=? WHERE id=?').run(price, tops[0].account_id, ends, l.id);
        db.prepare('INSERT INTO bids(lot_id,account_id,amount,created) VALUES(?,?,?,?)').run(l.id, acc.id, price, Date.now());
        if (prevLeader && prevLeader !== tops[0].account_id)
          notify(prevLeader, `You were outbid on ${l.title}. Current price ${price} BD.`);
        return json(res, 200, { ok: true, leading: tops[0].account_id === acc.id, currentPrice: price, endsAt: ends }); }
      if (p === '/api/buynow') { const acc = requireBidder(s, res); if (!acc) return;
        const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
        if (!l || l.status !== 'live' || !l.buy_now) return json(res, 400, { error: 'Buy now not available' });
        db.prepare('UPDATE lots SET current_price=?,leader_id=?,ends_at=? WHERE id=?').run(l.buy_now, acc.id, Date.now(), l.id);
        db.prepare('INSERT INTO bids(lot_id,account_id,amount,created) VALUES(?,?,?,?)').run(l.id, acc.id, l.buy_now, Date.now());
        closeLot(db.prepare('SELECT * FROM lots WHERE id=?').get(l.id)); return json(res, 200, { ok: true }); }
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
            notify(a.id, '✅ Deposit confirmed — you can bid now.'); }
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/refund') { const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (!a) return json(res, 404, { error: 'Account not found' });
          db.prepare("UPDATE accounts SET deposit_status='refunded' WHERE id=?").run(a.id);
          ledger(a.id, 'deposit_refunded', -a.deposit, 'Deposit refunded by owner');
          notify(a.id, 'Your deposit was refunded by Majestic Cars.'); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/verify') { db.prepare('UPDATE accounts SET verified=? WHERE id=?').run(b.verified ? 1 : 0, +b.accountId);
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/reset-code') { const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (!a) return json(res, 404, { error: 'Account not found' });
          const code = String(crypto.randomInt(100000, 1000000));
          db.prepare('INSERT INTO reset_codes(account_id,code,expires) VALUES(?,?,?) ON CONFLICT(account_id) DO UPDATE SET code=excluded.code,expires=excluded.expires')
            .run(a.id, code, Date.now() + 3600e3);
          return json(res, 200, { ok: true, code, phone: a.phone }); }
        if (p === '/api/owner/lot' || p === '/api/owner/lot-edit') {
          if (!['car', 'plate'].includes(b.type) || !b.title || !(+b.opening > 0))
            return json(res, 400, { error: 'Type, title, opening price required' });
          const ends = b.endsAt ? +b.endsAt : Date.now() + 3 * 864e5;
          if (p === '/api/owner/lot' && ends < Date.now()) return json(res, 400, { error: 'End time must be in the future' });
          const images = Array.isArray(b.images) ? b.images.filter(x => typeof x === 'string').slice(0, 8) : [];
          const extra = b.extra && typeof b.extra === 'object' ? b.extra : {};
          if (p === '/api/owner/lot-edit') {
            db.prepare(`UPDATE lots SET type=?,title=?,details=?,image=?,images=?,extra=?,opening=?,increment=?,reserve=?,buy_now=?,ends_at=? WHERE id=?`)
              .run(b.type, b.title, b.details || '', images[0] || b.image || '', JSON.stringify(images), JSON.stringify(extra),
                +b.opening, +b.increment || 50, +b.reserve || 0, +b.buyNow || 0, ends, +b.lotId);
          } else {
            db.prepare(`INSERT INTO lots(type,title,details,image,images,extra,opening,increment,reserve,buy_now,ends_at,created)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
              .run(b.type, b.title, b.details || '', images[0] || b.image || '', JSON.stringify(images), JSON.stringify(extra),
                +b.opening, +b.increment || 50, +b.reserve || 0, +b.buyNow || 0, ends, Date.now());
          }
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/close') { const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
          if (l) closeLot(l); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/delete') { db.prepare("UPDATE lots SET status='hidden' WHERE id=?").run(+b.lotId);
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/winner-paid') { const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
          if (l && l.leader_id) { db.prepare('UPDATE lots SET winner_paid=1 WHERE id=?').run(l.id);
            ledger(l.leader_id, 'winner_paid', 0, `${l.title} — winner payment confirmed by owner`);
            notify(l.leader_id, `✅ Payment confirmed for ${l.title}. Contact Majestic on WhatsApp for transfer.`); }
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/settings') {
          if (b.commission !== undefined) setSet('commission', +b.commission);
          if (b.deadline !== undefined) setSet('deadline', +b.deadline);
          if (b.iban) setSet('iban', String(b.iban).replace(/\s/g, ''));
          if (b.qr !== undefined) setSet('qr', b.qr);
          return json(res, 200, { ok: true }); } }
      return json(res, 404, { error: 'Not found' }); }
    const file = p === '/' ? 'index.html' : p.slice(1);
    const fp = path.join(__dirname, 'public', path.normalize(file));
    if (!fp.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('Not found'); }
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
      '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
    res.writeHead(200, { 'Content-Type': types[path.extname(fp)] || 'application/octet-stream',
      'Cache-Control': file === 'index.html' ? 'no-cache' : 'public, max-age=86400' });
    res.end(fs.readFileSync(fp));
  } catch (e) { console.error(e); json(res, 500, { error: 'Server error' }); }
});
server.listen(PORT, () => console.log(`Majestic Auction on http://localhost:${PORT}`));
