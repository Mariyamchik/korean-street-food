'use strict';
// Korean Street Food - backend (Node.js built-ins only, no npm install needed)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = __dirname, PUB = path.join(ROOT, 'public'), DBF = path.join(ROOT, 'data', 'db.json');
const PORT = process.env.PORT || 3000;
const MIME = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript;charset=utf-8', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const STATUSES = ['new', 'cooking', 'ready', 'served', 'cancelled'], ROLES = ['client', 'manager', 'admin', 'cashier', 'waiter'], LANGS = ['en', 'ru', 'kk'];
const store = require('./cloud-store');
const profiles = require('./data/dish-details.json');
const menuTools = require('./menu-tools');
const menuAssistant = require('./menu-assistant');
const {qr}=require('./qr');
let db, dirty = false;
const tableBusy=(branch,table)=>!!db.table_sessions?.[branch+':'+table];
function occupyTable(branch,table,id) {db.table_sessions ||= {};db.table_sessions[branch+':'+table]={order_ids:[id],opened_at:new Date().toISOString()};}
function event(o,type) {o.events ||= [];o.events.push({type,at:new Date().toISOString()});}

// ---------- helpers ----------
const E = (code, msg) => Object.assign(new Error(msg), { code });
const hash = (p, s = crypto.randomBytes(8).toString('hex')) => s + ':' + crypto.scryptSync(p, s, 32).toString('hex');
const same = (p, h) => hash(p, h.split(':')[0]) === h;
const save = () => { if (store.enabled) dirty = true; else fs.writeFileSync(DBF, JSON.stringify(db, null, 1)); };
const nid = t => { db.seq[t] = (db.seq[t] || Math.max(0, ...db[t].map(x => x.id))) + 1; return db.seq[t]; };
const pub = u => ({ id: u.id, name: u.name, email: u.email, role: u.role, language: u.language, active: u.active !== false });
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json;charset=utf-8' }); res.end(JSON.stringify(obj)); };
const has = (s, q) => String(s || '').toLowerCase().includes(q);

function addUser(name, email, pw, role, language = 'en') {
  const u = { id: nid('users'), name, email: email.toLowerCase(), password_hash: hash(pw), role, language, created_at: new Date().toISOString() };
  db.users.push(u); return u;
}
function addOrder(user_id, items, payment_method, status = 'new', created_at = new Date().toISOString()) {
  const lines = (items || []).map(i => ({ dish: db.dishes.find(d => d.id == i.dish_id), qty: Math.max(1, Math.min(50, parseInt(i.qty) || 1)) })).filter(l => l.dish);
  if (!lines.length) throw E(400, 'Cart is empty');
  const o = { id: nid('orders'), user_id, total: lines.reduce((s, l) => s + l.dish.price * l.qty, 0), status, payment_method, created_at,
    payment_status: 'pending', channel: 'online', table_number: null };
  db.orders.push(o);
  lines.forEach(l => db.order_items.push({ id: nid('order_items'), order_id: o.id, dish_id: l.dish.id, qty: l.qty, price: l.dish.price }));
  return o;
}
function init() {
  fs.mkdirSync(path.join(PUB, 'img', 'uploads'), { recursive: true });
  if (fs.existsSync(DBF)) { db = JSON.parse(fs.readFileSync(DBF, 'utf8')); return; }
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'seed.json'), 'utf8'));
  db = { secret: crypto.randomBytes(24).toString('hex'), seq: { orders: 1000 }, ...seed, users: [], orders: [], order_items: [], reviews: [] };
  addUser('Askar Admin', 'admin@ksf.kz', 'admin123', 'admin');
  addUser('Nurlan Manager', 'manager@ksf.kz', 'manager123', 'manager', 'ru');
  const c1 = addUser('Aigerim', 'client@ksf.kz', 'client123', 'client'), c2 = addUser('Dana', 'dana@ksf.kz', 'dana123', 'client', 'kk');
  const rnd = n => Math.floor(Math.random() * n);
  for (let i = 0; i < 30; i++) {   // demo orders for the last 7 days so the dashboard is not empty
    const items = Array.from({ length: 1 + rnd(3) }, () => ({ dish_id: db.dishes[rnd(db.dishes.length)].id, qty: 1 + rnd(2) }));
    const age = Math.random() * 7 * 864e5;
    const order = addOrder((i % 2 ? c1 : c2).id, items, ['kaspi', 'card', 'cash'][i % 3], age < 864e5 ? ['new', 'cooking', 'ready'][i % 3] : 'ready', new Date(Date.now() - age).toISOString());
    order.payment_status = order.status === 'ready' ? 'paid' : 'pending';
  }
  [[4, c1, 5, 'Very tasty and fresh!'], [20, c2, 4, 'Өте дәмді'], [60, c1, 5, 'Любимое блюдо, рекомендую']].forEach(([i, u, r, c]) =>
    db.reviews.push({ id: nid('reviews'), user_id: u.id, dish_id: db.dishes[i].id, rating: r, comment: c, created_at: new Date().toISOString() }));
  save();
}

