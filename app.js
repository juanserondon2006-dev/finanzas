/* Finanzas · PWA local-first.
   Datos en IndexedDB (stores: tx, cards, cats, meta). Cada registro lleva
   id (uuid), updatedAt (ms) y deleted (borrado suave) para poder sincronizar
   más adelante con Supabase (last-write-wins por updatedAt). Ver Sync abajo. */
'use strict';
const VERSION = '1.7.0';

/* ---------- utilidades ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parseYmd = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const today = () => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), n.getDate()); };
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const dim = (y, m) => new Date(y, m + 1, 0).getDate();
const MESES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const DIAS = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
const fShort = d => d.getDate() + ' ' + MESES[d.getMonth()].slice(0, 3);
const fDay = d => { const t = today(), diff = Math.round((d - t) / 864e5); if (diff === 0) return 'Hoy'; if (diff === -1) return 'Ayer'; if (diff === 1) return 'Mañana'; return DIAS[d.getDay()].replace(/^./, c => c.toUpperCase()) + ' ' + d.getDate() + ' de ' + MESES[d.getMonth()]; };
const daysTo = d => Math.round((d - today()) / 864e5);
const ICON = {
  chev: '<svg class="chev" viewBox="0 0 8 14"><path d="M1 1l6 6-6 6"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
  clip: '<svg viewBox="0 0 24 24"><rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5L20 7"/></svg>',
  card: '<svg viewBox="0 0 24 24"><rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5"/><circle cx="17" cy="9" r="2.6"/><path d="M16 14.6c2.9.2 5 2.2 5 5.4"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  fav: '<svg viewBox="0 0 24 24"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg>'
};

/* ---------- datos por defecto (mismos ids de categoría que la agenda) ---------- */
const DEF_CATS = [
  {id:'c1', n:'Comida', e:'🍽️', b:0}, {id:'c2', n:'Transporte', e:'🚌', b:0}, {id:'c3', n:'Estudio', e:'📚', b:0},
  {id:'c4', n:'Vivienda y servicios', e:'🏠', b:0}, {id:'c5', n:'Salud', e:'💊', b:0}, {id:'c6', n:'Ocio', e:'🎉', b:0},
  {id:'c7', n:'Otros', e:'📦', b:0}
];
const CAT_COLORS = ['#2E8B57','#E07A2F','#3B7DD8','#D64561','#8E5CC4','#D9A52B','#1FA2A6','#8B5E3C','#5E6B7A','#E35DA6','#7FB241','#C0392B','#2C4E9E','#16A085','#F06A4D','#9B7EDE'];
const METHODS = {efectivo:'Efectivo', debito:'Débito', transferencia:'Transferencia', tarjeta:'Tarjeta de crédito'};
const METHODS_SHORT = {efectivo:'Efectivo', debito:'Débito', transferencia:'Transfer.', tarjeta:'Crédito'};

