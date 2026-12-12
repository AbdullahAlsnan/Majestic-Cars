'use strict';
/* Majestic Auction — self-contained, zero npm dependencies.
   Node >=22.5 (uses built-in node:sqlite). Owner-only selling; customers bid/buy only. */
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

// tiny .env loader
try { for (const l of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; } } catch {}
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
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT);`);
const getSet = (k, d) => { const r = db.prepare('SELECT v FROM settings WHERE k=?').get(k); return r ? r.v : d; };
const setSet = (k, v) => db.prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));
if (!getSet('seeded')) {
  const now = Date.now();
  const ins = db.prepare("INSERT INTO lots(type,title,details,opening,increment,ends_at,created) VALUES('plate',?,?,500,50,?,?)");
  ['606066','600033','600004','666262'].forEach((p, i) => ins.run('Bahrain Plate ' + p, 'Majestic Cars property · لوحة بحرينية', now + (i + 2) * 864e5, now));
  setSet('seeded', '1');
}
const hash = p => { const s = crypto.randomBytes(16).toString('hex'); return s + ':' + crypto.scryptSync(p, s, 32).toString('hex'); };
const verify = (p, h) => { try { const [s, x] = h.split(':'); return crypto.timingSafeEqual(Buffer.from(x, 'hex'), crypto.scryptSync(p, s, 32)); } catch { return false; } };
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
const body = req => new Promise(r => { let d = ''; req.on('data', c => { d += c; if (d.length > 2e6) req.destroy(); }); req.on('end', () => { try { r(JSON.parse(d || '{}')); } catch { r({}); } }); });
const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(s => s.trim().split('=').map(decodeURIComponent)).filter(a => a[0]));
function session(req) { const t = cookies(req).ma_session; if (!t) return null; return db.prepare('SELECT * FROM sessions WHERE token=?').get(t) || null; }
function newSession(res, accountId, owner) { const t = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO sessions(token,account_id,owner,created) VALUES(?,?,?,?)').run(t, accountId || null, owner ? 1 : 0, Date.now());
  res.setHeader('Set-Cookie', `ma_session=${t}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`); }
const publicSettings = () => ({ whatsapp: process.env.WHATSAPP || '36709990',
  iban: getSet('iban', process.env.BENEFITPAY_IBAN || 'BH00XXXX00000000000000'),
  qr: getSet('qr', process.env.BENEFITPAY_QR_URL || ''),
  commission: +getSet('commission', process.env.COMMISSION_PERCENT || 0),
  deadlineHours: +getSet('deadline', process.env.PAYMENT_DEADLINE_HOURS || 48) });
function lotView(l, uid) { const bids = db.prepare(`SELECT b.amount,b.created,a.name FROM bids b JOIN accounts a ON a.id=b.account_id
    WHERE b.lot_id=? ORDER BY b.id DESC LIMIT 20`).all(l.id)
    .map(b => ({ amount: b.amount, created: b.created, bidder: b.name.split(' ')[0] + ' ***' }));
  return { id: l.id, type: l.type, title: l.title, details: l.details, image: l.image, opening: l.opening,
    increment: l.increment, buyNow: l.buy_now, currentPrice: l.current_price, status: l.status, endsAt: l.ends_at,
    reserveMet: !l.reserve || l.current_price >= l.reserve, leading: uid && l.leader_id === uid, bids }; }
function closeLot(l) { if (l.status !== 'live') return;
  const won = l.leader_id && (!l.reserve || l.current_price >= l.reserve);
  db.prepare("UPDATE lots SET status=? WHERE id=?").run(won ? 'won' : 'unsold', l.id);
  if (won) { const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(l.leader_id);
    const due = l.current_price + Math.round(l.current_price * publicSettings().commission / 100) - (acc ? acc.deposit : 0);
    db.prepare('INSERT INTO ledger(account_id,kind,amount,note,created) VALUES(?,?,?,?,?)')
      .run(l.leader_id, 'winner_due', due, `${l.title} — amount due after deposit, pay within ${publicSettings().deadlineHours}h`, Date.now()); } }
function refresh() { const now = Date.now();
  db.prepare("SELECT * FROM lots WHERE status='live' AND ends_at<?").all(now).forEach(closeLot); }

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'), p = url.pathname;
  try {
    if (p === '/api/state') { refresh(); const s = session(req);
      const user = s && s.account_id ? db.prepare('SELECT id,name,phone,email,deposit,deposit_status FROM accounts WHERE id=?').get(s.account_id) : null;
      const lots = db.prepare("SELECT * FROM lots WHERE status!='hidden' ORDER BY ends_at").all().map(l => lotView(l, user && user.id));
      const ledger = user ? db.prepare('SELECT * FROM ledger WHERE account_id=? ORDER BY id DESC').all(user.id) : [];
      return json(res, 200, { lots, user, owner: !!(s && s.owner), settings: publicSettings(), ledger }); }
    if (req.method === 'POST') { const b = await body(req); const s = session(req);
      if (p === '/api/signup') { if (!b.name || !b.phone || !b.password) return json(res, 400, { error: 'Name, phone and password required' });
        if (![100,200,500].includes(+b.deposit)) return json(res, 400, { error: 'Choose fixed deposit 100, 200 or 500 BD' });
        try { const r = db.prepare('INSERT INTO accounts(name,phone,email,pass,cpr,deposit,created) VALUES(?,?,?,?,?,?,?)')
          .run(b.name, b.phone, b.email || '', hash(b.password), b.cpr || '', +b.deposit, Date.now());
          db.prepare('INSERT INTO ledger(account_id,kind,amount,note,created) VALUES(?,?,?,?,?)').run(r.lastInsertRowid, 'deposit_pending', +b.deposit, 'Deposit pending BenefitPay + owner confirmation', Date.now());
          newSession(res, r.lastInsertRowid, false); return json(res, 200, { ok: true }); }
        catch { return json(res, 400, { error: 'Phone already registered — log in' }); } }
      if (p === '/api/login') { const a = db.prepare('SELECT * FROM accounts WHERE phone=?').get(b.phone || '');
        if (!a || !verify(b.password || '', a.pass)) return json(res, 401, { error: 'Wrong phone or password' });
        newSession(res, a.id, false); return json(res, 200, { ok: true }); }
      if (p === '/api/logout') { const t = cookies(req).ma_session; if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
        res.setHeader('Set-Cookie', 'ma_session=; Path=/; Max-Age=0'); return json(res, 200, { ok: true }); }
      if (p === '/api/bid') { refresh(); if (!s || !s.account_id) return json(res, 401, { error: 'Create an account first' });
        const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(s.account_id);
        if (acc.deposit_status !== 'confirmed') return json(res, 403, { error: 'Deposit not confirmed yet — pay via BenefitPay, Majestic confirms, then you can bid' });
        const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
        if (!l || l.status !== 'live') return json(res, 400, { error: 'Auction closed' });
        const max = Math.floor(+b.maxAmount), min = l.current_price ? l.current_price + l.increment : l.opening;
        if (!max || max < min) return json(res, 400, { error: `Minimum bid ${min} BD` });
        db.prepare(`INSERT INTO max_bids(lot_id,account_id,max_amount,updated) VALUES(?,?,?,?)
          ON CONFLICT(lot_id,account_id) DO UPDATE SET max_amount=MAX(max_amount,excluded.max_amount),updated=excluded.updated`)
          .run(l.id, acc.id, max, Date.now());
        const tops = db.prepare('SELECT * FROM max_bids WHERE lot_id=? ORDER BY max_amount DESC, updated ASC').all(l.id);
        let price = tops[1] ? Math.min(tops[0].max_amount, tops[1].max_amount + l.increment) : l.opening;
        if (l.reserve && tops[0].max_amount >= l.reserve) price = Math.max(price, l.reserve);
        price = Math.min(price, tops[0].max_amount);
        let ends = l.ends_at; if (ends - Date.now() < 5 * 60e3) ends = Date.now() + 5 * 60e3; // anti-sniping
        db.prepare('UPDATE lots SET current_price=?,leader_id=?,ends_at=? WHERE id=?').run(price, tops[0].account_id, ends, l.id);
        db.prepare('INSERT INTO bids(lot_id,account_id,amount,created) VALUES(?,?,?,?)').run(l.id, acc.id, price, Date.now());
        return json(res, 200, { ok: true, leading: tops[0].account_id === acc.id, currentPrice: price }); }
      if (p === '/api/buynow') { if (!s || !s.account_id) return json(res, 401, { error: 'Create an account first' });
        const acc = db.prepare('SELECT * FROM accounts WHERE id=?').get(s.account_id);
        if (acc.deposit_status !== 'confirmed') return json(res, 403, { error: 'Deposit not confirmed yet' });
        const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId);
        if (!l || l.status !== 'live' || !l.buy_now) return json(res, 400, { error: 'Buy now not available' });
        db.prepare('UPDATE lots SET current_price=?,leader_id=?,ends_at=? WHERE id=?').run(l.buy_now, acc.id, Date.now(), l.id);
        closeLot(db.prepare('SELECT * FROM lots WHERE id=?').get(l.id)); return json(res, 200, { ok: true }); }
      // ---- Owner only: customers can NEVER add/sell lots ----
      if (p === '/api/owner/login') { if (String(b.pin) !== OWNER_PIN) return json(res, 401, { error: 'Wrong PIN' });
        newSession(res, null, true); return json(res, 200, { ok: true }); }
      if (p.startsWith('/api/owner/')) { if (!s || !s.owner) return json(res, 403, { error: 'Owner only' });
        if (p === '/api/owner/accounts') return json(res, 200, { accounts: db.prepare('SELECT id,name,phone,email,deposit,deposit_status FROM accounts ORDER BY id DESC').all(),
          ledger: db.prepare('SELECT * FROM ledger ORDER BY id DESC LIMIT 100').all() });
        if (p === '/api/owner/deposit') { db.prepare("UPDATE accounts SET deposit_status='confirmed' WHERE id=?").run(+b.accountId);
          const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(+b.accountId);
          if (a) db.prepare('INSERT INTO ledger(account_id,kind,amount,note,created) VALUES(?,?,?,?,?)').run(a.id, 'deposit_confirmed', a.deposit, 'BenefitPay deposit confirmed by owner', Date.now());
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/lot') { if (!['car','plate'].includes(b.type) || !b.title || !(+b.opening > 0)) return json(res, 400, { error: 'Type, title, opening price required' });
          const ends = b.endsAt ? +b.endsAt : Date.now() + 3 * 864e5;
          if (ends < Date.now()) return json(res, 400, { error: 'End time must be in the future' });
          db.prepare(`INSERT INTO lots(type,title,details,image,opening,increment,reserve,buy_now,ends_at,created) VALUES(?,?,?,?,?,?,?,?,?,?)`)
            .run(b.type, b.title, b.details || '', b.image || '', +b.opening, +b.increment || 50, +b.reserve || 0, +b.buyNow || 0, ends, Date.now());
          return json(res, 200, { ok: true }); }
        if (p === '/api/owner/close') { const l = db.prepare('SELECT * FROM lots WHERE id=?').get(+b.lotId); if (l) closeLot(l); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/delete') { db.prepare("UPDATE lots SET status='hidden' WHERE id=?").run(+b.lotId); return json(res, 200, { ok: true }); }
        if (p === '/api/owner/settings') { if (b.commission !== undefined) setSet('commission', +b.commission);
          if (b.deadline !== undefined) setSet('deadline', +b.deadline);
          if (b.iban) setSet('iban', b.iban); if (b.qr !== undefined) setSet('qr', b.qr);
          return json(res, 200, { ok: true }); } }
      return json(res, 404, { error: 'Not found' }); }
    // static
    const file = p === '/' ? 'index.html' : p.slice(1);
    const fp = path.join(__dirname, 'public', path.normalize(file));
    if (!fp.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(fp)) { res.writeHead(404); return res.end('Not found'); }
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[path.extname(fp)] || 'application/octet-stream' }); res.end(fs.readFileSync(fp));
  } catch (e) { console.error(e); json(res, 500, { error: 'Server error' }); }
});
server.listen(PORT, () => console.log(`Majestic Auction on http://localhost:${PORT}`));