// ---------- auth (signed cookie) ----------
const sign = id => crypto.createHmac('sha256', db.secret).update(String(id)).digest('hex').slice(0, 32);
const cookies = r => Object.fromEntries((r.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(a => a[0]));
const who = r => { const [id, sig] = (cookies(r).sid || '').split('.'); const u = db.users.find(u => u.id == id && u.active !== false); return u && sig === sign(u.id) ? u : null; };
const setSid = (res, u) => res.setHeader('Set-Cookie', `sid=${u ? u.id + '.' + sign(u.id) : ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${u ? 604800 : 0}`);
const need = (u, ...roles) => { if (!u) throw E(401, 'Please log in'); if (roles.length && !roles.includes(u.role)) throw E(403, 'Access denied for your role'); };
const body = r => new Promise((ok, no) => {
  let b = '', n = 0;
  r.on('data', c => { n += c.length; if (n > 8e6) { no(E(413, 'File too large')); r.destroy(); } else b += c; });
  r.on('end', () => { try { ok(b ? JSON.parse(b) : {}); } catch { no(E(400, 'Bad JSON')); } });
});

// ---------- serializers ----------
const withRating = d => {
  const rs = db.reviews.filter(r => r.dish_id == d.id), profile = profiles[d.id];
  const details = d.details || (profile && profile.name.en === d.name.en ? profile.details : null);
  return { ...d, details, rating: rs.length ? +(rs.reduce((s, r) => s + r.rating, 0) / rs.length).toFixed(1) : 0, count: rs.length };
};
const GONE = { en: 'Deleted dish', ru: 'Удалённое блюдо', kk: 'Жойылған тағам' };
const ser = o => ({
  id: o.id, user_id: o.user_id, user: (db.users.find(x => x.id == o.user_id) || { name: 'Deleted user' }).name, total: o.total, status: o.status,
  payment_method: o.payment_method, payment_status: o.payment_status || 'pending', paid: o.payment_status === 'paid',
  channel: o.channel || 'online', branch_id:o.branch_id||null, table_number: o.table_number || null, created_at: o.created_at,
  events:o.events || [], paid_at:o.paid_at||null,
  items: db.order_items.filter(i => i.order_id == o.id).map(i => ({ dish_id: i.dish_id, qty: i.qty, price: i.price, name: (db.dishes.find(d => d.id == i.dish_id) || { name: GONE }).name }))
});
function checkPayment(p = {}) {
  if (!['cash', 'kaspi', 'card'].includes(p.method)) throw E(400, 'Choose a payment method');
}
function dishFrom(b) {
  const name = b.name || {}, en = String(name.en || '').trim();
  if (!en) throw E(400, 'English name is required');
  if (!(+b.price > 0)) throw E(400, 'Price must be positive');
  if (!db.categories.some(c => c.id == b.category_id)) throw E(400, 'Choose a category');
  const dish = { category_id: +b.category_id, price: Math.round(+b.price), note: String(b.note || '').slice(0, 80), image: b.image || null, name: { en, ru: String(name.ru || en).trim(), kk: String(name.kk || en).trim() } };
  if (b.details) {
    const localized = value => Object.fromEntries(LANGS.map(l => [l, String(value?.[l] || value?.en || '').trim().slice(0, 500)]));
    dish.details = { ingredients: localized(b.details.ingredients), description: localized(b.details.description),
      heat: b.details.heat == null ? null : Math.max(0, Math.min(2, Number(b.details.heat) || 0)) };
  }
  return dish;
}

// ---------- API ----------
async function api(req, res, p, qs) {
  const m = req.method, u = who(req); let x;
  const b = (m === 'POST' || m === 'PUT' || m === 'PATCH') ? await body(req) : {};
  const r = (method, re) => m === method && (x = p.match(re));
  const out = (o, c = 200) => send(res, c, o);

  if (r('POST', /^\/register$/)) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw E(400, 'Invalid email');
    if (String(b.password || '').length < 6) throw E(400, 'Password must be at least 6 characters');
    if (!String(b.name || '').trim()) throw E(400, 'Name is required');
    if (db.users.some(x => x.email === email)) throw E(409, 'Email already registered');
    const nu = addUser(String(b.name).trim().slice(0, 40), email, b.password, 'client', LANGS.includes(b.language) ? b.language : 'en');
    save(); setSid(res, nu); return out(pub(nu), 201);
  }
  if (r('POST', /^\/login$/)) {
    const nu = db.users.find(x => x.email === String(b.email || '').trim().toLowerCase());
    if (!nu || nu.active === false || !same(String(b.password || ''), nu.password_hash)) throw E(401, 'Wrong email or password');
    setSid(res, nu); return out(pub(nu));
  }
  if (r('POST', /^\/logout$/)) { setSid(res, null); return out({ ok: true }); }
  if (r('GET', /^\/me$/)) return out({ user: u ? pub(u) : null });
  if (r('PUT', /^\/me$/)) {
    need(u);
    if (b.name !== undefined) { if (!String(b.name).trim()) throw E(400, 'Name is required'); u.name = String(b.name).trim().slice(0, 40); }
    if (LANGS.includes(b.language)) u.language = b.language;
    if (b.new_password) {
      if (!same(String(b.current_password || ''), u.password_hash)) throw E(400, 'Current password is wrong');
      if (b.new_password.length < 6) throw E(400, 'New password must be at least 6 characters');
      u.password_hash = hash(b.new_password);
    }
    save(); return out(pub(u));
  }
  if (r('GET', /^\/menu$/)) return out({ categories: db.categories, dishes: db.dishes.map(withRating) });
  if (r('GET', /^\/branches$/)) return out(db.branches);
  if (r('GET', /^\/dishes\/(\d+)\/reviews$/)) return out(db.reviews.filter(v => v.dish_id == x[1]).reverse().map(v => ({ ...v, user: (db.users.find(w => w.id == v.user_id) || { name: '?' }).name })));
  if (r('POST', /^\/reviews$/)) {
    need(u, 'client');
    if (!db.dishes.some(d => d.id == b.dish_id)) throw E(404, 'Dish not found');
    const rating = parseInt(b.rating); if (!(rating >= 1 && rating <= 5)) throw E(400, 'Rating must be 1-5');
    db.reviews.push({ id: nid('reviews'), user_id: u.id, dish_id: +b.dish_id, rating, comment: String(b.comment || '').slice(0, 300), created_at: new Date().toISOString() });
    save(); return out({ ok: true }, 201);
  }

  // orders & payment
  if (r('POST', /^\/orders$/)) {
    need(u, 'client'); checkPayment(b.payment);
    const branch=Number(b.branch_id || 1), mode=b.fulfillment || 'takeaway';
    if(!db.branches.some(x=>x.id===branch) || !['takeaway','dinein'].includes(mode)) throw E(400,'Choose a branch and order type');
    const table=Number(b.table_number);
    if(mode==='dinein' && (!Number.isInteger(table)||table<1||table>10||tableBusy(branch,table))) throw E(400,'Table is unavailable');
    const o = addOrder(u.id, b.items, b.payment.method);
    o.channel=mode; o.branch_id=branch; o.table_number=mode==='dinein'?table:null;
    if(mode==='dinein') occupyTable(branch,table,o.id);
    event(o,'created'); save(); return out(ser(o), 201);
  }
  if(r('GET', /^\/tables$/)) return out(db.branches.map(b=>({branch_id:b.id,tables:Array.from({length:10},(_,i)=>({number:i+1,busy:tableBusy(b.id,i+1)}))})));
  if(r('GET', /^\/orders\/(\d+)\/qr$/)) {
    need(u);const o=db.orders.find(o=>o.id==x[1] && (u.role!=='client'||o.user_id===u.id));
    if(!o)throw E(404,'Order not found');
    res.writeHead(200,{'Content-Type':'image/svg+xml'});return res.end(qr('KSF:'+o.id));
  }
  if(r('POST', /^\/tables\/(\d+)\/(\d+)\/release$/)) {
    need(u,'waiter','admin'); const branch=+x[1], table=+x[2], key=branch+':'+table;
    if(!db.table_sessions?.[key]) throw E(404,'Table is free');
    const orders=db.orders.filter(o=>(db.table_sessions[key].order_ids||[]).includes(o.id));
    if(orders.some(o=>o.status!=='cancelled' && (o.payment_status!=='paid'||o.status!=='served'))) throw E(400,'Finish service and payment first');
    delete db.table_sessions[key]; save(); return out({ok:true});
  }
  if (r('POST', /^\/table-orders$/)) {
    need(u, 'waiter', 'admin');
    const table = Number(b.table_number);
    if (!Number.isInteger(table) || table < 1 || table > 99) throw E(400, 'Table must be between 1 and 99');
    const branch=Number(b.branch_id||1);
    if(!db.branches.some(x=>x.id===branch)||table>10||tableBusy(branch,table)) throw E(400,'Table is unavailable');
    const o = addOrder(u.id, b.items, null);
    o.channel = 'dinein'; o.branch_id=branch; o.table_number = table; occupyTable(branch,table,o.id); event(o,'created'); save(); return out(ser(o), 201);
  }
  if (r('POST', /^\/orders\/(\d+)\/bill$/)) {
    need(u, 'waiter', 'admin');
    const o = db.orders.find(o => o.id == x[1]);
    if (!o || !['table','dinein'].includes(o.channel)) throw E(404, 'Table order not found');
    if (o.status === 'cancelled' || o.payment_status === 'paid') throw E(400, 'Bill is unavailable');
    o.payment_status = 'requested'; event(o,'bill'); save(); return out(ser(o));
  }
  if (r('POST', /^\/orders\/(\d+)\/payment$/)) {
    need(u, 'cashier', 'admin');
    const o = db.orders.find(o => o.id == x[1]);
    if (!o) throw E(404, 'Order not found');
    if (o.status === 'cancelled' || o.payment_status === 'paid') throw E(400, 'Payment is unavailable');
    if (['table','dinein'].includes(o.channel) && o.payment_status !== 'requested') throw E(400, 'Request a bill first');
    checkPayment({ method: b.method });
    o.payment_method = b.method; o.payment_status = 'paid'; o.paid_at = new Date().toISOString();
    event(o,'paid'); save(); return out(ser(o));
  }
  if (r('GET', /^\/orders$/)) {
    need(u); const list = db.orders.filter(o => u.role === 'client' ? o.user_id === u.id : true);
    return out(list.slice().reverse().map(ser));
  }
  if (r('PATCH', /^\/orders\/(\d+)$/)) {
    need(u); const o = db.orders.find(o => o.id == x[1]); if (!o) throw E(404, 'Order not found');
    if (u.role === 'admin') {
      if (!STATUSES.includes(b.status) || (b.status === 'served' && o.status !== 'ready') ||
          (b.status === 'cancelled' && o.payment_status === 'paid')) throw E(400, 'Invalid status transition');
      o.status = b.status;
    }
    else if (u.role === 'waiter' && ['table','dinein'].includes(o.channel) && o.status === 'ready' && b.status === 'served') o.status = 'served';
    else if (u.role === 'client' && o.user_id === u.id && o.status === 'new' && o.payment_status !== 'paid' && b.status === 'cancelled') o.status = 'cancelled';
    else throw E(403, 'You cannot change this order');
    event(o,b.status); save(); return out(ser(o));
  }

  // search over 3 entity types: dishes, orders, users
  if (r('GET', /^\/search$/)) {
    const q = (qs.get('q') || '').trim().toLowerCase(); if (q.length < 1) return out({ dishes: [], categories: [], tags: [], orders: [], users: [] });
    const result = menuTools.search(db.dishes.map(withRating),db.categories,q);
    const dishes = result.dishes;
    let orders = [], users = [];
    if (u) {
      orders = db.orders.filter(o => u.role === 'client' ? o.user_id === u.id : true).map(ser)
        .filter(o => has(o.id, q) || has(o.user, q) || has(o.status, q) || o.items.some(i => Object.values(i.name).some(n => has(n, q)))).reverse().slice(0, 30);
      if (u.role === 'admin') users = db.users.filter(w => has(w.name, q) || has(w.email, q) || has(w.role, q)).map(pub);
    }
    return out({ dishes, categories: result.categories, tags: result.tags, orders, users });
  }
  if (r('POST', /^\/recommend$/)) {
    const query=String(b.query||'').slice(0,300).toLowerCase(), all=db.dishes.map(withRating);
    const budget=Number((query.match(/(\d{3,6})\s*(?:₸|тг|тенге|kzt|теңге)?/)||[])[1]) || 0;
    const mild=/не ост|неост|mild|not spicy|жұмсақ|ащы емес/.test(query);
    const hot=!mild && /остр|spicy|hot|ащы/.test(query);
    const words=Object.entries(menuTools.tags).filter(([key,terms])=>!(mild&&key==='spicy') && terms.some(t=>query.includes(t))).map(([,terms])=>terms);
    const scored=all.filter(d=>(!budget||d.price<=budget) && (!mild||d.details?.heat===0) && (!hot||d.details?.heat===2))
      .map(d=>({d, score:words.reduce((n,terms)=>n+(terms.some(t=>menuTools.dishText(d,db.categories.find(c=>c.id===d.category_id)).includes(menuTools.normalize(t)))?1:0),0)}))
      .filter(x=>!words.length||x.score===words.length).sort((a,b)=>b.score-a.score||a.d.price-b.d.price);
    return out({dishes:scored.slice(0,6).map(x=>x.d),budget});
  }

  // manager / admin analytics
  if(r('GET', /^\/report$/)) {
    need(u,'admin','manager');
    const days=Math.max(1,Math.min(90,Number(qs.get('days'))||7)), now=Date.now(), start=now-days*864e5;
    const paid=db.orders.filter(o=>o.payment_status==='paid'&&o.status!=='cancelled');
    const current=paid.filter(o=>Date.parse(o.created_at)>=start), previous=paid.filter(o=>Date.parse(o.created_at)>=start-days*864e5&&Date.parse(o.created_at)<start);
    const sum=rows=>rows.reduce((n,o)=>n+o.total,0), group=(key)=>Object.entries(current.reduce((a,o)=>{const k=String(key(o));a[k] ||= {count:0,total:0};a[k].count++;a[k].total+=o.total;return a;},{})).map(([key,v])=>({key,...v}));
    return out({days,revenue:sum(current),previous:sum(previous),count:current.length,average:current.length?Math.round(sum(current)/current.length):0,
      modes:group(o=>o.channel==='table'?'dinein':o.channel||'online'),branches:group(o=>o.branch_id||'unknown'),methods:group(o=>o.payment_method||'unknown'),
      rows:current.map(ser)});
  }
  if (r('GET', /^\/stats$/)) {
    need(u, 'admin', 'manager');
    const ok = db.orders.filter(o => o.status !== 'cancelled' && o.payment_status === 'paid'), ids = new Set(ok.map(o => o.id)), revenue = ok.reduce((s, o) => s + o.total, 0);
    const qty = {}; db.order_items.filter(i => ids.has(i.order_id)).forEach(i => qty[i.dish_id] = (qty[i.dish_id] || 0) + i.qty);
    const top = Object.entries(qty).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([id, n]) => ({ name: (db.dishes.find(d => d.id == id) || { name: GONE }).name, qty: n }));
    const days = []; for (let i = 6; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10); days.push({ day: d, revenue: ok.filter(o => o.created_at.slice(0, 10) === d).reduce((s, o) => s + o.total, 0) }); }
    const byStatus = {}; STATUSES.forEach(s => byStatus[s] = db.orders.filter(o => o.status === s).length);
    return out({ revenue, orders: db.orders.filter(o => o.status !== 'cancelled').length, paidOrders: ok.length, avg: ok.length ? Math.round(revenue / ok.length) : 0, top, days, byStatus, users: db.users.length, dishes: db.dishes.length });
  }

  // admin: dishes CRUD, image upload, users
  if (r('POST', /^\/staff$/)) {
    need(u, 'admin');
    const name = String(b.name || '').trim().slice(0, 40), email = String(b.email || '').trim().toLowerCase();
    if (!name || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || String(b.password || '').length < 6 ||
        !['admin', 'manager', 'cashier', 'waiter'].includes(b.role)) throw E(400, 'Check staff details');
    if (db.users.some(w => w.email === email)) throw E(409, 'Email already registered');
    const employee = addUser(name, email, b.password, b.role, LANGS.includes(b.language) ? b.language : 'ru');
    save(); return out(pub(employee), 201);
  }
  if (r('PATCH', /^\/staff\/(\d+)$/)) {
    need(u, 'admin'); const employee = db.users.find(w => w.id == x[1] && w.role !== 'client');
    if (!employee) throw E(404, 'Employee not found');
    if (b.name !== undefined && !String(b.name).trim()) throw E(400, 'Name is required');
    if (b.role !== undefined && !['admin', 'manager', 'cashier', 'waiter'].includes(b.role)) throw E(400, 'Invalid role');
    if (employee.id === u.id && (b.active === false || (b.role && b.role !== 'admin'))) throw E(400, 'Cannot change your own role or active state');
    if (b.name !== undefined) employee.name = String(b.name).trim().slice(0, 40);
    if (b.role !== undefined) employee.role = b.role;
    if (typeof b.active === 'boolean') employee.active = b.active;
    save(); return out(pub(employee));
  }
  if (r('POST', /^\/dishes$/)) { need(u, 'admin'); const d = { id: nid('dishes'), ...dishFrom(b) }; db.dishes.push(d); save(); return out(withRating(d), 201); }
  if (r('PUT', /^\/dishes\/(\d+)$/)) {
    need(u, 'admin'); const d = db.dishes.find(d => d.id == x[1]); if (!d) throw E(404, 'Dish not found');
    const nd = dishFrom(b); if (!b.image) nd.image = d.image; Object.assign(d, nd); save(); return out(withRating(d));
  }
  if (r('DELETE', /^\/dishes\/(\d+)$/)) {
    need(u, 'admin'); const i = db.dishes.findIndex(d => d.id == x[1]); if (i < 0) throw E(404, 'Dish not found');
    db.dish_trash ||= [];
    const [dish] = db.dishes.splice(i, 1);
    db.dish_trash.push({ dish, deleted_at: new Date().toISOString() });
    save(); return out({ ok: true });
  }
  if (r('GET', /^\/dish-trash$/)) {
    need(u, 'admin');
    return out([...(db.dish_trash || [])].reverse());
  }
  if (r('POST', /^\/dish-trash\/(\d+)\/restore$/)) {
    need(u, 'admin');
    const id = Number(x[1]), i = (db.dish_trash || []).findIndex(row => row.dish.id === id);
    if (i < 0) throw E(404, 'Deleted dish not found');
    if (db.dishes.some(d => d.id === id)) throw E(409, 'Dish already exists');
    const { dish } = db.dish_trash.splice(i, 1)[0];
    db.dishes.push(dish);
    db.dishes.sort((a, b) => a.id - b.id);
    save(); return out(withRating(dish));
  }
  if (r('POST', /^\/upload$/)) {
    need(u, 'admin'); const mt = /^data:image\/(jpeg|png|webp);base64,(.+)$/.exec(b.data || ''); if (!mt) throw E(400, 'Only JPG, PNG or WEBP images');
    const buf = Buffer.from(mt[2], 'base64'); if (buf.length > 5e6) throw E(413, 'Image must be under 5 MB');
    const file = 'img/uploads/' + crypto.randomBytes(8).toString('hex') + '.' + (mt[1] === 'jpeg' ? 'jpg' : mt[1]);
    if (store.enabled) { db.uploads = db.uploads || {}; db.uploads[file] = buf.toString('base64'); save(); } else fs.writeFileSync(path.join(PUB, file), buf); return out({ path: file }, 201);
  }
  if (r('GET', /^\/users$/)) { need(u, 'admin'); return out(db.users.map(pub)); }
  if (r('PUT', /^\/users\/(\d+)$/)) {
    need(u, 'admin'); const t = db.users.find(w => w.id == x[1]); if (!t) throw E(404, 'User not found');
    if (!ROLES.includes(b.role)) throw E(400, 'Bad role'); if (t.id === u.id) throw E(400, 'You cannot change your own role');
    t.role = b.role; save(); return out(pub(t));
  }
  if (r('DELETE', /^\/users\/(\d+)$/)) {
    need(u, 'admin'); if (+x[1] === u.id) throw E(400, 'You cannot delete yourself');
    const i = db.users.findIndex(w => w.id == x[1]); if (i < 0) throw E(404, 'User not found'); db.users.splice(i, 1); save(); return out({ ok: true });
  }
  throw E(404, 'Not found');
}