/* ---------- IndexedDB ---------- */
const STORES = ['tx', 'cards', 'cats', 'meta'];
let idb = null;
function openDB() {
  return new Promise((res, rej) => {
    if (!('indexedDB' in window)) return rej(new Error('sin IndexedDB'));
    const r = indexedDB.open('finanzas', 1);
    r.onupgradeneeded = () => { const db = r.result; STORES.forEach(s => { if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, {keyPath: 'id'}); }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
const idbAll = s => new Promise((res, rej) => { const q = idb.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error); });
const idbPut = (s, items) => new Promise((res, rej) => { const t = idb.transaction(s, 'readwrite'), o = t.objectStore(s); items.forEach(i => o.put(i)); t.oncomplete = res; t.onerror = () => rej(t.error); });
const lsKey = s => 'finanzas:' + s;

/* ---------- estado ---------- */
const S = {tx: [], cards: [], cats: [], meta: {}};
const live = s => S[s].filter(x => !x.deleted);
const settings = () => S.meta.settings || {};
const paidMap = () => (S.meta.paid && S.meta.paid.map) || {};

async function persist(store, items) {
  try { if (idb) await idbPut(store, items); else throw 0; }
  catch (e) { const all = store === 'meta' ? Object.values(S.meta) : S[store]; localStorage.setItem(lsKey(store), JSON.stringify(all)); }
  Sync.schedule();
}
function put(store, obj) {
  obj.updatedAt = Date.now(); obj.dirty = 1;
  if (store === 'meta') S.meta[obj.id] = obj;
  else { const i = S[store].findIndex(x => x.id === obj.id); if (i < 0) S[store].push(obj); else S[store][i] = obj; }
  return persist(store, [obj]);
}
function putMany(store, arr) {
  const t = Date.now();
  arr.forEach(obj => { obj.updatedAt = t; obj.dirty = 1; if (store === 'meta') S.meta[obj.id] = obj; else { const i = S[store].findIndex(x => x.id === obj.id); if (i < 0) S[store].push(obj); else S[store][i] = obj; } });
  return persist(store, arr);
}
const remove = (store, id) => { const o = S[store].find(x => x.id === id); if (o) { o.deleted = true; return put(store, o); } };
const setMeta = (id, patch) => put('meta', Object.assign({}, S.meta[id] || {id}, patch, {id}));

async function load() {
  try { idb = await openDB(); for (const s of STORES) { const all = await idbAll(s); if (s === 'meta') all.forEach(m => S.meta[m.id] = m); else S[s] = all; } }
  catch (e) { idb = null; for (const s of STORES) { const all = JSON.parse(localStorage.getItem(lsKey(s)) || '[]'); if (s === 'meta') all.forEach(m => S.meta[m.id] = m); else S[s] = all; } }
  if (!S.cats.length) { await putMany('cats', DEF_CATS.map((c, i) => Object.assign({}, c, {o: i}))); S.cats.forEach(c => { c.updatedAt = 1; }); await persist('cats', S.cats); }
  if (!S.meta.settings) { await setMeta('settings', {cur: 'COP', income: 0, theme: 'auto'}); S.meta.settings.updatedAt = 1; await persist('meta', [S.meta.settings]); }
}

/* ---------- nube (Supabase) ----------
   Tabla records(store, id, data, updated_at, deleted, synced_at) protegida con RLS por usuario.
   push: registros con dirty=1; pull: synced_at > último pull; gana el updatedAt más reciente.
   inbox: alertas del banco que el resumen de la mañana deja para confirmar. */
const SB_URL = 'https://ukqlueshtxthwptnuwqa.supabase.co';
const SB_KEY = 'sb_publishable_D0WHtT5boLV7mrk2l9vjIw_MIxUwatw';
const AUTH_K = 'finanzas:auth', PULL_K = 'finanzas:lastPull';
S.inbox = [];
try { S.brief = JSON.parse(localStorage.getItem('finanzas:brief') || 'null'); } catch (e) { S.brief = null; }
const Sync = {
  get session() { try { return JSON.parse(localStorage.getItem(AUTH_K) || 'null'); } catch (e) { return null; } },
  set session(v) { if (v) localStorage.setItem(AUTH_K, JSON.stringify(v)); else localStorage.removeItem(AUTH_K); },
  get enabled() { return !!this.session; },
  status: '', lastOk: +localStorage.getItem('finanzas:lastOk') || 0,
  async auth(path, body) {
    const r = await fetch(SB_URL + '/auth/v1/' + path, {method: 'POST', headers: {apikey: SB_KEY, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.msg || j.error_description || j.message || ('Error ' + r.status));
    return j;
  },
  keep(j) { this.session = {access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in || 3600) * 1000, uid: j.user && j.user.id, email: j.user && j.user.email}; },
  async signUp(email, password) { const j = await this.auth('signup', {email, password}); if (j.access_token) { this.keep(j); return true; } return false; },
  async signIn(email, password) { this.keep(await this.auth('token?grant_type=password', {email, password})); localStorage.removeItem(PULL_K); },
  signOut() { this.session = null; localStorage.removeItem(PULL_K); S.inbox = []; },
  async token() {
    const s = this.session; if (!s) throw new Error('sin sesión');
    if (s.exp - Date.now() > 60000) return s.access;
    const j = await this.auth('token?grant_type=refresh_token', {refresh_token: s.refresh});
    this.keep(Object.assign({user: {id: s.uid, email: s.email}}, j)); return this.session.access;
  },
  async rest(path, opt = {}) {
    const tk = await this.token();
    const r = await fetch(SB_URL + '/rest/v1/' + path, Object.assign({}, opt, {headers: Object.assign({apikey: SB_KEY, Authorization: 'Bearer ' + tk, 'Content-Type': 'application/json'}, opt.headers || {})}));
    if (r.status === 401) { const s = this.session; if (s) { s.exp = 0; this.session = s; } }
    if (!r.ok) throw new Error('Nube ' + r.status + ' ' + (await r.text()).slice(0, 120));
    return r.status === 204 ? null : r.json().catch(() => null);
  },
  schedule() { if (!this.enabled) return; clearTimeout(this._t); this._t = setTimeout(() => this.run(), 1500); },
  async run() {
    if (!this.enabled || this._busy || !navigator.onLine) return;
    this._busy = true;
    try {
      const uidv = this.session.uid;
      // push
      for (const s of STORES) {
        const all = s === 'meta' ? Object.values(S.meta) : S[s];
        const dirty = all.filter(o => o.dirty && !(s === 'meta' && o.id === 'pending'));
        for (let i = 0; i < dirty.length; i += 200) {
          const chunk = dirty.slice(i, i + 200), stamp = chunk.map(o => o.updatedAt);
          const rows = chunk.map(o => { const d = Object.assign({}, o); delete d.dirty; return {user_id: uidv, store: s, id: String(o.id), data: d, updated_at: o.updatedAt || 0, deleted: !!o.deleted}; });
          await this.rest('records?on_conflict=user_id,store,id', {method: 'POST', headers: {Prefer: 'resolution=merge-duplicates,return=minimal'}, body: JSON.stringify(rows)});
          const done = chunk.filter((o, k) => o.updatedAt === stamp[k]);
          done.forEach(o => { o.dirty = 0; });
          try { if (idb) await idbPut(s, done); else localStorage.setItem(lsKey(s), JSON.stringify(all)); } catch (e) {}
        }
      }
      // pull
      let last = localStorage.getItem(PULL_K) || '1970-01-01T00:00:00Z', changed = false;
      for (;;) {
        const rows = await this.rest(`records?select=store,id,data,updated_at,synced_at&synced_at=gt.${encodeURIComponent(last)}&order=synced_at.asc&limit=500`);
        if (!rows || !rows.length) break;
        const by = {};
        rows.forEach(r => {
          const s = r.store, cur = s === 'meta' ? S.meta[r.id] : S[s].find(x => x.id === r.id);
          if (!cur || (+r.updated_at > (cur.updatedAt || 0))) {
            const o = Object.assign({}, r.data, {dirty: 0});
            if (s === 'meta') S.meta[o.id] = o; else { const i = S[s].findIndex(x => x.id === o.id); if (i < 0) S[s].push(o); else S[s][i] = o; }
            (by[s] = by[s] || []).push(o); changed = true;
          }
          last = r.synced_at;
        });
        for (const s in by) { try { if (idb) await idbPut(s, by[s]); else localStorage.setItem(lsKey(s), JSON.stringify(s === 'meta' ? Object.values(S.meta) : S[s])); } catch (e) {} }
        localStorage.setItem(PULL_K, last);
        if (rows.length < 500) break;
      }
      // alertas por confirmar
      const inb = await this.rest('inbox?select=id,raw,received_at&done=eq.false&order=received_at.asc.nullslast&limit=50') || [];
      if (JSON.stringify(inb) !== JSON.stringify(S.inbox)) { S.inbox = inb; changed = true; }
      const brs = await this.rest('briefs?select=day,body&order=day.desc&limit=1') || [];
      if (brs[0] && JSON.stringify(brs[0]) !== JSON.stringify(S.brief)) { S.brief = brs[0]; localStorage.setItem('finanzas:brief', JSON.stringify(brs[0])); changed = true; }
      this.status = ''; this.lastOk = Date.now(); localStorage.setItem('finanzas:lastOk', this.lastOk);
      if (changed && !$('#sheetWrap').classList.contains('on')) { applyTheme(); render(); }
      else if (view === 'ajustes' && !$('#sheetWrap').classList.contains('on')) render();
    } catch (e) { this.status = e.message || String(e); }
    finally { this._busy = false; }
  },
  async inboxDone(id) { S.inbox = S.inbox.filter(x => x.id !== id); try { await this.rest('inbox?id=eq.' + id, {method: 'PATCH', headers: {Prefer: 'return=minimal'}, body: JSON.stringify({done: true})}); } catch (e) {} }
};
let inboxOpen = null;

/* ---------- dólares: TRM aproximada + margen del banco ---------- */
const TRM_DEFAULT = 3507; // TRM del 14 dic 2026; se actualiza sola desde datos.gov.co cuando hay internet
const trmInfo = () => S.meta.trm || {v: TRM_DEFAULT, date: '', auto: false};
const trmMargin = () => { const m = settings().usdMargin; return m === undefined || m === '' ? 4 : +m; };
const trmEff = () => (+trmInfo().v || TRM_DEFAULT) * (1 + trmMargin() / 100);
const usdToCop = usd => Math.ceil((+usd || 0) * trmEff() / 100) * 100;
const fmtUsd = n => 'US$ ' + (+n || 0).toLocaleString('es-CO', {minimumFractionDigits: 2, maximumFractionDigits: 2});
async function refreshTRM() {
  const cur = trmInfo(); if (cur.date === ymd(today()) || settings().trmManual) return;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 5000);
    const r = await fetch('https://www.datos.gov.co/resource/32sa-8pi3.json?$limit=1&$order=vigenciadesde%20DESC', {signal: ctl.signal});
    const row = (await r.json())[0], v = parseFloat(row && row.valor);
    if (v > 1000) { await setMeta('trm', {v, date: ymd(today()), auto: true}); if (view === 'ajustes') render(); }
  } catch (e) { /* sin internet: se usa la última TRM guardada */ }
}

/* ---------- formato de dinero ---------- */
function money(n, opts = {}) {
  const cur = settings().cur || 'COP';
  try { return new Intl.NumberFormat('es-CO', {style: 'currency', currency: cur, maximumFractionDigits: cur === 'COP' ? 0 : 2, minimumFractionDigits: 0, signDisplay: opts.sign ? 'exceptZero' : 'auto'}).format(n || 0).replace(/ /g, ' '); }
  catch (e) { return Math.round(n || 0) + ' ' + cur; }
}
const short = n => { n = Math.abs(+n || 0); return n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.', ',') + ' M' : n >= 1e3 ? Math.round(n / 1e3) + ' mil' : String(Math.round(n)); };
function parseAmount(s) {
  s = String(s || '').replace(/[^\d.,]/g, '');
  if (!s) return 0;
  const lc = s.lastIndexOf(','), ld = s.lastIndexOf('.');
  let dec = '';
  if (lc > -1 && ld > -1) dec = lc > ld ? ',' : '.';
  else if (lc > -1) dec = /,\d{1,2}$/.test(s) ? ',' : '';
  else if (ld > -1) dec = /\.\d{1,2}$/.test(s) ? '.' : '';
  let int = s, frac = '';
  if (dec) { const i = s.lastIndexOf(dec); int = s.slice(0, i); frac = s.slice(i + 1); }
  return parseFloat(int.replace(/[.,]/g, '') + (frac ? '.' + frac : '')) || 0;
}
const groupDigits = v => { const n = Math.round(+v || 0); return n ? n.toLocaleString('es-CO') : ''; };

/* ---------- lógica de tarjetas (misma que la agenda) ---------- */
const corteOn = (cd, y, m) => new Date(y, m, Math.min(+cd.corte || 1, dim(y, m)));
function stmtOf(cd, d) { let c = corteOn(cd, d.getFullYear(), d.getMonth()); if (d > c) c = corteOn(cd, d.getFullYear(), d.getMonth() + 1); return c; }
function payOf(cd, c) { const p = +cd.pago || 1, y = c.getFullYear(), m = c.getMonth(); let x = new Date(y, m, Math.min(p, dim(y, m))); if (x <= c) x = new Date(y, m + 1, Math.min(p, dim(y, m + 1))); return x; }
/* cuota mensual: con intereses (sistema francés con la tasa mensual de la tarjeta) salvo que sea sin interés o a 1 cuota */
function cuotaOf(t, cd) {
  const q = Math.max(1, Math.round(+t.q || 1)), P = +t.a || 0, i = (+((cd || {}).tasa) || 0) / 100;
  if (q === 1 || t.si || !i) return P / q;
  return P * i / (1 - Math.pow(1 + i, -q));
}
const isCardExp = t => t.type !== 'ing' && t.m === 'tarjeta' && t.k;
function statements() {
  const res = {}, cards = live('cards'), pm = paidMap();
  cards.forEach(cd => res[cd.id] = {});
  for (const t of live('tx')) {
    if (!isCardExp(t) || !res[t.k]) continue;
    const cd = cards.find(x => x.id === t.k), q = Math.max(1, Math.round(+t.q || 1)), c0 = stmtOf(cd, parseYmd(t.date));
    for (let i = 0; i < q; i++) {
      const ci = i ? corteOn(cd, c0.getFullYear(), c0.getMonth() + i) : c0, key = ymd(ci);
      const st = res[t.k][key] || (res[t.k][key] = {key, card: cd, corte: ci, pay: payOf(cd, ci), amt: 0, n: 0, tx: []});
      st.amt += cuotaOf(t, cd); st.n++; st.tx.push(t.id);
    }
  }
  for (const id in res) for (const k in res[id]) res[id][k].paid = !!pm[id + '|' + k];
  return res;
}
function txFullyPaid(t, sts) { const cs = sts[t.k] || {}; return Object.values(cs).filter(s => s.tx.includes(t.id)).every(s => s.paid); }
function cardSummary() {
  const t = today(), sts = statements(); let closed = 0, open = 0, future = 0;
  const per = live('cards').map(cd => {
    const cur = stmtOf(cd, t), list = Object.values(sts[cd.id] || {}).sort((a, b) => a.corte - b.corte);
    list.forEach(s => { if (s.paid) return; if (s.corte < t) closed += s.amt; else if (ymd(s.corte) === ymd(cur)) open += s.amt; else future += s.amt; });
    return {cd, cur, list};
  });
  return {closed, open, future, per, sts};
}
function toSetAside() {
  const sts = statements();
  return live('tx').filter(t => isCardExp(t) && !t.fav && !t.aside && !txFullyPaid(t, sts)).sort((a, b) => b.date.localeCompare(a.date));
}

/* ---------- lectura de mensajes del banco ---------- */
const CAT_WORDS = [
  ['c1', /rappi|ifood|restaurante|rest\b|pizza|burger|mcdonald|kfc|frisby|crepes|juan valdez|starbucks|tostao|cafe|panader|exito|éxito|carulla|d1\b|ara\b|olimpica|olímpica|jumbo|metro\b|makro|surtimax|isimo|oxxo|supermerc|fruver|mercado/i],
  ['c2', /uber|didi|cabify|indriver|picap|taxi|terpel|primax|texaco|esso|biomax|mobil|gasolina|combustible|peaje|parqueader|metro de|tullave|civica|cívica|transmilenio|avianca|latam|wingo|viva air|sitp/i],
  ['c3', /universidad|eafit|libreria|librería|panamericana|coursera|udemy|platzi|duolingo|papeler/i],
  ['c4', /epm|enel|codensa|vanti|gas natural|claro|movistar|tigo|wom|etb|acueducto|arriendo|administraci/i],
  ['c5', /drogueria|droguería|farmatodo|farmac|cruz verde|colsubsidio|cafam|la rebaja|pasteur|eps|clinica|clínica|odonto|medic|smart ?fit|bodytech|gym/i],
  ['c6', /netflix|spotify|disney|hbo|max\b|prime video|amazon prime|youtube|apple\.com|icloud|steam|playstation|xbox|cine|cinemark|cinecolombia|procinal|bar\b|discoteca|tiquetera|eticket/i]
];
const normMerchant = m => String(m || '').toUpperCase().replace(/[^A-Z0-9ÁÉÍÓÚÑ ]/g, ' ').replace(/\b\d+\b/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 3).join(' ');
function guessCat(merchant) {
  const key = normMerchant(merchant), learned = (S.meta.merch && S.meta.merch.map) || {};
  if (key && learned[key] && live('cats').some(c => c.id === learned[key])) return learned[key];
  for (const [id, re] of CAT_WORDS) if (re.test(merchant || '') && live('cats').some(c => c.id === id)) return id;
  return (live('cats').find(c => c.id === 'c7') || live('cats')[0] || {}).id;
}
function parseSMS(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const r = {raw: String(raw || '').trim(), type: 'exp', a: 0, merchant: '', m: '', k: '', last4: '', date: ymd(today()), ok: false};
  if (!text) return r;
  // monto
  let am = text.match(/(?:\$|COP\s?|USD\s?)\s?([\d][\d.,]*\d|\d)/i) || text.match(/\b(?:por|valor(?: de)?|de)\s+([\d]{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d{4,})/i);
  if (am) { r.a = parseAmount(am[1]); r.ok = r.a > 0; }
  // tipo
  if (/recibiste|te (?:consignaron|enviaron|transfirieron)|abono|consignaci[oó]n|transferencia recibida|ingres[oó] a tu|reembolso|devoluci[oó]n/i.test(text) && !/compra|pagaste|retiro|compraste/i.test(text)) r.type = 'ing';
  // últimos 4 dígitos
  const l4 = text.match(/(?:\*|terminad[ao] en|termina en|finaliza(?:da)? en|final|n[uú]mero|No\.?|x{2,}|\bT\.?\s?(?:Cred|Deb)\w*\s*\*?)\s?(\d{4})\b/i);
  if (l4) r.last4 = l4[1];
  // medio de pago
  const card = r.last4 && live('cards').find(c => String(c.last4 || '') === r.last4);
  if (card) { r.m = 'tarjeta'; r.k = card.id; }
  else if (/T\.?\s?Cred|cr[eé]dito|\bTC\b|tarjeta de cr/i.test(text)) r.m = 'tarjeta';
  else if (/T\.?\s?Deb|d[eé]bito|\bTD\b|retiro|cajero/i.test(text)) r.m = 'debito';
  else if (/transfer|enviaste|\bPSE\b|nequi|daviplata|bre-?b|llave|pagaste/i.test(text)) r.m = 'transferencia';
  else r.m = /compra/i.test(text) ? 'debito' : 'transferencia';
  if (r.m === 'tarjeta' && !r.k && live('cards').length === 1) r.k = live('cards')[0].id;
  // comercio
  const after = am ? text.slice(text.indexOf(am[0]) + am[0].length) : text;
  const stop = '(?=\\s+(?:con|el|en tu|en su|a las|desde|por|hora|fecha|via|vía|t\\.?\\s?cred|t\\.?\\s?deb|tarjeta|cuenta|ref)\\b|[.;]\\s|,|\\s\\d{1,2}[:/]|\\s*$)';
  let mm = r.raw.match(/transferencia\s+de\s+(.{2,50}?)\s+por\s/i);
  if (!mm) mm = r.type === 'ing' ? after.match(new RegExp('\\bde\\s+(.{2,40}?)' + stop, 'i')) : null;
  if (!mm) mm = after.match(new RegExp('\\ben\\s+(.{2,40}?)' + stop, 'i'));
  if (!mm && r.m === 'transferencia') mm = after.match(new RegExp('\\ba\\s+(?:la\\s+)?(?:cuenta|llave)?\\s*(.{2,40}?)' + stop, 'i'));
  if (mm) r.merchant = mm[1].replace(/\s+/g, ' ').trim();
  // fecha
  const dm = text.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})\b/);
  if (dm) { let y = +dm[3]; if (y < 100) y += 2000; const d = new Date(y, +dm[2] - 1, +dm[1]); if (!isNaN(d) && Math.abs(daysTo(d)) <= 60) r.date = ymd(d); }
  r.c = r.type === 'ing' ? 'ing' : guessCat(r.merchant);
  if (/(?:USD|US\$|U\$S|d[oó]lares)/i.test(text)) { r.cur = 'USD'; r.usd = r.a; r.a = usdToCop(r.a); }
  return r;
}
function findDuplicate(d) {
  return live('tx').find(t => t.id !== d.id && Math.abs((+t.a || 0) - d.a) < 1 && t.date === d.date && (t.m === d.m) && (t.k || '') === (d.k || ''));
}

/* ---------- tema y paletas (c1 principal, c2 claro, c3 acento, c4 profundo) ---------- */
const PALETTES = [
  {id: 'bosque', n: 'Bosque', c: ['#2E6F40', '#CFFFDC', '#68BA7F', '#253D2C']},
  {id: 'oceano', n: 'Océano', c: ['#1F5F8B', '#D3ECFF', '#5FA8D8', '#1C3346']},
  {id: 'grafito', n: 'Grafito', c: ['#3E4650', '#E3E8EE', '#9AA6B4', '#23282F']},
  {id: 'vino', n: 'Vino', c: ['#7A2E3E', '#FFE0E6', '#C8687C', '#3A1E25']},
  {id: 'lavanda', n: 'Lavanda', c: ['#5B4A9A', '#E9E2FF', '#9D8BE0', '#2C2647']},
  {id: 'rosa', n: 'Rosa', c: ['#A8456B', '#FFE3EE', '#E58BAE', '#3E2230']},
  {id: 'coral', n: 'Coral', c: ['#B5552F', '#FFE6D9', '#EE9466', '#3D2419']}
];
const palette = () => PALETTES.find(p => p.id === settings().palette) || PALETTES[0];
const mqLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  const th = settings().theme || 'auto', lt = th === 'light' || (th === 'auto' && mqLight.matches), root = document.documentElement, p = palette();
  p.c.forEach((v, i) => root.style.setProperty('--c' + (i + 1), v));
  root.classList.toggle('lt', lt);
  requestAnimationFrame(() => { document.querySelector('meta[name=theme-color]').content = getComputedStyle(root).getPropertyValue('--bg2').trim() || p.c[3]; });
}
/* App instalada en el iPhone: altura tomada de la pantalla real y desplazamiento solo dentro del contenido */
const SHELL = !!(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
function fitShell() {
  if (!SHELL) return;
  const portrait = matchMedia('(orientation: portrait)').matches, big = Math.max(screen.width, screen.height), small = Math.min(screen.width, screen.height);
  // iOS 18 con barra de estado translúcida: la ventana mide la pantalla menos la barra de estado (p. ej. 797 de 844)
  // pero se dibuja desde arriba, así que abajo queda una franja vacía. Si la diferencia es la de la barra de estado, se completa.
  const full = portrait ? big : small, gap = full - innerHeight, root = document.documentElement;
  root.style.setProperty('--appH', innerHeight + 'px');
  // iPhone con la ventana más baja que la pantalla: iOS no deja dibujar en la franja de abajo, así que el
  // margen del indicador de inicio sobra y la barra de pestañas se compacta
  if (gap > 15 && gap < 70) root.style.setProperty('--sab', '6px'); else root.style.removeProperty('--sab');
}
if (SHELL) {
  // iOS desplaza a veces contenedores con overflow oculto (al enfocar o tocar), lo que sube las barras: se devuelven a 0
  const pin = el => el.addEventListener('scroll', () => { if (el.scrollTop || el.scrollLeft) { el.scrollTop = 0; el.scrollLeft = 0; } }, {passive: true});
  pin($('#app')); pin($('#sheetWrap'));
  addEventListener('scroll', () => { if (scrollY) scrollTo(0, 0); }, {passive: true});
  document.documentElement.classList.add('shell'); fitShell(); addEventListener('orientationchange', () => setTimeout(fitShell, 300)); addEventListener('resize', fitShell); }
const scroller = () => SHELL ? $('#view') : document.scrollingElement;
mqLight.addEventListener && mqLight.addEventListener('change', applyTheme);

/* ---------- navegación ---------- */
const VIEWS = ['inicio', 'movimientos', 'tarjetas', 'presupuesto', 'ajustes'];
const TITLES = {inicio: 'Finanzas', movimientos: 'Movimientos', tarjetas: 'Tarjetas', presupuesto: 'Presupuesto', ajustes: 'Ajustes'};
let view = 'inicio', month = new Date(today().getFullYear(), today().getMonth(), 1);
function route() {
  const h = location.hash.slice(1), prev = view;
  view = VIEWS.includes(h) ? h : 'inicio';
  render(VIEWS.indexOf(view) < VIEWS.indexOf(prev) ? 'back' : 'fwd');
  scroller().scrollTop = 0;
}
function render(anim) {
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.v === view));
  $('#navT').textContent = TITLES[view];
  const html = ({inicio: vInicio, movimientos: vMov, tarjetas: vTarjetas, presupuesto: vPres, ajustes: vAjustes})[view]();
  $('#view').innerHTML = `<div class="${anim ? 'view-in' + (anim === 'back' ? ' back' : '') : ''}">${html}</div>`;
  onScroll();
}
function onScroll() { $('#nav').classList.toggle('solid', scroller().scrollTop > 30); }
(SHELL ? $('#view') : window).addEventListener('scroll', onScroll, {passive: true});
$('#nav').addEventListener('click', e => { if (!e.target.closest('button')) scroller().scrollTo({top: 0, behavior: 'smooth'}); });

/* ---------- piezas de interfaz ---------- */
const catOf = id => id === 'ing' ? {id: 'ing', n: 'Ingreso', e: '💰'} : (live('cats').find(c => c.id === id) || S.cats.find(c => c.id === id) || {n: 'Otros', e: '📦'});
const catColor = id => { if (id === 'ing') return '#2E6F40'; const sorted = S.cats.slice().sort((a, b) => (a.o || 0) - (b.o || 0)), i = sorted.findIndex(c => c.id === id), c = sorted[i]; return (c && c.col) || CAT_COLORS[(i < 0 ? 8 : i) % CAT_COLORS.length]; };
const cardOf = id => S.cards.find(c => c.id === id);
function txRow(t, opts = {}) {
  const ct = catOf(t.c), cd = t.k && cardOf(t.k), ing = t.type === 'ing';
  const sub = [opts.date ? fShort(parseYmd(t.date)) : '', t.fav ? 'Favor ' + (t.who || 'Papás') : '', t.m === 'tarjeta' ? (cd ? cd.n : 'Tarjeta') + (+t.q > 1 ? ' · ' + t.q + ' cuotas' : '') : METHODS_SHORT[t.m] || '', !t.fav && t.d && t.d !== ct.n ? ct.n : ''].filter(Boolean).join(' · ');
  const row = `<button class="row tap" data-a="tx-edit" data-id="${t.id}">${t.fav ? `<span class="ico" style="background:var(--c1)">${ICON.fav}</span>` : `<span class="ico" style="background:${catColor(t.c)}">${esc(ct.e || ct.n[0])}</span>`}<span class="t"><b>${esc(t.d || (t.fav ? 'Favor' : ct.n))}</b><small>${esc(sub)}</small></span><span class="v num ${ing ? 'inc' : ''}">${ing ? '+' : ''}${money(t.a)}${t.usd ? `<small>${fmtUsd(t.usd)}</small>` : ''}${t.split ? `<small style="color:${owedOf(t) ? 'var(--warn)' : 'var(--good)'}">tu parte ${money(myShare(t))}</small>` : t.reimb ? '<small>reembolso</small>' : ''}${t.fav ? `<small style="color:${t.cobrado ? 'var(--good)' : 'var(--warn)'}">favor · ${t.cobrado ? 'cobrado' : 'por cobrar'}</small>` : t.m === 'tarjeta' && !ing && !t.aside ? '<small style="color:var(--warn)">por apartar</small>' : ''}</span></button>`;
  return opts.swipe ? `<div class="swipe" data-id="${t.id}"><button class="del" data-a="tx-del" data-id="${t.id}">Borrar</button>${row}</div>` : row;
}
function ring(p, over) {
  const r = 26, c = 2 * Math.PI * r, v = Math.max(0, Math.min(1, p));
  return `<svg class="ring" viewBox="0 0 64 64"><circle cx="32" cy="32" r="${r}" stroke="var(--glass2)" stroke-width="7"/><circle cx="32" cy="32" r="${r}" stroke="${over ? 'var(--bad)' : 'var(--acc)'}" stroke-width="7" stroke-dasharray="${(c * v).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle" font-size="14" font-weight="700" fill="currentColor" stroke="none">${Math.round(p * 100)}%</text></svg>`;
}
function monthTx(d) { const k = d.getFullYear() + '-' + pad(d.getMonth() + 1); return live('tx').filter(t => t.date.startsWith(k)); }
/* gastos compartidos: al presupuesto va solo mi parte; lo que pagan los demás llega como reembolso (tx de ingreso con reimb) */
const myShare = t => t.split ? Math.min(+t.a || 0, +t.mine || 0) : (+t.a || 0);
const recvOf = t => live('tx').filter(x => x.reimb === t.id).reduce((a, x) => a + (+x.a || 0), 0);
const owedOf = t => Math.max(0, (+t.a || 0) - myShare(t) - recvOf(t));
const pendingSplits = () => live('tx').filter(t => t.split && owedOf(t) > 0).sort((a, b) => b.date.localeCompare(a.date));
function splitSection() {
  const ss = pendingSplits(); if (!ss.length) return '';
  const tot = ss.reduce((a, t) => a + owedOf(t), 0);
  return `<div class="sec">Te deben de gastos compartidos<b class="num">${money(tot)}</b></div><div class="group">${ss.map(t => `<div class="row"><span class="ico" style="background:var(--c3)">${ICON.users}</span><span class="t"><b>${esc(t.d || 'Gasto compartido')}</b><small>${fShort(parseYmd(t.date))} · total ${money(t.a)} · tu parte ${money(myShare(t))}${recvOf(t) ? ' · recibido ' + money(recvOf(t)) : ''}</small></span><span class="v num">${money(owedOf(t))}</span><button class="btn sm" data-a="split-recv" data-id="${t.id}">Recibí</button></div>`).join('')}</div><p class="foot">Cuando te transfieran, toca Recibí (o al confirmar el aviso de la transferencia elige el gasto). Esa plata no cuenta como ingreso: pásala al bolsillo donde apartaste la tarjeta.</p>`;
}
function monthStats(d) {
  const txs = monthTx(d), exp = txs.filter(t => t.type !== 'ing' && !t.fav && t.src !== 'inicial'), inc = txs.filter(t => t.type === 'ing' && !t.reimb);
  const spent = exp.reduce((a, t) => a + myShare(t), 0), income = inc.reduce((a, t) => a + (+t.a || 0), 0);
  const byCat = {}; exp.forEach(t => byCat[t.c] = (byCat[t.c] || 0) + myShare(t));
  const bud = live('cats').reduce((a, c) => a + (+c.b || 0), 0);
  return {txs, exp, spent, income, byCat, bud};
}
/* favores: gastos que alguien te devuelve (no cuentan en el presupuesto ni en "Aparta hoy") */
function usdAlert() {
  const t0 = today(), out = [];
  live('cards').forEach(cd => { const c = stmtOf(cd, t0), dl = daysTo(c); if (dl > 5) return; const us = live('tx').filter(t => t.k === cd.id && t.usd && ymd(stmtOf(cd, parseYmd(t.date))) === ymd(c)); if (us.length) out.push(`<b>${esc(cd.n)}</b>: corte ${dl === 0 ? 'hoy' : 'en ' + dl + ' día' + (dl > 1 ? 's' : '')} (${fShort(c)}). Pasa a 1 cuota ${us.map(t => esc(t.d || 'la compra') + ' ' + fmtUsd(t.usd)).join(', ')} en la app del banco.`); });
  return out.length ? `<div class="hint warn" style="margin-top:14px">${out.join('<br>')}</div>` : '';
}
function favSection() {
  const fs = pendingFavs(); if (!fs.length) return '';
  const t0 = today(), tot = fs.reduce((a, t) => a + (+t.a || 0), 0), due = fs.filter(t => favDue(t) <= t0), dueTot = due.reduce((a, t) => a + (+t.a || 0), 0);
  const whos = [...new Set(fs.map(t => t.who || 'Papás'))].join(', ');
  let h = `<div class="sec">Favores por cobrar<b class="num">${money(tot)}</b></div>`;
  if (due.length) h += `<div class="hint warn" style="margin-top:0"><b>Hoy toca cobrar ${money(dueTot)}</b> a ${esc([...new Set(due.map(t => t.who || 'Papás'))].join(', '))}. Toca ✓ cuando te paguen.</div>`;
  h += `<div class="group">${fs.map(t => { const dd = favDue(t), late = dd < t0, cd = t.m === 'tarjeta' && cardOf(t.k); return `<div class="row"><span class="ico" style="background:var(--c1)">${ICON.fav}</span><span class="t"><b>${esc(t.d || 'Favor')} · ${esc(t.who || 'Papás')}</b><small>${fShort(parseYmd(t.date))} · cobrar el ${fShort(dd)}${late ? ' · <span class="tag b">atrasado</span>' : ymd(dd) === ymd(t0) ? ' · <span class="tag w">hoy</span>' : ''}${late && cd ? ' · el pago de la tarjeta ya salió de tu plata' : ''}</small></span><span class="v num">${money(t.a)}</span><button class="okbtn" data-a="fav-paid" data-id="${t.id}" aria-label="Me pagaron">${ICON.check}</button></div>`; }).join('')}</div>`;
  h += `<p class="foot">No cuentan en tu presupuesto ni en "Aparta hoy". ${live('cards').length ? 'Recordatorio en tu calendario el día de pago: ' + [...new Set(live('cards').map(c => +c.pago))].map(p => `<a class="link" href="ics/dia-${p}.ics">día ${p}</a>`).join(' · ') : ''}</p>`;
  return h;
}
function favDue(t) {
  const d = parseYmd(t.date), cd = t.m === 'tarjeta' && cardOf(t.k);
  if (cd) return payOf(cd, stmtOf(cd, d)); // se cobra el mismo día del pago de la tarjeta
  const y = d.getFullYear(), m = d.getMonth(), last = dim(y, m);
  return d.getDate() <= 15 ? new Date(y, m, 15) : new Date(y, m, Math.min(30, last)) >= d ? new Date(y, m, Math.min(30, last)) : new Date(y, m + 1, 15);
}
const pendingFavs = () => live('tx').filter(t => t.fav && !t.cobrado).sort((a, b) => favDue(a) - favDue(b) || a.date.localeCompare(b.date));
const newBox = () => `<div class="sec">Nuevo gasto</div><div class="newbox"><button class="pri" data-a="new">${ICON.plus}Manual</button><button class="glass" data-a="new-fav">${ICON.fav}Favor</button></div>`;
const monthIncome = ms => (+settings().income || 0) || ms.income;
function pie(parts, label) {
  const tot = parts.reduce((a, p) => a + p.v, 0), r = 15.915; let acc = 0;
  const segs = tot ? parts.filter(p => p.v > 0).map(p => { const pc = p.v * 100 / tot, s = `<circle cx="21" cy="21" r="${r}" fill="none" stroke="${p.col}" stroke-width="6" stroke-dasharray="${pc.toFixed(3)} ${(100 - pc).toFixed(3)}" stroke-dashoffset="${(25 - acc).toFixed(3)}"/>`; acc += pc; return s; }).join('') : '';
  return `<svg class="pie" viewBox="0 0 42 42" role="img" aria-label="${esc(label)}"><circle cx="21" cy="21" r="${r}" fill="none" stroke="var(--glass2)" stroke-width="6"/>${segs}<text x="21" y="21.5" text-anchor="middle" font-size="5" font-weight="700" fill="currentColor" stroke="none">${tot ? short(tot) : '0'}</text><text x="21" y="26.5" text-anchor="middle" font-size="3" fill="currentColor" stroke="none" opacity=".65">${esc(label)}</text></svg>`;
}
const mbar = () => `<div class="mbar"><button data-a="mo" data-n="-1" aria-label="Mes anterior">${ICON.left}</button><b>${MESES[month.getMonth()]} ${month.getFullYear()}</b><button data-a="mo" data-n="1" aria-label="Mes siguiente">${ICON.right}</button></div>`;