function serve(req, res, p) {
  const f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p));
  if (!f.startsWith(PUB)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(d);
  });
}

init();
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    // Read the menu snapshot before calling an external model. Do not hold a
    // database transaction open while waiting for a response.
    if (url.pathname === '/api/assistant' && req.method === 'POST') {
      const b=await body(req), query=String(b.query||'').trim().slice(0,300);
      if(!query) return send(res,400,{error:'Enter a message'});
      const history=(Array.isArray(b.history)?b.history:[]).slice(-6)
        .filter(x=>x && ['user','assistant'].includes(x.role) && typeof x.text==='string')
        .map(x=>({role:x.role,text:x.text.slice(0,500)}));
      const snapshot=state=>({dishes:state.dishes.map(d=>({...d,details:d.details||
        (profiles[d.id]?.name?.en===d.name.en?profiles[d.id].details:null)})),categories:state.categories});
      const menu=store.enabled ? await store.transaction(async state=>({response:snapshot(state)})) : snapshot(db);
      const result=await menuAssistant.reply(query,history,menu.dishes,menu.categories,LANGS.includes(b.language)?b.language:'ru');
      const ids=new Set(result.dish_ids);
      return send(res,200,{message:result.message,mode:result.mode,dishes:menu.dishes.filter(d=>ids.has(d.id))});
    }
    if (url.pathname === '/api/revision') return send(res, 200, { revision: await store.revision() });
    if (store.enabled && url.pathname.startsWith('/img/uploads/')) {
      const file = decodeURIComponent(url.pathname.slice(1));
      const data = await store.transaction(async state => ({ response: (state.uploads || {})[file] }));
      if (!data) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      return res.end(Buffer.from(data, 'base64'));
    }
    if (url.pathname.startsWith('/api/') && store.enabled) {
      const response = await store.transaction(async state => {
        db = state; dirty = false;
        const headers = {}; let status = 200, body = '';
        const buffer = {
          setHeader(k, v) { headers[k] = v; },
          getHeader(k) { return headers[k]; },
          writeHead(c, h) { status = c; Object.assign(headers, h || {}); },
          end(b) { body = b; }
        };
        await api(req, buffer, url.pathname.slice(4), url.searchParams);
        return { changed: dirty, data: db, response: { status, headers, body } };
      });
      res.writeHead(response.status, response.headers); return res.end(response.body);
    }
    if (url.pathname.startsWith('/api/')) await api(req, res, url.pathname.slice(4), url.searchParams);
    else serve(req, res, decodeURIComponent(url.pathname));
  } catch (e) { send(res, e.code || 500, { error: e.code ? e.message : 'Server error' }); if (!e.code) console.error(e); }
}
function updateProjectData(state) {
  if ((state.feature_version || 0) >= 2) return false;
  db = state;
  for (const [email, name] of [['admin@ksf.kz', 'Мариям'], ['manager@ksf.kz', 'Томирис']]) {
    const u = db.users.find(w => w.email === email); if (u) u.name = name;
  }
  for (const [name, email, password, role] of [
    ['Кассир', 'cashier@ksf.kz', 'cashier123', 'cashier'],
    ['Официант', 'waiter@ksf.kz', 'waiter123', 'waiter']
  ]) if (!db.users.some(u => u.email === email)) addUser(name, email, password, role, 'ru');
  for (const o of db.orders) {
    if (!o.payment_status) o.payment_status = o.status === 'cancelled' ? 'pending' : o.payment_method === 'cash' ? 'pending' : 'paid';
    if (!o.channel) o.channel = 'online';
  }
  state.feature_version = 2; return true;
}
async function start() {
  await store.initialize(db);
  if (store.enabled) {
    await store.transaction(async state => ({ changed: updateProjectData(state), data: state }));
  } else if (updateProjectData(db)) save();
  http.createServer(handle).listen(PORT, () => console.log(`Korean Street Food is running on port ${PORT}`));
}
start().catch(() => { console.error('Database initialization failed. Check the database connection.'); process.exitCode = 1; });