/* ---------- vista: Inicio ---------- */
function briefHtml(t) {
  return esc(t).split(/\n+/).filter(l => l.trim()).map(l => { l = l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'); return /^\s*[-•]\s+/.test(l) ? `<p class="bl">${l.replace(/^\s*[-•]\s+/, '')}</p>` : `<p>${l}</p>`; }).join('');
}
function inboxSection() {
  if (!S.inbox.length) return '';
  return `<div class="sec">Por confirmar<b>${S.inbox.length} del banco</b></div><div class="group">${S.inbox.map(x => { const p = parseSMS(x.raw); return `<div class="row"><span class="ico" style="background:var(--c3)">${ICON.check}</span><span class="t"><b>${esc(p.ok ? (p.merchant || (p.type === 'ing' ? 'Ingreso' : 'Gasto')) : 'Alerta del banco')}</b><small>${p.ok && p.date ? fShort(parseYmd(p.date)) + ' · ' : ''}${p.ok ? (p.type === 'ing' ? 'Ingreso' : p.m === 'tarjeta' ? 'Tarjeta' : 'Débito') : esc(x.raw.slice(0, 50))}</small></span><span class="v">${p.ok ? money(p.a) : ''}</span><button class="btn sm" data-a="inbox-ok" data-id="${x.id}">Revisar</button><button class="chk" data-a="inbox-skip" data-id="${x.id}" aria-label="Descartar" style="margin-left:4px">✕</button></div>`; }).join('')}</div><p class="foot">Las trae el resumen de la mañana desde tu correo. Revisa la categoría y guárdala, o descártala si ya la registraste.</p>`;
}
function vInicio() {
  const pend = toSetAside(), tot = pend.reduce((a, t) => a + (+t.a || 0), 0), cs = cardSummary(), t0 = today();
  const ms = monthStats(new Date(t0.getFullYear(), t0.getMonth(), 1));
  let h = `<h1 class="lt-title">Finanzas</h1>`;
  h += `<div class="hero"><div class="lbl">Aparta hoy</div><div class="big ${tot ? '' : 'ok'}">${tot ? money(tot) : 'Todo apartado'}</div>
  <p>${tot ? `${pend.length} compra${pend.length > 1 ? 's' : ''} con tarjeta sin separar. Pásala${pend.length > 1 ? 's' : ''} hoy a tu bolsillo de ahorro, como si fuera débito.` : live('cards').length ? 'Cada compra con tarjeta ya tiene su plata separada.' : 'Agrega tu tarjeta de crédito en Tarjetas para empezar.'}</p>
  ${tot ? `<div class="acts"><button class="btn pri sm" data-a="aside-all">${ICON.check} Ya aparté todo</button></div>` : ''}</div>`;
  h += usdAlert();
  h += inboxSection();
  h += newBox();
  h += favSection();
  h += splitSection();
  if (pend.length) h += `<div class="sec">Por apartar<b>toca ✓ al separarla</b></div><div class="group">${pend.slice(0, 6).map(t => { const ct = catOf(t.c), cd = cardOf(t.k); return `<div class="row"><span class="ico" style="background:${catColor(t.c)}">${esc(ct.e)}</span><span class="t"><b>${esc(t.d || ct.n)}</b><small>${fShort(parseYmd(t.date))} · ${esc(cd ? cd.n : '')}${+t.q > 1 ? ' · ' + t.q + ' cuotas' : ''}</small></span><span class="v num">${money(t.a)}</span><button class="okbtn" data-a="aside" data-id="${t.id}" aria-label="Marcar como apartado">${ICON.check}</button></div>`; }).join('')}</div>${pend.length > 6 ? `<p class="foot">Y ${pend.length - 6} más.</p>` : ''}`;
  // próximos pagos
  const pays = [];
  cs.per.forEach(({cd, cur, list}) => {
    const due = list.filter(s => !s.paid && s.corte < t0);
    due.forEach(s => pays.push({cd, s, kind: 'due'}));
    const open = list.find(s => !s.paid && ymd(s.corte) === ymd(cur));
    if (open) pays.push({cd, s: open, kind: 'open'});
  });
  pays.sort((a, b) => a.s.pay - b.s.pay);
  if (pays.length) h += `<div class="sec">Próximos pagos de tarjeta</div><div class="group">${pays.slice(0, 4).map(({cd, s, kind}) => { const dl = daysTo(s.pay); return `<a class="row tap" href="#tarjetas" style="color:inherit;text-decoration:none"><span class="ico" style="background:var(--c1)">${ICON.card}</span><span class="t"><b>${esc(cd.n)}</b><small>${kind === 'due' ? 'Pagar antes del ' + fShort(s.pay) : 'Ciclo actual · corte ' + fShort(s.corte)}</small></span><span class="v num">${money(s.amt)}<small>${kind === 'due' ? (dl < 0 ? '<span class="tag b">vencido</span>' : dl <= 5 ? '<span class="tag w">en ' + dl + ' d</span>' : 'en ' + dl + ' días') : 'paga el ' + fShort(s.pay)}</small></span></a>`; }).join('')}</div>`;
  if (cs.future > 0) h += `<p class="foot">Además tienes ${money(cs.future)} en cuotas de meses futuros: plata de los próximos meses que ya gastaste.</p>`;
  // mes
  const inc0 = monthIncome(ms), disp = inc0 - ms.spent, p = ms.bud ? ms.spent / ms.bud : 0;
  h += `<div class="sec">${MESES[t0.getMonth()].replace(/^./, c => c.toUpperCase())}</div><div class="group"><div class="row" style="padding:14px 16px">${ms.bud ? ring(p, p > 1) : ''}<span class="t">${inc0
    ? `<small>Disponible</small><b class="num ${disp < 0 ? 'neg' : ''}" style="font-size:26px;font-weight:700">${money(disp)}</b><small>Ingreso ${money(inc0)} · gastado ${money(ms.spent)}</small>`
    : `<small>Gastado</small><b class="num" style="font-size:26px;font-weight:700">${money(ms.spent)}</b><small>Escribe tu ingreso en Presupuesto para ver lo disponible</small>`}</span></div>${ms.bud ? `<div class="row"><span class="t"><b>Presupuesto</b><small>${ms.bud - ms.spent >= 0 ? 'Quedan ' + money(ms.bud - ms.spent) + ' de ' + money(ms.bud) : 'Te pasaste ' + money(ms.spent - ms.bud)}</small></span></div>` : ''}</div>`;
  const rec = live('tx').sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);
  const br = S.brief;
  if (br && br.body) h += `<div class="sec">Resumen ${br.day === ymd(today()) ? 'de hoy' : 'del ' + fShort(parseYmd(br.day))}<a class="link" href="#movimientos">Movimientos</a></div><div class="group plain brief">${briefHtml(br.body)}</div>`;
  else h += `<div class="sec">Recientes <a class="link" href="#movimientos">Ver todo</a></div><div class="group">${rec.length ? rec.map(t => txRow(t, {date: true})).join('') : '<div class="empty">Aún no hay movimientos. Toca + arriba para registrar el primero.</div>'}</div>`;
  return h;
}

/* ---------- vista: Movimientos ---------- */
function vMov() {
  const ms = monthStats(month), byDay = {};
  ms.txs.sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0)).forEach(t => (byDay[t.date] = byDay[t.date] || []).push(t));
  let h = `<h1 class="lt-title">Movimientos</h1>${mbar()}`;
  h += `<div class="kpis"><div class="kpi glass"><span>Gastos</span><b class="num">${money(ms.spent)}</b></div><div class="kpi glass"><span>Ingresos</span><b class="num inc">${money(ms.income)}</b></div></div>`;
  h += newBox();
  const days = Object.keys(byDay);
  if (!days.length) h += `<div class="group" style="margin-top:20px"><div class="empty">Sin movimientos en ${MESES[month.getMonth()]}.</div></div>`;
  days.forEach(d => { const arr = byDay[d], s = arr.filter(t => t.type !== 'ing' && !t.fav).reduce((a, t) => a + (+t.a || 0), 0); h += `<div class="sec">${fDay(parseYmd(d))}<b class="num">${s ? money(s) : ''}</b></div><div class="group">${arr.map(t => txRow(t, {swipe: true})).join('')}</div>`; });
  if (days.length) h += `<p class="foot">Desliza a la izquierda para borrar. Toca para editar.</p>`;
  return h;
}

/* ---------- vista: Tarjetas ---------- */
function vTarjetas() {
  const cs = cardSummary(), t0 = today();
  let h = `<h1 class="lt-title">Tarjetas</h1>`;
  h += `<div class="kpis"><div class="kpi glass"><span>Debes (sin pagar)</span><b class="num">${money(cs.closed + cs.open)}</b><small>cortes cerrados + ciclo actual</small></div><div class="kpi glass"><span>Cuotas futuras</span><b class="num" style="${cs.future ? 'color:var(--warn)' : ''}">${money(cs.future)}</b><small>meses que vienen</small></div></div>`;
  if (!cs.per.length) h += `<div class="sec">Tus tarjetas</div><div class="group"><div class="empty">Agrega tu tarjeta de crédito con su día de corte, su día de pago y los últimos 4 dígitos (sirven para reconocer los mensajes del banco).</div></div>`;
  cs.per.forEach(({cd, cur, list}) => {
    const pend = list.filter(s => !s.paid), paid = list.filter(s => s.paid).slice(-3);
    h += `<div class="sec">${esc(cd.n)}<button class="link" data-a="card-edit" data-id="${cd.id}">Editar</button></div>`;
    h += `<div class="ccard"><span class="chip"></span><span class="n">${esc(cd.n)}</span><span class="l4">•••• ${esc(cd.last4 || '····')}</span><span class="dd"><span>Corte<b>día ${esc(cd.corte)}</b></span><span>Pago<b>día ${esc(cd.pago)}</b></span></span></div>`;
    const rem = Math.max(1, (+cd.corte || 1) - 2);
    h += `<div class="hint" style="margin-top:12px">Si compras hoy, entra al corte del <b>${fShort(cur)}</b> y lo pagas el <b>${fShort(payOf(cd, cur))}</b>.${+cd.tasa ? ` Tasa ${String(cd.tasa).replace('.', ',')}% mensual.` : ''}<br><a class="link" href="ics/usd-dia-${rem}.ics">Recordatorio mensual (día ${rem}): pasar a 1 cuota las compras en dólares</a></div>`;
    h += `<div class="group">${pend.length ? pend.map(s => { const tg = s.corte < t0 ? (s.pay < t0 ? '<span class="tag b">vencido</span>' : '<span class="tag w">cerrado</span>') : ymd(s.corte) === ymd(cur) ? '<span class="tag">ciclo actual</span>' : '<span class="tag">cuotas futuras</span>'; return `<div class="row"><span class="t"><b class="num">${money(s.amt)} ${tg}</b><small>Corte ${fShort(s.corte)} · pagar antes del ${fShort(s.pay)}</small></span><button class="btn sm" data-a="stmt-paid" data-id="${cd.id}" data-s="${s.key}">Pagado</button></div>`; }).join('') : '<div class="empty">Nada pendiente con esta tarjeta.</div>'}</div>`;
    if (paid.length) h += `<p class="foot">Pagados: ${paid.map(s => fShort(s.corte) + ' ' + money(s.amt)).join(' · ')} · <button class="link" data-a="stmt-undo" data-id="${cd.id}" data-s="${paid[paid.length - 1].key}">Deshacer último</button></p>`;
  });
  h += `<div style="margin-top:22px"><button class="btn full" data-a="card-new">Añadir tarjeta</button></div>`;
  h += `<p class="foot">Regla: cada compra con tarjeta se aparta el mismo día. Así el pago nunca sale del sueldo del mes siguiente.</p>`;
  return h;
}

/* ---------- vista: Presupuesto (sobres, idea tomada de Actual Budget) ---------- */
function vPres() {
  const ms = monthStats(month), inc = +settings().income || 0, cats = live('cats').sort((a, b) => (a.o || 0) - (b.o || 0));
  const income = monthIncome(ms), toAssign = income - ms.bud, disp = income - ms.spent;
  let h = `<h1 class="lt-title">Presupuesto</h1>${mbar()}`;
  h += `<div class="hero" style="padding:16px 20px"><div class="lbl">Disponible</div><div class="big num" style="font-size:36px;${disp < 0 ? 'color:var(--bad)' : ''}">${income ? money(disp) : '—'}</div><p>${income ? `Ingreso ${money(income)} − gastado ${money(ms.spent)}` : 'Escribe tu ingreso mensual abajo.'}</p>
  ${income ? `<p style="margin-top:10px">Por asignar: <b class="num" style="color:${toAssign < 0 ? 'var(--bad)' : 'var(--ink)'}">${money(toAssign)}</b> · ${toAssign > 0 ? 'dale un destino a cada peso (ahorro, inversión o una categoría).' : toAssign < 0 ? 'asignaste más de lo que ganas.' : 'cada peso tiene destino.'}</p>` : ''}</div>`;
  const parts = cats.map(c => ({n: c.n, col: catColor(c.id), v: ms.byCat[c.id] || 0, b: +c.b || 0}));
  h += `<div class="sec">Gastado vs presupuestado</div><div class="group"><div class="pies"><div><p>Gastado</p>${pie(parts.map(x => ({v: x.v, col: x.col})), 'gastado')}</div><div><p>Presupuestado</p>${pie(parts.map(x => ({v: x.b, col: x.col})), 'asignado')}</div></div><div class="legend">${parts.filter(x => x.v || x.b).map(x => `<span><i style="background:${x.col}"></i>${esc(x.n)}</span>`).join('') || 'Registra gastos y asigna presupuesto para ver las gráficas.'}</div></div>`;
  h += `<div class="sec">Ingreso mensual</div><div class="group plain"><div class="field"><label>Ingreso</label><input inputmode="numeric" data-set="income" value="${groupDigits(inc)}" placeholder="0"></div></div>`;
  h += `<div class="sec">Sobres<b>gastado / asignado</b></div><div class="group">`;
  cats.forEach(c => { const sp = ms.byCat[c.id] || 0, b = +c.b || 0, over = b && sp > b; h += `<div class="row" style="flex-wrap:wrap"><span class="ico" style="background:${catColor(c.id)}">${esc(c.e)}</span><span class="t"><b>${esc(c.n)}</b><small class="num">${money(sp)}${b ? (over ? ' · te pasaste ' + money(sp - b) : ' · quedan ' + money(b - sp)) : ''}</small></span><input class="num" inputmode="numeric" data-bud="${c.id}" value="${groupDigits(b)}" placeholder="Asignar" style="width:7.5em;text-align:right;background:var(--field);border:0;border-radius:10px;height:36px;padding:0 10px;outline:0;font-size:16px">${b ? `<div class="prog ${over ? 'over' : ''}" style="flex-basis:100%;margin-left:44px"><i style="width:${Math.min(100, sp * 100 / b)}%"></i></div>` : ''}</div>`; });
  h += `</div>`;
  const other = Object.keys(ms.byCat).filter(id => !cats.some(c => c.id === id)).reduce((a, id) => a + ms.byCat[id], 0);
  if (other) h += `<p class="foot">${money(other)} en categorías borradas.</p>`;
  const byWith = {}; live('tx').forEach(t => { if (t.type === 'ing' || t.fav || t.src === 'inicial' || !t.with || String(t.date).slice(0, 7) !== ymd(month).slice(0, 7)) return; byWith[t.with] = (byWith[t.with] || 0) + myShare(t); });
  if (Object.keys(byWith).length) {
    byWith[''] = Math.max(0, ms.spent - Object.values(byWith).reduce((a, v) => a + v, 0));
    const wc = {'': '#8a9a90', novia: '#c0566a', amigos: '#c0904a', familia: '#3d7a9a'}, ws = WITH.filter(w => byWith[w.id] > 0);
    h += `<div class="sec">Con quién gastas este mes</div><div class="group"><div class="pies" style="grid-template-columns:1fr"><div style="max-width:200px;margin:0 auto;width:100%">${pie(ws.map(w => ({v: byWith[w.id], col: wc[w.id]})), 'con quién')}</div></div>${ws.map(w => `<div class="row"><span class="ico" style="background:${wc[w.id]}">${w.e}</span><span class="t"><b>${w.n}</b><small>${ms.spent ? Math.round(byWith[w.id] / ms.spent * 100) + '% de lo gastado' : ''}</small></span><span class="v num">${money(byWith[w.id])}</span></div>`).join('')}</div><p class="foot">"Solo" incluye todo lo que no marcaste con alguien.</p>`;
  }
  h += `<p class="foot">Guía sencilla: 50% necesidades, 30% gustos, 20% ahorro e inversión. Págate primero: separa el ahorro apenas recibes el sueldo.</p>`;
  return h;
}

/* ---------- vista: Ajustes ---------- */
function vAjustes() {
  const st = settings(), base = location.origin + location.pathname;
  let h = `<h1 class="lt-title">Ajustes</h1>`;
  const pal = palette();
  h += `<div class="sec">Apariencia</div><div class="group plain"><div class="pals">${PALETTES.map(p => `<button class="${p.id === pal.id ? 'on' : ''}" data-a="palette" data-v="${p.id}" aria-label="${p.n}" style="background:linear-gradient(135deg,${p.c[2]},${p.c[0]} 55%,${p.c[3]})">${ICON.check}</button>`).join('')}</div><div class="pal-name">${pal.n}</div><div style="padding:0 12px 8px"><div class="seg">${[['auto', 'Automático'], ['dark', 'Oscuro'], ['light', 'Claro']].map(([v, n]) => `<button class="${(st.theme || 'auto') === v ? 'on' : ''}" data-a="theme" data-v="${v}">${n}</button>`).join('')}</div></div></div>`;
  h += `<div class="sec">General</div><div class="group plain"><div class="field"><label>Moneda</label><select data-set="cur">${['COP', 'USD', 'EUR', 'MXN'].map(c => `<option ${st.cur === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div><button class="row tap" data-a="cats"><span class="t"><b>Categorías</b></span><span class="v" style="color:var(--mute)">${live('cats').length}</span>${ICON.chev}</button></div>`;
  const tr = trmInfo();
  h += `<div class="sec">Compras en dólares</div><div class="group plain"><div class="field"><label>TRM</label><input data-trm="v" inputmode="decimal" value="${esc(String(Math.round(tr.v * 100) / 100).replace('.', ','))}"></div><div class="field"><label>Margen %</label><input data-trm="m" inputmode="decimal" value="${esc(String(trmMargin()).replace('.', ','))}"></div></div><p class="foot">${tr.auto ? 'TRM oficial del ' + fShort(parseYmd(tr.date)) + ', se actualiza sola.' : settings().trmManual ? 'TRM escrita por ti. Bórrala para que vuelva a actualizarse sola.' : 'TRM aproximada; se actualiza sola cuando haya internet.'} El margen cubre la diferencia del banco y el 4x1000: con ${trmMargin()}%, US$ 10 ≈ ${money(usdToCop(10))}.</p>`;
  h += `<div class="sec">Datos</div><div class="group plain"><button class="row tap" data-a="backup"><span class="t"><b>Exportar respaldo</b><small>Archivo con todos tus datos</small></span>${ICON.chev}</button><button class="row tap" data-a="restore"><span class="t"><b>Restaurar respaldo</b></span>${ICON.chev}</button></div>`;
  const ss = Sync.session;
  h += `<div class="sec">Nube</div><div class="group plain">${ss ? `<div class="row"><span class="t"><b>${esc(ss.email || 'Conectada')}</b><small>${Sync.status ? 'Error: ' + esc(Sync.status) : Sync.lastOk ? 'Sincronizado ' + new Date(Sync.lastOk).toLocaleString('es-CO', {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}) : 'Sin sincronizar aún'}</small></span></div><button class="row tap" data-a="sync-now"><span class="t"><b>Sincronizar ahora</b></span>${ICON.chev}</button><button class="row tap" data-a="sync-out"><span class="t"><b style="color:var(--red,#c0392b)">Cerrar sesión</b></span></button>` : `<button class="row tap" data-a="sync-login"><span class="t"><b>Activar copia en la nube</b><small>Tus datos a salvo y las alertas del banco por confirmar</small></span>${ICON.chev}</button>`}</div>`;
  h += `<p class="foot">${ss ? 'Tus datos se guardan en este iPhone y en tu nube privada (Supabase). Si cambias de celular, entra con el mismo correo y vuelven.' : `Tus datos viven solo en este iPhone${idb ? '' : ' (modo de respaldo: almacenamiento local)'}. Activa la nube o exporta un respaldo de vez en cuando.`}</p>`;
  h += `<div class="sec">Soporte</div><div class="group plain"><button class="row tap" data-a="diag"><span class="t"><b>Diagnóstico de pantalla</b><small>Medidas para corregir las barras</small></span>${ICON.chev}</button></div>`;
  h += `<p class="foot" style="text-align:center;margin-top:24px">Finanzas ${VERSION} · ${esc(base.replace(/^https?:\/\//, ''))}</p>`;
  return h;
}

/* ---------- hoja inferior ---------- */
let sheetClose = null;
function openSheet(html, onClose) {
  $('#sheetBody').innerHTML = html; $('#sheetBody').scrollTop = 0;
  const w = $('#sheetWrap'); w.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(() => w.classList.add('on'));
  sheetClose = onClose || null;
}
function closeSheet() {
  const w = $('#sheetWrap'); w.classList.remove('on'); w.setAttribute('aria-hidden', 'true');
  document.activeElement && document.activeElement.blur();
  const f = sheetClose; sheetClose = null; f && f();
}
$('#scrim').addEventListener('click', closeSheet);
(() => { // arrastrar para cerrar
  const sh = $('#sheet'); let y0 = null, dy = 0;
  sh.addEventListener('touchstart', e => { const inHead = e.target.closest('.grab,.sh-head'); if (!inHead && $('#sheetBody').scrollTop > 0) return; if (!inHead && !e.target.closest('.grab')) { if (e.target.closest('input,textarea,select,button')) return; } y0 = e.touches[0].clientY; dy = 0; }, {passive: true});
  sh.addEventListener('touchmove', e => { if (y0 == null) return; dy = e.touches[0].clientY - y0; if (dy > 0) { sh.classList.add('drag'); sh.style.transform = `translateY(${dy}px)`; } }, {passive: true});
  sh.addEventListener('touchend', () => { if (y0 == null) return; sh.classList.remove('drag'); sh.style.transform = ''; if (dy > 110) closeSheet(); y0 = null; });
})();

/* teclado: la hoja sube por encima del teclado y el campo enfocado queda a la vista */
(() => {
  const vv = window.visualViewport, root = document.documentElement;
  if (!vv) return;
  const kb = () => { const k = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)); root.style.setProperty('--kb', (k > 80 ? k : 0) + 'px'); root.classList.toggle('kbon', k > 80); };
  vv.addEventListener('resize', kb); vv.addEventListener('scroll', kb);
  document.addEventListener('focusin', e => {
    const el = e.target, body = $('#sheetBody');
    if (!el.matches('input,textarea,select') || !body.contains(el)) return;
    setTimeout(() => { kb(); const r = el.getBoundingClientRect(), br = body.getBoundingClientRect(); if (r.bottom > br.bottom - 20 || r.top < br.top + 60) body.scrollTop += r.top - br.top - br.height / 3; }, 350);
  });
  document.addEventListener('focusout', () => setTimeout(kb, 100));
})();

/* ---------- formulario de movimiento ---------- */
let draft = null;
const WITH = [{id: '', n: 'Solo', e: '🙋'}, {id: 'novia', n: 'Novia', e: '❤️'}, {id: 'amigos', n: 'Amigos', e: '🍻'}, {id: 'familia', n: 'Familia', e: '🏡'}];
function newDraft(p = {}) {
  const cards = live('cards');
  return Object.assign({id: null, type: 'exp', a: 0, c: guessCat(''), m: 'tarjeta', k: cards[0] ? cards[0].id : '', q: 1, date: ymd(today()), d: '', src: 'manual', raw: '', cur: 'COP', usd: 0, si: false, split: false, mine: 0, ppl: 0, reimb: '', with: '', fav: false, who: (S.meta.settings && S.meta.settings.favWho) || 'Papás'}, p);
}
function txHint() {
  const d = draft;
  if (d.type === 'ing') { const sp = d.reimb && S.tx.find(t => t.id === d.reimb); return sp ? `<div class="hint">Pago de <b>${esc(sp.d || 'gasto compartido')}</b>: no cuenta como ingreso. Pásalo al bolsillo donde apartaste la tarjeta.</div>` : ''; }
  if (d.fav) {
    const due = favDue({date: d.date || ymd(today()), m: d.m, k: d.k}), cd = d.m === 'tarjeta' && cardOf(d.k);
    return `<div class="hint"><b>No lo apartes.</b> ${esc(d.who || 'Papás')} te lo devuelve${cd ? ' el día del pago de la tarjeta' : ''}: cobrar el ${fShort(due)}.${cd ? ' Cóbrales temprano ese día: si no llega a tiempo, el pago sale de tu plata.' : ''} No cuenta en tu presupuesto.</div>`;
  }
  if (d.m !== 'tarjeta') return d.split && d.a ? `<div class="hint">Al presupuesto solo va tu parte (${money(Math.min(d.a, d.mine || 0))}). Te deben ${money(Math.max(0, d.a - (d.mine || 0)))}.</div>` : '';
  const cd = cardOf(d.k);
  if (!cd) return `<div class="hint warn">Agrega tu tarjeta en Tarjetas para saber en qué corte cae esta compra.</div>`;
  const co = stmtOf(cd, parseYmd(d.date || ymd(today())));
  const q = Math.max(1, +d.q || 1), cuota = cuotaOf({a: d.a, q, si: d.si}, cd), total = cuota * q;
  let cuotasTxt = '';
  if (q > 1) cuotasTxt = d.si ? `<br>${q} cuotas sin intereses de ${money(cuota)}.` : +cd.tasa ? `<br>${q} cuotas de unos ${money(cuota)}: pagarás ${money(total)} en total, <b>${money(total - (d.a || 0))} de intereses</b> (tasa ${String(cd.tasa).replace('.', ',')}% mensual).` : `<br>${q} cuotas de ${money((d.a || 0) / q)} más intereses. Escribe la tasa de tu tarjeta en Tarjetas para calcularlos.`;
  const splitTxt = d.split && d.a ? `<br>Al presupuesto solo va tu parte (${money(Math.min(d.a, d.mine || 0))}). Te deben ${money(Math.max(0, d.a - (d.mine || 0)))}: cuando te transfieran, esa plata también va al bolsillo.` : '';
  const usdTxt = d.cur === 'USD' ? `<br><b>Compra en dólares:</b> muchos bancos la pasan solos a 36 cuotas. Cámbiala a 1 cuota en la app del banco antes del corte del ${fShort(co)}.` : '';
  return `<div class="hint"><b>Aparta ${d.a ? money(d.a) : 'el valor'} hoy.</b> Entra al corte del ${fShort(co)} y lo pagas el ${fShort(payOf(cd, co))}.${cuotasTxt}${splitTxt}${usdTxt}</div>`;
}
const usdLine = () => `≈ <b>${money(draft.a)}</b> · TRM ${money(trmInfo().v)} + ${trmMargin()}%`;
function txSheet() {
  const d = draft, cards = live('cards'), cats = live('cats').sort((a, b) => (a.o || 0) - (b.o || 0)), dup = d.src === 'sms' && !d.id && findDuplicate(d);
  const title = d.id ? 'Editar' : d.src === 'sms' ? 'Confirmar' : d.type === 'ing' ? 'Nuevo ingreso' : d.fav ? 'Nuevo favor' : 'Nuevo gasto';
  let h = `<div class="sh-head"><button class="l" data-a="sheet-close">Cancelar</button><b>${title}</b><button class="r" data-a="tx-save" id="txSave" ${d.a > 0 ? '' : 'disabled'}>${d.src === 'sms' && !d.id ? 'Guardar' : 'Listo'}</button></div>`;
  if (d.src === 'sms' && d.raw) h += `<div class="lbl2">Mensaje del banco</div><div class="sms">${esc(d.raw)}</div>`;
  if (dup) h += `<div class="hint warn">Ya tienes un movimiento igual el ${fShort(parseYmd(dup.date))} (${money(dup.a)}). Si es el mismo, toca Cancelar.</div>`;
  h += `<div class="seg">${[['exp', 'Gasto'], ['ing', 'Ingreso']].map(([v, n]) => `<button class="${d.type === v ? 'on' : ''}" data-a="f" data-f="type" data-v="${v}">${n}</button>`).join('')}</div>`;
  const usd = d.cur === 'USD';
  h += `<div class="amt"><span>${usd ? 'US$' : '$'}</span><input id="fa" inputmode="decimal" placeholder="0" value="${usd ? (d.usd ? String(d.usd).replace('.', ',') : '') : groupDigits(d.a)}" autocomplete="off" enterkeyhint="done"></div>`;
  if (d.type !== 'ing') h += `<div class="curbar"><div class="seg sm">${[['COP', 'Pesos'], ['USD', 'Dólares']].map(([v, n]) => `<button class="${d.cur === v ? 'on' : ''}" data-a="f" data-f="cur" data-v="${v}">${n}</button>`).join('')}</div><span id="usdConv">${usd ? usdLine() : ''}</span></div>`;
  if (d.type !== 'ing') h += `<div class="group plain glass" style="margin-top:4px"><div class="field"><label style="width:auto;flex:1">Es un favor <small style="color:var(--mute);font-size:13px">(me lo devuelven)</small></label><button class="switch ${d.fav ? 'on' : ''}" data-a="f" data-f="fav" data-v="${d.fav ? '' : '1'}" aria-label="Es un favor"><i></i></button></div>${d.fav ? `<div class="field"><label>¿Quién paga?</label><input id="fwho" value="${esc(d.who)}" placeholder="Papás" autocomplete="off"></div>` : ''}</div>`;
  if (d.type !== 'ing' && !d.fav) h += `<div class="group plain glass" style="margin-top:8px"><div class="field"><label style="width:auto;flex:1">Gasto compartido <small style="color:var(--mute);font-size:13px">(asado, cuentas)</small></label><button class="switch ${d.split ? 'on' : ''}" data-a="f" data-f="split" data-v="${d.split ? '' : '1'}" aria-label="Gasto compartido"><i></i></button></div>${d.split ? `<div class="field"><label>Entre cuántos</label><input id="fppl" inputmode="numeric" value="${d.ppl || ''}" placeholder="Ej. 5"></div><div class="field"><label>Mi parte</label><input id="fmine" inputmode="numeric" value="${groupDigits(d.mine)}" placeholder="0"></div>` : ''}</div>`;
  if (d.type === 'ing') { const ss = live('tx').filter(t => t.split && (owedOf(t) > 0 || t.id === d.reimb)); if (ss.length) h += `<div class="lbl2">¿Es el pago de un gasto compartido?</div><div class="chips"><button class="${!d.reimb ? 'on' : ''}" data-a="f" data-f="reimb" data-v="">No, es ingreso</button>${ss.map(t => `<button class="${d.reimb === t.id ? 'on' : ''}" data-a="f" data-f="reimb" data-v="${t.id}">${esc(t.d || 'Compartido')} · faltan ${money(owedOf(t))}</button>`).join('')}</div>`; }
  if (d.type !== 'ing') {
    if (!d.fav) h += `<div class="lbl2">Categoría</div><div class="chips">${cats.map(c => `<button class="${d.c === c.id ? 'on' : ''}" data-a="f" data-f="c" data-v="${c.id}">${esc(c.e)} ${esc(c.n)}</button>`).join('')}</div>`;
    if (!d.fav) h += `<div class="lbl2">¿Con quién?</div><div class="chips">${WITH.map(w => `<button class="${(d.with || '') === w.id ? 'on' : ''}" data-a="f" data-f="with" data-v="${w.id}">${w.e} ${w.n}</button>`).join('')}</div>`;

    h += `<div class="lbl2">Medio de pago</div><div class="seg">${Object.keys(METHODS).map(m => `<button class="${d.m === m ? 'on' : ''}" data-a="f" data-f="m" data-v="${m}">${METHODS_SHORT[m]}</button>`).join('')}</div>`;
    if (d.m === 'tarjeta') {
      if (cards.length > 1) h += `<div class="chips">${cards.map(c => `<button class="${d.k === c.id ? 'on' : ''}" data-a="f" data-f="k" data-v="${c.id}">${esc(c.n)}${c.last4 ? ' ··' + esc(c.last4) : ''}</button>`).join('')}</div>`;
      h += `<div class="group plain glass" style="margin-top:8px"><div class="field"><label>Cuotas</label><span style="flex:1"></span><div class="step"><button data-a="q" data-n="-1" aria-label="Menos cuotas">−</button><b>${d.q}</b><button data-a="q" data-n="1" aria-label="Más cuotas">+</button></div></div>${+d.q > 1 ? `<div class="field"><label style="width:auto;flex:1">Sin intereses</label><button class="switch ${d.si ? 'on' : ''}" data-a="f" data-f="si" data-v="${d.si ? '' : '1'}" aria-label="Sin intereses"><i></i></button></div>` : ''}</div>`;
    }
  }
  h += `<div id="txHint">${txHint()}</div>`;
  h += `<div class="group plain glass" style="margin-top:12px"><div class="field"><label>Descripción</label><input id="fd" value="${esc(d.d)}" placeholder="${d.type === 'ing' ? 'Sueldo, venta…' : 'Comercio o nota'}" autocomplete="off"></div><div class="field"><label>Fecha</label><input id="fdate" type="date" value="${esc(d.date)}"></div></div>`;
  if (d.id) h += `<div style="margin-top:18px"><button class="btn full danger" data-a="tx-del" data-id="${d.id}">Borrar movimiento</button></div>`;
  return h;
}
function openTx(p) { draft = newDraft(p); openSheet(txSheet(), () => { draft = null; }); fitAmt($('#fa')); if (!p || (!p.id && p.src !== 'sms')) setTimeout(() => { const i = $('#fa'); i && i.focus(); }, 380); }
function fitAmt(el) { if (el) el.style.width = Math.max(1, (el.value || el.placeholder).length) * 0.62 + 0.3 + 'em'; }
function refreshTxSheet() { const st = $('#sheetBody').scrollTop; $('#sheetBody').innerHTML = txSheet(); $('#sheetBody').scrollTop = st; fitAmt($('#fa')); }
async function saveTx() {
  const d = draft; if (!d || !(d.a > 0)) return;
  const prev = d.id && S.tx.find(t => t.id === d.id);
  const t = Object.assign({}, prev || {}, {with: d.type === 'ing' || d.fav ? '' : (d.with || ''), id: d.id || uid(), type: d.type, a: Math.round(d.a * 100) / 100, c: d.type === 'ing' ? 'ing' : d.c, m: d.type === 'ing' ? 'transferencia' : d.m, k: d.type !== 'ing' && d.m === 'tarjeta' ? d.k : '', q: d.type !== 'ing' && d.m === 'tarjeta' ? Math.max(1, +d.q || 1) : 1, date: d.date || ymd(today()), d: (d.d || '').trim(), src: prev ? prev.src : d.src, raw: prev ? prev.raw : d.raw, usd: d.cur === 'USD' ? d.usd : 0, trm: d.cur === 'USD' ? Math.round(trmEff()) : 0, si: !!d.si, split: d.type !== 'ing' && !d.fav && !!d.split && (d.mine || 0) < d.a, mine: d.split ? Math.max(0, d.mine || 0) : 0, ppl: d.split ? d.ppl || 0 : 0, reimb: d.type === 'ing' ? d.reimb || '' : '', fav: d.type !== 'ing' && !!d.fav, who: d.fav ? ((d.who || '').trim() || 'Papás') : ''});
  if (!t.fav) t.cobrado = false;
  if (t.fav && t.who) await setMeta('settings', Object.assign({}, settings(), {favWho: t.who}));
  if (!prev) { t.createdAt = Date.now(); t.aside = false; }
  if (t.m !== 'tarjeta') t.aside = false;
  await put('tx', t);
  if (inboxOpen && !prev) { Sync.inboxDone(inboxOpen); inboxOpen = null; }
  if (t.d && t.type !== 'ing') { const key = normMerchant(t.d); if (key) { const map = Object.assign({}, (S.meta.merch && S.meta.merch.map) || {}); map[key] = t.c; await setMeta('merch', {map}); } }
  closeSheet(); render();
  if (!prev && t.reimb) toast(`Registrado como pago de ${(S.tx.find(x => x.id === t.reimb) || {}).d || 'gasto compartido'}`);
  else if (!prev && t.fav) toast(`Favor guardado · cobrar el ${fShort(favDue(t))}`);
  else if (!prev && t.m === 'tarjeta' && t.type !== 'ing') { const cd = cardOf(t.k); const co = cd && stmtOf(cd, parseYmd(t.date)); toast(`Aparta ${money(t.a)} hoy${cd ? ' · pagas el ' + fShort(payOf(cd, co)) : ''}`); }
  else toast(prev ? 'Cambios guardados' : 'Guardado');
}

function loginSheet() {
  return `<div class="sh-head"><button class="l" data-a="sheet-close">Cancelar</button><b>Nube</b><span></span></div>
  <p class="foot" style="margin:0 4px 12px">Crea tu cuenta una sola vez con tu correo y una contraseña. Después solo tocas Entrar.</p>
  <div class="group plain"><div class="field"><label>Correo</label><input id="lemail" type="email" autocomplete="username" autocapitalize="off" inputmode="email"></div><div class="field"><label>Contraseña</label><input id="lpass" type="password" autocomplete="current-password"></div></div>
  <div class="acts" style="display:flex;gap:8px;margin:12px 0"><button class="btn pri" style="flex:1" data-a="login-go">Entrar</button><button class="btn" style="flex:1" data-a="signup-go">Crear cuenta</button></div>
  <p class="foot" id="lmsg"></p>`;
}

/* ---------- hoja de tarjeta ---------- */
function cuotaRow(c = {}) {
  return `<div class="cuorow"><input class="cq-d" value="${esc(c.d || '')}" placeholder="Qué compraste"><input class="cq-a num" inputmode="numeric" value="${groupDigits(c.cuota)}" placeholder="Cuota/mes"><input class="cq-n num" inputmode="numeric" value="${esc(c.n || '')}" placeholder="Faltan"><button class="link" data-a="cuo-del" aria-label="Quitar" style="color:var(--bad)">✕</button></div>`;
}
function cardSheet(cd) {
  const n = !cd; cd = cd || {id: uid(), n: 'Tarjeta ' + (live('cards').length + 1), corte: 15, pago: 5, last4: '', tasa: ''};
  const init = live('tx').filter(t => t.k === cd.id && t.src === 'inicial'), deuda = init.find(t => t.kind === 'deuda'), cuos = init.filter(t => t.kind === 'cuotas');
  return `<div class="sh-head"><button class="l" data-a="sheet-close">Cancelar</button><b>${n ? 'Nueva tarjeta' : 'Editar tarjeta'}</b><button class="r" data-a="card-save" data-id="${cd.id}">Listo</button></div>
  <div class="group plain glass" style="margin-top:8px"><div class="field"><label>Nombre</label><input id="cn" value="${esc(cd.n)}" placeholder="Visa Bancolombia"></div><div class="field"><label>Últimos 4</label><input id="cl" inputmode="numeric" maxlength="4" value="${esc(cd.last4 || '')}" placeholder="1234"></div><div class="field"><label>Día de corte</label><input id="cc" inputmode="numeric" value="${esc(cd.corte)}"></div><div class="field"><label>Día de pago</label><input id="cp" inputmode="numeric" value="${esc(cd.pago)}"></div><div class="field"><label>Tasa % mes</label><input id="ct" inputmode="decimal" value="${esc(String(cd.tasa || '').replace('.', ','))}" placeholder="Ej. 2,1"></div></div>
  <p class="foot">Los últimos 4 dígitos reconocen la tarjeta en los SMS. Corte, pago y tasa de interés mensual (M.V.) salen en tu extracto.</p>
  <div class="lbl2">Lo que ya debes</div>
  <div class="group plain glass"><div class="field"><label>Deuda actual</label><input id="cdeuda" inputmode="numeric" value="${groupDigits(deuda && deuda.a)}" placeholder="0"></div></div>
  <p class="foot">Lo que debes hoy en esta tarjeta sin contar las compras a cuotas de abajo.</p>
  <div class="lbl2">Compras a cuotas que ya tienes</div>
  <div id="cuoList">${cuos.map(t => cuotaRow({d: t.d, cuota: t.cuota || Math.round(t.a / (t.q || 1)), n: t.q})).join('')}</div>
  <button class="btn full" data-a="cuo-add" style="margin-top:8px">Añadir compra a cuotas</button>
  <p class="foot">Cuota/mes: lo que te cobran cada mes (con intereses). Faltan: cuántas cuotas te quedan, contando la de este mes. Esto no cuenta en el presupuesto ni en "Aparta hoy".</p>
  ${n ? '' : `<div style="margin-top:18px"><button class="btn full danger" data-a="card-del" data-id="${cd.id}">Borrar tarjeta</button></div>`}`;
}
/* fecha para la deuda que ya existe: si estás entre el corte y el pago, va al extracto ya cerrado; si no, al ciclo actual */
function openDebtDate(cd) {
  const t = today(), c = stmtOf(cd, t), prev = corteOn(cd, c.getFullYear(), c.getMonth() - 1);
  return prev < t && t <= payOf(cd, prev) ? ymd(prev) : ymd(t);
}

/* ---------- hoja de categorías ---------- */
let catPick = null;
function catsSheet() {
  const cats = live('cats').sort((a, b) => (a.o || 0) - (b.o || 0));
  return `<div class="sh-head"><span></span><b>Categorías</b><button class="r" data-a="sheet-close">Listo</button></div>
  <div class="group plain glass">${cats.map(c => `<div class="field"><button data-a="cat-col" data-id="${c.id}" aria-label="Color" style="flex:none;width:28px;height:28px;border-radius:50%;margin-right:6px;background:${catColor(c.id)};border:2px solid rgba(255,255,255,.7)"></button><input data-cat-e="${c.id}" value="${esc(c.e)}" style="flex:none;width:2.2em;text-align:center;font-size:22px" aria-label="Emoji"><input data-cat-n="${c.id}" value="${esc(c.n)}" style="text-align:left" aria-label="Nombre"><button class="link" data-a="cat-del" data-id="${c.id}" style="color:var(--bad)">Quitar</button></div>${catPick === c.id ? `<div class="swatches">${CAT_COLORS.map(col => `<button data-a="cat-setcol" data-id="${c.id}" data-v="${col}" style="background:${col}" class="${catColor(c.id) === col ? 'on' : ''}" aria-label="${col}"></button>`).join('')}</div>` : ''}`).join('')}</div>
  <div style="margin-top:12px"><button class="btn full" data-a="cat-add">Añadir categoría</button></div><p class="foot">Toca el círculo de color para cambiarlo. Quitar una categoría no borra los gastos que ya tiene.</p>`;
}

/* ---------- ayuda de mensajes ---------- */
function smsHelpSheet() {
  const base = location.origin + location.pathname;
  return `<div class="sh-head"><span></span><b>Mensajes del banco</b><button class="r" data-a="sheet-close">Listo</button></div>
  <div class="hint warn">Ninguna app web puede leer la app Mensajes del iPhone. El camino que sí funciona es un Atajo (app Atajos de Apple) que se activa cuando llega el SMS del banco y te pasa el texto. Tú siempre confirmas antes de guardar.</div>
  <div class="lbl2">Crear la automatización</div><div class="group plain glass"><ol class="steps">
  <li>Abre <b>Atajos</b> → pestaña <b>Automatización</b> → <b>+</b> → <b>Mensaje</b>.</li>
  <li>En <b>Remitente</b> elige el número o nombre de tu banco. En <b>El mensaje contiene</b> escribe <code>$</code> (o "Compra").</li>
  <li>Marca <b>Ejecutar inmediatamente</b> y toca <b>Siguiente</b> → <b>Nuevo atajo en blanco</b>.</li>
  <li>Añade la acción <b>Copiar al portapapeles</b> con la variable <b>Entrada del atajo</b> (el contenido del mensaje).</li>
  <li>Añade <b>Codificar URL</b> con esa misma Entrada del atajo.</li>
  <li>Añade <b>Abrir URL</b> con: <code>${esc(base)}?sms=</code> seguido de la variable <b>Texto codificado</b>.</li>
  </ol></div>
  <p class="foot">Cuando llega el mensaje, el Atajo abre Finanzas con el gasto leído y solo tocas Guardar. Si se abre en Safari en vez de la app, abre Finanzas desde la pantalla de inicio y toca <b>Pegar mensaje del banco</b>: el texto ya quedó copiado. El paso 4 está para eso.</p>`;
}
function smsTestSheet() {
  return `<div class="sh-head"><span></span><b>Probar mensaje</b><button class="r" data-a="sheet-close">Listo</button></div>
  <textarea class="txt" id="smsIn" placeholder="Pega aquí un SMS de tu banco"></textarea>
  <div style="margin-top:10px"><button class="btn pri full" data-a="sms-parse">Leer mensaje</button></div>
  <p class="foot">Se abre la pantalla de confirmación. No se guarda nada hasta que toques Guardar.</p>`;
}
function pasteSheet(msg) {
  return `<div class="sh-head"><button class="l" data-a="sheet-close">Cancelar</button><b>Pegar mensaje</b><span></span></div>
  ${msg ? `<p class="foot" style="margin:0 4px 8px">${esc(msg)}</p>` : ''}
  <textarea class="txt" id="smsIn" placeholder="Mantén presionado aquí y toca Pegar"></textarea>
  <div style="margin-top:10px"><button class="btn pri full" data-a="sms-parse">Continuar</button></div>
  <div style="margin-top:14px;text-align:center"><button class="link" data-a="sms-help">Registrar los SMS automáticamente</button></div>`;
}
function openSmsConfirm(text) {
  const p = parseSMS(text);
  if (!p.ok) { openSheet(pasteSheet('No encontré un valor en ese texto. Revisa que sea el mensaje del banco completo.')); const i = $('#smsIn'); if (i) i.value = text; return; }
  openTx({type: p.type, a: p.a, cur: p.cur || 'COP', usd: p.usd || 0, c: p.c, m: p.m, k: p.k || (live('cards')[0] || {}).id || '', date: p.date, d: p.merchant, src: 'sms', raw: p.raw});
}

/* ---------- respaldo / importación ---------- */
function importAgenda(txt) {
  const o = JSON.parse(txt);
  if (!o || typeof o !== 'object' || !o.cfg) throw new Error('formato');
  const cfg = o.cfg, now = Date.now(), cats = [], cards = [], txs = [], paid = Object.assign({}, paidMap());
  (cfg.cats || []).forEach((c, i) => { const ex = S.cats.find(x => x.id === c.id); cats.push(Object.assign({}, ex || {}, {id: c.id, n: c.n, b: +c.b || 0, e: (ex && ex.e) || (DEF_CATS.find(d => d.id === c.id) || {}).e || '🏷️', o: i, deleted: false})); });
  (cfg.cards || []).forEach(c => { const ex = S.cards.find(x => x.id === c.id); cards.push(Object.assign({}, ex || {}, {id: c.id, n: c.n, corte: +c.corte || 1, pago: +c.pago || 1, last4: (ex && ex.last4) || '', deleted: false})); Object.keys(c.paid || {}).forEach(k => { if (c.paid[k]) paid[c.id + '|' + k] = true; }); });
  for (const k in o) { if (!/^d-\d{4}-\d{2}-\d{2}$/.test(k)) continue; (o[k].exp || []).forEach((e, i) => { const m = ['efectivo', 'transferencia', 'tarjeta'].includes(e.m) ? e.m : 'efectivo'; txs.push({id: 'ag-' + k.slice(2) + '-' + i, type: 'exp', a: +e.a || 0, c: e.c || 'c7', m, k: m === 'tarjeta' ? e.k || '' : '', q: Math.max(1, +e.q || 1), date: k.slice(2), d: e.d || '', src: 'agenda', aside: true, createdAt: now}); }); }
  return {cats, cards, txs, paid, cur: cfg.cur, income: +cfg.income || 0};
}
function importSheet() {
  return `<div class="sh-head"><button class="l" data-a="sheet-close">Cancelar</button><b>Traer de la agenda</b><span></span></div>
  <div class="group plain glass"><ol class="steps"><li>Abre tu agenda → pestaña <b>Más</b> → <b>Respaldo</b> → <b>Copiar respaldo</b>.</li><li>Vuelve aquí, mantén presionado el cuadro y toca <b>Pegar</b>.</li></ol></div>
  <textarea class="txt" id="impIn" style="margin-top:12px" placeholder="Pega aquí el respaldo de la agenda"></textarea>
  <div style="margin-top:10px"><button class="btn pri full" data-a="import-go">Importar</button></div>
  <p class="foot">Trae tarjetas, categorías con su presupuesto, ingreso, moneda y todos los gastos. Si importas dos veces no se duplican. La agenda no cambia.</p>`;
}
function restoreSheet() {
  return `<div class="sh-head"><button class="l" data-a="sheet-close">Cancelar</button><b>Restaurar</b><span></span></div>
  <div class="hint warn">Esto reemplaza lo que haya con el mismo id. Lo demás se mantiene.</div>
  <label class="btn full" style="margin-top:6px">Elegir archivo de respaldo<input type="file" id="resFile" accept="application/json,.json" hidden></label>
  <div class="lbl2">O pega el texto</div><textarea class="txt" id="resIn"></textarea>
  <div style="margin-top:10px"><button class="btn pri full" data-a="restore-go">Restaurar</button></div>`;
}
async function restoreFrom(txt) {
  const o = JSON.parse(txt); if (!o || o.app !== 'finanzas') throw new Error('formato');
  for (const s of STORES) if (Array.isArray(o[s])) { o[s].forEach(x => { if (s === 'meta') S.meta[x.id] = x; else { const i = S[s].findIndex(y => y.id === x.id); if (i < 0) S[s].push(x); else S[s][i] = x; } }); await persist(s, o[s]); }
}
async function exportBackup() {
  const data = {app: 'finanzas', v: 1, at: new Date().toISOString(), tx: S.tx, cards: S.cards, cats: S.cats, meta: Object.values(S.meta).filter(m => m.id !== 'pending')};
  const txt = JSON.stringify(data), name = 'finanzas-respaldo-' + ymd(today()) + '.json';
  try { const f = new File([txt], name, {type: 'application/json'}); if (navigator.canShare && navigator.canShare({files: [f]})) { await navigator.share({files: [f], title: 'Respaldo Finanzas'}); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], {type: 'application/json'})); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/* ---------- toast ---------- */
let toastT = null, toastUndo = null;
function toast(msg, undo) {
  const el = $('#toast'); el.innerHTML = esc(msg) + (undo ? ' <button class="link" id="undoBtn" style="margin-left:10px;font-weight:600">Deshacer</button>' : '');
  el.style.pointerEvents = undo ? 'auto' : 'none'; toastUndo = undo || null;
  el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => { el.classList.remove('on'); el.style.pointerEvents = 'none'; toastUndo = null; }, undo ? 4500 : 2600);
}
$('#toast').addEventListener('click', e => { if (e.target.id === 'undoBtn' && toastUndo) { const f = toastUndo; toastUndo = null; $('#toast').classList.remove('on'); f(); } });

/* ---------- eventos ---------- */
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b) { document.querySelectorAll('.swipe.open').forEach(s => s.classList.remove('open')); return; }
  const a = b.dataset.a, id = b.dataset.id;
  if (b.closest('.swipe.open') && a === 'tx-edit') { b.closest('.swipe').classList.remove('open'); return; }
  switch (a) {
    case 'sheet-close': closeSheet(); break;
    case 'diag': {
      const pr = document.createElement('div'); pr.style.cssText = 'position:fixed;top:0;left:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);visibility:hidden'; document.body.appendChild(pr);
      const cs = getComputedStyle(pr), vv = window.visualViewport || {}, tb = $('#tabs').getBoundingClientRect(), nv = $('#nav').getBoundingClientRect(), ap = $('#app').getBoundingClientRect();
      const d = {v: VERSION, shell: SHELL, standalone: navigator.standalone, dm: matchMedia('(display-mode: standalone)').matches, inner: innerWidth + 'x' + innerHeight, screen: screen.width + 'x' + screen.height, client: document.documentElement.clientHeight, vv: Math.round(vv.height || 0) + ' @' + Math.round(vv.offsetTop || 0), safe: [cs.paddingTop, cs.paddingBottom].join(' / '), app: Math.round(ap.top) + '→' + Math.round(ap.bottom) + ' (appH ' + getComputedStyle(document.documentElement).getPropertyValue('--appH') + ')', nav: Math.round(nv.top) + '→' + Math.round(nv.bottom), tabs: Math.round(tb.top) + '→' + Math.round(tb.bottom), dpr: devicePixelRatio, ua: (navigator.userAgent.match(/OS [\d_]+/) || [''])[0]};
      pr.remove();
      openSheet(`<div class="sh-head"><span></span><b>Diagnóstico</b><button class="r" data-a="sheet-close">Listo</button></div><p class="foot" style="margin:0 4px 10px">Toma un pantallazo de esto y envíaselo a Claude.</p><div class="sms" style="font:14px/1.6 ui-monospace,monospace">${Object.entries(d).map(([k, v]) => esc(k + ': ' + v)).join('<br>')}</div>`);
      break;
    }
    case 'new': openTx(); break;
    case 'new-fav': openTx({fav: true}); break;
    case 'inbox-ok': { const x = S.inbox.find(i => i.id === id); if (x) { inboxOpen = x.id; openSmsConfirm(x.raw); const prevClose = sheetClose; sheetClose = () => { prevClose && prevClose(); setTimeout(() => { inboxOpen = null; }, 0); }; } break; }
    case 'inbox-skip': { await Sync.inboxDone(id); render(); toast('Descartada'); break; }
    case 'sync-now': { toast('Sincronizando…'); await Sync.run(); render(); toast(Sync.status ? 'No se pudo: ' + Sync.status : 'Listo, todo sincronizado'); break; }
    case 'sync-out': { Sync.signOut(); render(); toast('Sesión cerrada. Tus datos siguen en este iPhone.'); break; }
    case 'sync-login': openSheet(loginSheet()); break;
    case 'login-go': case 'signup-go': {
      const em = ($('#lemail').value || '').trim(), pw = $('#lpass').value || '', msg = $('#lmsg');
      if (!/.+@.+\..+/.test(em) || pw.length < 8) { msg.textContent = 'Escribe tu correo y una contraseña de mínimo 8 caracteres.'; break; }
      msg.textContent = 'Un momento…';
      try {
        if (a === 'signup-go') { const ok = await Sync.signUp(em, pw); if (!ok) { msg.innerHTML = '<b>Revisa tu correo</b> y toca el enlace de confirmación (se abre en Safari, no importa lo que muestre). Luego vuelve aquí y toca <b>Entrar</b>.'; break; } }
        else await Sync.signIn(em, pw);
        closeSheet(); toast('Nube activada. Subiendo tus datos…'); await Sync.run(); render(); toast(Sync.status ? 'No se pudo: ' + Sync.status : 'Listo, tus datos están en la nube');
      } catch (e) { msg.textContent = /confirm/i.test(e.message) ? 'Aún no confirmas el correo. Abre el enlace que te llegó y vuelve a tocar Entrar.' : /invalid/i.test(e.message) ? 'Correo o contraseña incorrectos.' : 'No se pudo: ' + e.message; }
      break; }
    case 'split-recv': { const t = S.tx.find(x => x.id === id); if (t) { const each = t.ppl > 1 ? Math.round((t.a - myShare(t)) / (t.ppl - 1)) : owedOf(t); openTx({type: 'ing', a: Math.min(each, owedOf(t)), reimb: t.id, d: 'Pago ' + (t.d || 'compartido')}); } break; }
    case 'fav-paid': { const t = S.tx.find(x => x.id === id); if (t) { t.cobrado = true; t.cobradoAt = ymd(today()); await put('tx', t); render(); toast(`Cobrado ${money(t.a)}`, async () => { t.cobrado = false; await put('tx', t); render(); }); } break; }
    case 'mo': month = new Date(month.getFullYear(), month.getMonth() + (+b.dataset.n), 1); render(); break;
    case 'tx-edit': { const t = S.tx.find(x => x.id === id); if (t) openTx({with: t.with || '', id: t.id, type: t.type || 'exp', a: t.a, c: t.c, m: t.m || 'efectivo', k: t.k || '', q: t.q || 1, date: t.date, d: t.d || '', src: t.src || 'manual', raw: t.raw || '', cur: t.usd ? 'USD' : 'COP', usd: t.usd || 0, si: !!t.si, split: !!t.split, mine: t.mine || 0, ppl: t.ppl || 0, reimb: t.reimb || '', fav: !!t.fav, who: t.who || 'Papás'}); break; }
    case 'tx-del': { const t = S.tx.find(x => x.id === id); if (!t) break; await remove('tx', id); if (draft) closeSheet(); render(); toast('Movimiento borrado', async () => { t.deleted = false; await put('tx', t); render(); }); break; }
    case 'tx-save': await saveTx(); break;
    case 'f': { const f = b.dataset.f, v = (f === 'fav' || f === 'si' || f === 'split') ? !!b.dataset.v : b.dataset.v; draft[f] = v; if (f === 'fav' && v) draft.split = false; if (f === 'split' && v && !draft.mine) { draft.ppl = draft.ppl || 0; } if (f === 'cur') { if (v === 'USD') { draft.usd = 0; draft.a = 0; draft.q = 1; } else { draft.usd = 0; } } if (f === 'c') draft.catTouched = true; if (f === 'type' && v === 'exp' && draft.c === 'ing') draft.c = guessCat(draft.d); if (f === 'm' && v === 'tarjeta' && !draft.k) draft.k = (live('cards')[0] || {}).id || ''; refreshTxSheet(); break; }
    case 'q': draft.q = Math.max(1, Math.min(48, (+draft.q || 1) + (+b.dataset.n))); refreshTxSheet(); break;
    case 'aside': { const t = S.tx.find(x => x.id === id); if (t) { t.aside = true; await put('tx', t); render(); toast('Listo, ' + money(t.a) + ' apartado', async () => { t.aside = false; await put('tx', t); render(); }); } break; }
    case 'aside-all': { const p = toSetAside(); p.forEach(t => t.aside = true); await putMany('tx', p); render(); toast('Todo apartado', async () => { p.forEach(t => t.aside = false); await putMany('tx', p); render(); }); break; }
    case 'stmt-paid': case 'stmt-undo': { const map = Object.assign({}, paidMap()), key = id + '|' + b.dataset.s; if (a === 'stmt-paid') map[key] = true; else delete map[key]; await setMeta('paid', {map}); render(); if (a === 'stmt-paid') toast('Extracto marcado como pagado'); break; }
    case 'card-new': openSheet(cardSheet(null)); break;
    case 'card-edit': openSheet(cardSheet(cardOf(id))); break;
    case 'card-save': {
      const ex = cardOf(id) || {id}, day = v => Math.max(1, Math.min(31, Math.round(+v) || 1)), num = v => parseAmount(String(v || '').replace(/\./g, ''));
      const cd = Object.assign({}, ex, {n: $('#cn').value.trim() || 'Tarjeta', last4: $('#cl').value.replace(/\D/g, '').slice(0, 4), corte: day($('#cc').value), pago: day($('#cp').value), tasa: parseFloat($('#ct').value.replace(',', '.')) || 0, deleted: false});
      await put('cards', cd);
      // saldos iniciales: se reemplazan por lo que quedó en la hoja
      const old = S.tx.filter(t => t.k === cd.id && t.src === 'inicial' && !t.deleted); old.forEach(t => t.deleted = true); if (old.length) await putMany('tx', old);
      const now = Date.now(), news = [], deuda = num($('#cdeuda').value);
      if (deuda > 0) news.push({id: uid(), type: 'exp', kind: 'deuda', a: deuda, c: 'c7', m: 'tarjeta', k: cd.id, q: 1, date: openDebtDate(cd), d: 'Deuda anterior', src: 'inicial', aside: true, si: true, createdAt: now});
      document.querySelectorAll('#cuoList .cuorow').forEach(r => { const cuota = num(r.querySelector('.cq-a').value), q = Math.max(1, Math.round(num(r.querySelector('.cq-n').value))); if (cuota > 0) news.push({id: uid(), type: 'exp', kind: 'cuotas', a: cuota * q, cuota, c: 'c7', m: 'tarjeta', k: cd.id, q, date: ymd(today()), d: r.querySelector('.cq-d').value.trim() || 'Compra a cuotas', src: 'inicial', aside: true, si: true, createdAt: now}); });
      if (news.length) await putMany('tx', news);
      closeSheet(); render(); break;
    }
    case 'cuo-add': $('#cuoList').insertAdjacentHTML('beforeend', cuotaRow()); $('#cuoList').lastElementChild.querySelector('input').focus(); break;
    case 'cuo-del': b.closest('.cuorow').remove(); break;
    case 'card-del': { const cd = cardOf(id); await remove('cards', id); closeSheet(); render(); toast('Tarjeta borrada', async () => { cd.deleted = false; await put('cards', cd); render(); }); break; }
    case 'palette': await setMeta('settings', Object.assign({}, settings(), {palette: b.dataset.v})); applyTheme(); render(); break;
    case 'theme': await setMeta('settings', Object.assign({}, settings(), {theme: b.dataset.v})); applyTheme(); render(); break;
    case 'cats': openSheet(catsSheet(), render); break;
    case 'cat-col': catPick = catPick === id ? null : id; $('#sheetBody').innerHTML = catsSheet(); break;
    case 'cat-setcol': { const c = S.cats.find(x => x.id === id); if (c) { await put('cats', Object.assign({}, c, {col: b.dataset.v})); catPick = null; $('#sheetBody').innerHTML = catsSheet(); } break; }
    case 'cat-add': { const used = live('cats').map(x => catColor(x.id)), c = {id: uid(), n: 'Nueva categoría', e: '🏷️', b: 0, o: S.cats.length, col: CAT_COLORS.find(x => !used.includes(x)) || CAT_COLORS[S.cats.length % CAT_COLORS.length]}; await put('cats', c); $('#sheetBody').innerHTML = catsSheet(); break; }
    case 'cat-del': if (live('cats').length > 1) { await remove('cats', id); $('#sheetBody').innerHTML = catsSheet(); } break;
    case 'paste': {
      let txt = '';
      try { if (navigator.clipboard && navigator.clipboard.readText) txt = await navigator.clipboard.readText(); } catch (err) { txt = ''; }
      if (txt && parseSMS(txt).ok) openSmsConfirm(txt); else openSheet(pasteSheet(txt ? 'Lo copiado no parece un mensaje de compra. Pégalo abajo si quieres revisarlo.' : ''));
      break;
    }
    case 'sms-help': openSheet(smsHelpSheet()); break;
    case 'sms-test': openSheet(smsTestSheet()); break;
    case 'sms-parse': { const v = ($('#smsIn') || {}).value || ''; if (v.trim()) openSmsConfirm(v); break; }
    case 'import-agenda': openSheet(importSheet()); break;
    case 'import-go': {
      try {
        const r = importAgenda($('#impIn').value);
        if (r.cats.length) await putMany('cats', r.cats);
        if (r.cards.length) await putMany('cards', r.cards);
        if (r.txs.length) await putMany('tx', r.txs);
        await setMeta('paid', {map: r.paid});
        await setMeta('settings', Object.assign({}, settings(), r.cur ? {cur: r.cur} : {}, r.income ? {income: r.income} : {}));
        closeSheet(); render(); toast(`Importados ${r.txs.length} gastos y ${r.cards.length} tarjeta${r.cards.length === 1 ? '' : 's'}`);
      } catch (err) { toast('Ese texto no es un respaldo de la agenda'); }
      break;
    }
    case 'backup': exportBackup(); break;
    case 'restore': openSheet(restoreSheet()); break;
    case 'restore-go': { try { await restoreFrom($('#resIn').value); closeSheet(); applyTheme(); render(); toast('Respaldo restaurado'); } catch (err) { toast('Ese texto no es un respaldo de Finanzas'); } break; }
  }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'fa' && draft) {
    const raw = el.value, hasDec = /,\d{0,2}$/.test(raw.replace(/\./g, ''));
    const digits = raw.replace(/[^\d,]/g, ''), [i, f] = digits.split(',');
    const n = parseFloat((i || '0') + (f ? '.' + f.slice(0, 2) : '')) || 0;
    if (draft.cur === 'USD') { draft.usd = n; draft.a = usdToCop(n); const u = $('#usdConv'); if (u) u.innerHTML = usdLine(); } else draft.a = n;
    el.value = (i ? (+i).toLocaleString('es-CO') : '') + (hasDec ? ',' + (f || '').slice(0, 2) : '');
    if (draft.split && draft.ppl > 0) { draft.mine = Math.round(draft.a / draft.ppl); const m = $('#fmine'); if (m) m.value = groupDigits(draft.mine); }
    fitAmt(el); $('#txSave').disabled = !(n > 0); $('#txHint').innerHTML = txHint();
  } else if ((el.id === 'fppl' || el.id === 'fmine') && draft) {
    if (el.id === 'fppl') { draft.ppl = Math.max(0, parseInt(el.value.replace(/\D/g, '')) || 0); if (draft.ppl > 0 && draft.a) { draft.mine = Math.round(draft.a / draft.ppl); const m = $('#fmine'); if (m) m.value = groupDigits(draft.mine); } }
    else { draft.mine = parseAmount(el.value.replace(/\./g, '')); el.value = groupDigits(draft.mine); }
    $('#txHint').innerHTML = txHint();
  } else if (el.id === 'fwho' && draft) { draft.who = el.value; $('#txHint').innerHTML = txHint(); }
  else if (el.id === 'fd' && draft) {
    draft.d = el.value;
    // sugerir categoría según el comercio, sin redibujar la hoja (no se pierde el foco ni el toque en Listo)
    if (!draft.id && draft.type !== 'ing' && !draft.catTouched) { const g = guessCat(el.value); if (g && g !== draft.c) { draft.c = g; document.querySelectorAll('[data-f="c"]').forEach(x => x.classList.toggle('on', x.dataset.v === g)); } }
  }
  else if (el.dataset.set === 'income' || el.dataset.bud) { const n = parseAmount(el.value.replace(/\./g, '')); el.value = groupDigits(n); }
});
document.addEventListener('change', async e => {
  const el = e.target;
  if (el.id === 'fdate' && draft) { draft.date = el.value || ymd(today()); $('#txHint').innerHTML = txHint(); }
  else if (el.dataset.set === 'cur') { await setMeta('settings', Object.assign({}, settings(), {cur: el.value})); render(); }
  else if (el.dataset.catN || el.dataset.catE) { const c = S.cats.find(x => x.id === (el.dataset.catN || el.dataset.catE)); if (c) { if (el.dataset.catN) c.n = el.value.trim() || c.n; else c.e = el.value.trim() || c.e; await put('cats', c); } }
  else if (el.id === 'resFile' && el.files[0]) { try { await restoreFrom(await el.files[0].text()); closeSheet(); applyTheme(); render(); toast('Respaldo restaurado'); } catch (err) { toast('Ese archivo no es un respaldo de Finanzas'); } }
});
/* ingreso y presupuestos: se guardan al salir del campo (en iPhone el evento change no llega si el valor se formatea mientras escribes) */
document.addEventListener('focusout', async e => {
  const el = e.target;
  if (el.dataset.set === 'income') { const n = parseAmount(el.value.replace(/\./g, '')); if (n !== (+settings().income || 0)) { await setMeta('settings', Object.assign({}, settings(), {income: n})); render(); } }
  else if (el.dataset.bud) { const c = S.cats.find(x => x.id === el.dataset.bud), n = parseAmount(el.value.replace(/\./g, '')); if (c && n !== (+c.b || 0)) { c.b = n; await put('cats', c); render(); } }
});
document.addEventListener('change', async e => {
  const el = e.target; if (!el.dataset.trm) return;
  const v = parseFloat(el.value.replace(/\./g, '').replace(',', '.'));
  if (el.dataset.trm === 'v') { if (v > 1000) { await setMeta('trm', {v, date: ymd(today()), auto: false}); await setMeta('settings', Object.assign({}, settings(), {trmManual: true})); } else { await setMeta('settings', Object.assign({}, settings(), {trmManual: false})); await setMeta('trm', {v: TRM_DEFAULT, date: '', auto: false}); refreshTRM(); } }
  else await setMeta('settings', Object.assign({}, settings(), {usdMargin: isNaN(v) ? 4 : Math.max(0, Math.min(20, v))}));
  render();
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.target.dataset.set === 'income' || e.target.dataset.bud)) e.target.blur(); if (e.key === 'Enter' && e.target.id === 'fa') e.target.blur(); if (e.key === 'Escape' && $('#sheetWrap').classList.contains('on')) closeSheet(); });

/* deslizar para borrar */
(() => {
  let sw = null, x0 = 0, y0 = 0, dx = 0, lock = null;
  document.addEventListener('touchstart', e => { const s = e.target.closest('.swipe'); document.querySelectorAll('.swipe.open').forEach(o => o !== s && o.classList.remove('open')); if (!s) return; sw = s; x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; lock = null; }, {passive: true});
  document.addEventListener('touchmove', e => {
    if (!sw) return; const mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0;
    if (lock === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) lock = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
    if (lock !== 'x') return;
    dx = mx + (sw.classList.contains('open') ? -88 : 0); const r = sw.querySelector('.row'); r.style.transition = 'none'; r.style.transform = `translateX(${Math.min(0, Math.max(-120, dx))}px)`;
  }, {passive: true});
  document.addEventListener('touchend', () => { if (!sw) return; const r = sw.querySelector('.row'); r.style.transition = ''; r.style.transform = ''; if (lock === 'x') sw.classList.toggle('open', dx < -44); sw = null; });
})();

$('#navR').addEventListener('click', () => openTx());
addEventListener('hashchange', route);

/* ---------- entrada por URL: ?sms=texto del mensaje (Atajos de iOS) ---------- */
async function handleIncoming() {
  const q = new URLSearchParams(location.search), sms = q.get('sms') || q.get('text');
  if (sms) { await setMeta('pending', {text: sms}); history.replaceState(null, '', location.pathname + location.hash); }
  const p = S.meta.pending;
  if (p && p.text) { await setMeta('pending', {text: ''}); openSmsConfirm(p.text); }
  else if (q.get('nuevo') != null) openTx();
}

/* ---------- arranque ---------- */
(async () => {
  await load();
  applyTheme();
  route();
  await handleIncoming();
  refreshTRM();
  Sync.run();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') Sync.run(); });
  addEventListener('online', () => Sync.run());
  if ('serviceWorker' in navigator && window.isSecureContext) {
    const had = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !reloaded && !$('#sheetWrap').classList.contains('on')) { reloaded = true; location.reload(); } });
    navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}).then(reg => {
      reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {});
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
})();
