export const CERT1 = 'THE UNDERSIGNED CERTIFY THAT THE ABOVE INFORMATION IS CORRECT AND ACCURATE';
export const CERT2 = 'THE HOD AND SHOP SUPERVISOR CONFIRM THAT THE ABOVE COUNT NUMBERS AGREE TO SYSTEM CAPTURED NUMBERS';
export const SIGNERS = [
  ['hod', 'H.O.D'],
  ['mgr', 'SHOP MGR/ SUPERVISOR'],
  ['rec', 'RECORDER'],
  ['chk', 'CHECKER']
];
export const EXAMPLE = [
  ['123456789', '999989', 'Example: Beef T-bone steak 1kg'],
  ['123456790', '999989', 'Example: Beef T-bone steak 1kg'],
  ['123456791', '999989', 'Example: Beef T-bone steak 1kg'],
  ['223344001', '999112', 'Example: Pork sausages 500g'],
  ['223344002', '999112', 'Example: Pork sausages 500g'],
  ['550010*', '999450', 'Example: Chicken braai pack (prefix rule)']
];

export const norm = s => String(s ?? '').replace(/[\x00-\x1f\x7f]+/g, '').trim().replace(/\s+/g, '');
export const pad = (n, w) => String(n).padStart(w, '0');
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;
};
export const fmtDate = s => {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (!y || !m || !d) return s;
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtTime = t =>
  new Date(t).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
export const num = n => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));
export const signed = x => (x == null ? '' : (x > 0 ? '+' : '') + num(x));
const CODE_COLLATOR = new Intl.Collator(undefined, { numeric: true });
export const byCode = (a, b) => CODE_COLLATOR.compare(String(a), String(b));
export const isYes = v => /^(y|yes|true|1|x|every)/i.test(String(v ?? '').trim());
// stores offered when starting a stock take (add more here)
export const STORES = ['TMM-POMONA'];
// starting locations per store; more can be added in the app (Serial list > Store locations)
export const DEFAULT_LOCATIONS = {
  'TMM-POMONA': [
    { code: '125', name: '' },
    { code: 'TMM-Pomona-Beef', name: '' }
  ]
};
export const locsFor = (state, store) => (state.locations && state.locations[store]) || [];
export function locLabel(state, store, code) {
  if (!code) return 'no location';
  const l = locsFor(state, store).find(x => x.code === code);
  return l && l.name ? `${l.name} (${code})` : code;
}
export const onLocList = (state, sh) => locsFor(state, sh.shop).some(l => l.code === sh.area);
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const ago = t => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

export function randCode(n = 3) {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < n; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

let uidN = 0;
export const makeUid = device => `${device}${Date.now().toString(36)}${(uidN++).toString(36)}${randCode(2)}`;

export const gkeyOf = (shop, date) => `${String(shop || '').trim().toLowerCase()}|${date || ''}`;
export const gkey = sh => gkeyOf(sh.shop, sh.date);

export function applyRows(s, rows, mode) {
  if (mode === 'replace') {
    s.mapping = {};
    s.prefixes = [];
    s.products = {};
    s.multi = {};
  }
  let n = 0;
  for (const r of rows) {
    const serial = norm(r[0]);
    const code = norm(r[1]);
    const desc = String(r[2] ?? '').trim();
    if (serial && code && isYes(r[3])) s.multi[serial] = true;
    if (!serial || !code) continue;
    if (serial.endsWith('*')) {
      const p = serial.slice(0, -1);
      if (!p) continue;
      s.prefixes = s.prefixes.filter(x => x.prefix !== p);
      s.prefixes.push({ prefix: p, code });
    } else {
      s.mapping[serial] = code;
    }
    if (desc || !(code in s.products)) s.products[code] = desc || s.products[code] || '';
    n++;
  }
  s.prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
  return n;
}

export function makeSheet(s, info) {
  s.seq += 1;
  const id = `ST-${s.device}-${pad(s.seq, 4)}`;
  const now = Date.now();
  const sh = {
    id,
    shop: info.shop,
    date: info.date,
    area: info.area || '',
    status: 'open',
    created: now,
    updated: now,
    mu: now,
    scans: [],
    manual: [],
    removed: [],
    signoff: { hod: '', mgr: '', rec: '', chk: '' },
    trail: [
      {
        t: now,
        msg: `Sheet created for ${info.shop || 'unnamed shop'}, stocktake date ${fmtDate(info.date)}${info.area ? ', count location ' + info.area : ''}`
      }
    ]
  };
  s.sheets[id] = sh;
  s.order.push(id);
  s.currentId = id;
  return sh;
}

export function freshState() {
  const s = {
    mapping: {},
    prefixes: [],
    products: {},
    multi: {},
    allowDup: false,
    sound: true,
    example: true,
    sheets: {},
    order: [],
    currentId: null,
    seq: 0,
    device: randCode(3),
    groupSystem: {}
  };
  applyRows(s, EXAMPLE, 'replace');
  return migrateState(s);
}

export function migrateState(raw) {
  const s = raw ? JSON.parse(JSON.stringify(raw)) : {};
  s.sheets = s.sheets || {};
  s.order = s.order || Object.keys(s.sheets);
  s.seq = s.seq || 0;
  s.device = s.device || randCode(3);
  s.groupSystem = s.groupSystem || {};
  s.devUid = s.devUid || randCode(16);
  s.sysMeta = s.sysMeta || {};
  s.sync = Object.assign({ seq: 0, listVer: 0, sent: {}, sysDirty: [], listOps: [], name: '' }, s.sync || {});
  s.mapping = s.mapping || {};
  s.prefixes = s.prefixes || [];
  s.products = s.products || {};
  s.multi = s.multi || {};
  if (!s.locations || !Object.keys(s.locations).length) {
    s.locations = JSON.parse(JSON.stringify(DEFAULT_LOCATIONS));
  }
  s.allowDup = !!s.allowDup;
  s.sound = s.sound !== false;

  if (Array.isArray(s.scans)) {
    if (s.scans.length) {
      const sh = makeSheet(s, { shop: s.loc || '', date: today(), area: '' });
      sh.scans = s.scans;
      sh.trail.push({ t: Date.now(), msg: `Moved ${s.scans.length} earlier scans onto this sheet` });
    }
    delete s.scans;
    delete s.loc;
  }

  Object.values(s.sheets).forEach(sh => {
    sh.scans = sh.scans || [];
    sh.manual = sh.manual || [];
    sh.trail = sh.trail || [];
    sh.area = sh.area || '';
    sh.signoff = Object.assign({ hod: '', mgr: '', rec: '', chk: '' }, sh.signoff || {});
    sh.removed = sh.removed || [];
    sh.mu = sh.mu || sh.created || 1;
    sh.scans.forEach((x, i) => { if (!x.id) x.id = `${sh.id}s${i}_${x.t}`; });
    sh.manual.forEach((x, i) => { if (!x.id) x.id = `${sh.id}m${i}_${x.t}`; });
    if (sh.system && Object.keys(sh.system).length) {
      const g = (s.groupSystem[gkey(sh)] = s.groupSystem[gkey(sh)] || {});
      Object.entries(sh.system).forEach(([c, q]) => {
        if (!(c in g)) g[c] = q;
      });
    }
    delete sh.system;
  });

  // Ensure s.order contains all sheet IDs without duplicates
  const seen = new Set();
  const cleanOrder = [];
  for (const id of [...s.order, ...Object.keys(s.sheets)]) {
    if (s.sheets[id] && !seen.has(id)) {
      seen.add(id);
      cleanOrder.push(id);
    }
  }
  s.order = cleanOrder;
  delete s.txtSep;
  return s;
}

export function allSheetsOf(state) {
  return state.order.map(id => state.sheets[id]).filter(Boolean);
}

export function groupOf(state, sh) {
  return allSheetsOf(state)
    .filter(s => gkey(s) === gkey(sh))
    .sort((a, b) => (a.created || 0) - (b.created || 0));
}

export function groupsOf(state) {
  const m = new Map();
  allSheetsOf(state).forEach(s => {
    const k = gkey(s);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(s);
  });
  return [...m.entries()]
    .map(([key, list]) => {
      list.sort((a, b) => (a.created || 0) - (b.created || 0));
      return {
        key,
        shop: list[0].shop,
        date: list[0].date,
        sheets: list,
        updated: Math.max(...list.map(s => s.updated || 0))
      };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.updated - a.updated);
}

const noCheckCache = new WeakMap();

function getNoCheckMap(mapping) {
  let cached = noCheckCache.get(mapping);
  if (cached) return cached;
  const m = new Map();
  for (const [serial, code] of Object.entries(mapping)) {
    if (/^\d{8}$|^\d{12}$|^\d{13}$/.test(serial)) {
      const k = serial.slice(0, -1);
      if (!m.has(k)) m.set(k, code);
      else if (m.get(k) !== code) m.set(k, null); // ambiguous
    }
  }
  noCheckCache.set(mapping, m);
  return m;
}

function eanCheckDigit(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    sum += Number(digits[i]) * ((digits.length - 1 - i) % 2 === 0 ? 3 : 1);
  }
  return String((10 - (sum % 10)) % 10);
}

export function lookupSerial(state, serial) {
  if (!serial) return null;
  if (state.mapping[serial]) return state.mapping[serial];
  // Strip optional AIM symbology prefix (e.g. ]E0, ]C0, ]A0) sent by some handheld scanners
  const cleaned = serial.replace(/^\][A-Za-z][0-9]/, '');
  if (cleaned !== serial && state.mapping[cleaned]) return state.mapping[cleaned];
  // Handle UPC-A (12-digit) <-> EAN-13 (leading-zero 13-digit) scanner conversion
  if (/^\d{13}$/.test(cleaned) && cleaned.startsWith('0') && state.mapping[cleaned.slice(1)]) {
    return state.mapping[cleaned.slice(1)];
  }
  if (/^\d{12}$/.test(cleaned) && state.mapping['0' + cleaned]) {
    return state.mapping['0' + cleaned];
  }
  // Handle handheld scanners (e.g. Datalogic Memor 10) with "Send Checksum" turned OFF
  if (/^\d{7}$|^\d{11}$|^\d{12}$/.test(cleaned)) {
    const withCheck = cleaned + eanCheckDigit(cleaned);
    if (state.mapping[withCheck]) return state.mapping[withCheck];
    const noCheck = getNoCheckMap(state.mapping).get(cleaned);
    if (noCheck) return noCheck;
  }
  for (const p of state.prefixes) {
    if (cleaned.startsWith(p.prefix)) return p.code;
  }
  return null;
}

export function validateCountQty(rawVal, state) {
  const s = norm(rawVal);
  const qty = parseFloat(s);
  if (!Number.isFinite(qty) || qty === 0) {
    return { ok: false, isBarcode: false, error: 'Enter a quantity other than 0.' };
  }
  const absDigits = s.replace(/^[+-]/, '');
  const isKnownBarcode = s.length >= 6 && state && lookupSerial(state, s);
  const isBarcodeLength = /^\d{7,}$/.test(absDigits) || Math.abs(qty) >= 1000000;
  if (isKnownBarcode || isBarcodeLength) {
    return {
      ok: false,
      isBarcode: true,
      error: 'That looks like a barcode, not a quantity. Enter the count quantity.'
    };
  }
  return { ok: true, qty };
}

export function isMultiSerial(state, serial) {
  if (state.multi[serial]) return true;
  return state.prefixes.some(p => state.multi[p.prefix + '*'] && serial.startsWith(p.prefix));
}

export function descOf(state, code, ctx) {
  if (state.products[code]) return state.products[code];
  const list = Array.isArray(ctx) ? ctx : ctx ? [ctx] : allSheetsOf(state);
  for (const sh of list) {
    const m = (sh.manual || []).find(x => x.code === code && x.desc);
    if (m) return m.desc;
  }
  return '';
}

export function aggregate(state, sheets, sys) {
  const m = {};
  const get = c => m[c] || (m[c] = { code: c, scanned: 0, manual: 0, per: {}, system: null });
  sheets.forEach(sh => {
    sh.scans.forEach(s => {
      if (!s.code) return;
      const l = get(s.code);
      l.scanned++;
      l.per[sh.id] = (l.per[sh.id] || 0) + 1;
    });
    sh.manual.forEach(x => {
      const l = get(x.code);
      l.manual += x.qty;
      l.per[sh.id] = (l.per[sh.id] || 0) + x.qty;
    });
  });
  if (sys) {
    Object.entries(sys).forEach(([c, q]) => {
      get(c).system = q;
    });
  }
  return Object.values(m)
    .map(l => {
      const counted = l.scanned + l.manual;
      return {
        ...l,
        desc: descOf(state, l.code, sheets),
        counted,
        variance: l.system == null ? null : counted - l.system
      };
    })
    .sort((a, b) => byCode(a.code, b.code));
}

export function linesOf(state, sh, showAll) {
  const g = groupOf(state, sh);
  const multi = g.length > 1;
  const sys = state.groupSystem[gkey(sh)] || {};
  let own = aggregate(state, [sh], multi ? null : sys);
  if (showAll) {
    const have = new Set(own.map(l => l.code));
    Object.keys(state.products).forEach(c => {
      if (have.has(c)) return;
      const system = !multi && c in sys ? sys[c] : null;
      own.push({
        code: c,
        desc: descOf(state, c, sh),
        scanned: 0,
        manual: 0,
        per: {},
        counted: 0,
        system,
        variance: system == null ? null : -system
      });
    });
    own.sort((a, b) => byCode(a.code, b.code));
  }
  if (multi) {
    const gm = {};
    aggregate(state, g, sys).forEach(l => { gm[l.code] = l; });
    own = own.map(l => {
      const G = gm[l.code];
      const system = G ? G.system : (l.code in sys ? sys[l.code] : null);
      const groupCounted = G ? G.counted : 0;
      return {
        ...l,
        groupCounted,
        system,
        variance: system == null ? null : groupCounted - system
      };
    });
  }
  return own;
}

export function totalsOf(ls) {
  const t = { scanned: 0, manual: 0, counted: 0, system: 0, variance: 0, hasSys: false };
  ls.forEach(l => {
    t.scanned += l.scanned;
    t.manual += l.manual;
    t.counted += l.counted;
    if (l.system != null) {
      t.system += l.system;
      t.hasSys = true;
    }
  });
  t.variance = t.counted - t.system;
  return t;
}

export const unitsOf = (state, sh) => totalsOf(aggregate(state, [sh], null)).counted;
export const countFor = (sh, code) =>
  sh.scans.reduce((n, x) => n + (x.code === code ? 1 : 0), 0) +
  sh.manual.reduce((n, x) => n + (x.code === code ? x.qty : 0), 0);

const sortedProductCache = new WeakMap();

function getSortedProductEntries(products) {
  let cached = sortedProductCache.get(products);
  if (cached) return cached;
  const codes = Object.keys(products).sort(byCode);
  cached = codes.map(code => {
    const desc = products[code] || '';
    return {
      code,
      codeLow: code.toLowerCase(),
      desc,
      descLow: desc.toLowerCase()
    };
  });
  sortedProductCache.set(products, cached);
  return cached;
}

export function searchProducts(state, q) {
  const t = String(q || '').trim();
  if (!t) return [];
  const out = [];
  const seen = new Set();
  const add = (code, desc, why) => {
    if (out.length < 8 && !seen.has(code)) {
      seen.add(code);
      out.push({ code, desc: desc ?? descOf(state, code), why });
    }
  };
  const s = norm(t);
  const low = t.toLowerCase();
  const slow = s.toLowerCase();
  const viaSerial = lookupSerial(state, s);
  if (viaSerial) add(viaSerial, descOf(state, viaSerial), `barcode ${s}`);
  if (Object.prototype.hasOwnProperty.call(state.products, s)) {
    add(s, state.products[s] || descOf(state, s), 'product code');
  }
  if (out.length >= 8) return out;
  const entries = getSortedProductEntries(state.products);
  for (let i = 0; i < entries.length && out.length < 8; i++) {
    const e = entries[i];
    if (e.codeLow.startsWith(slow)) add(e.code, e.desc, '');
  }
  for (let i = 0; i < entries.length && out.length < 8; i++) {
    const e = entries[i];
    if (e.descLow && e.descLow.includes(low)) add(e.code, e.desc, '');
  }
  return out;
}

// ---------- fuzzy description-to-code matching ----------
export const hasProduct = (state, c) => Object.prototype.hasOwnProperty.call(state.products, c);
export const looksWrong = (state, l) => l.manual !== 0 && (!hasProduct(state, l.code) || /[a-z]{3,}/.test(l.code));
export const looksWrongCode = (state, c) => !hasProduct(state, c) || /[a-z]{3,}/.test(c);
export const humanize = c =>
  String(c)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .replace(/&/g, ' & ')
    .replace(/\s+/g, ' ')
    .trim();

const mkey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function bigrams(t) {
  const m = new Map();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

function dice(a, b) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  A.forEach((n, g) => {
    const k = B.get(g);
    if (k) inter += Math.min(n, k);
  });
  return (2 * inter) / (a.length - 1 + b.length - 1);
}

export function badCodesOf(state, includeClosed) {
  const m = new Map();
  allSheetsOf(state).forEach(sh => {
    if (!includeClosed && sh.status !== 'open') return;
    sh.manual.forEach(x => {
      if (!looksWrongCode(state, x.code)) return;
      const e = m.get(x.code) || { code: x.code, lines: 0, units: 0, sheets: new Set(), closed: new Set() };
      e.lines++;
      e.units += x.qty;
      e.sheets.add(sh.id);
      if (sh.status !== 'open') e.closed.add(sh.id);
      m.set(x.code, e);
    });
  });
  return [...m.values()].sort((a, b) => a.code.localeCompare(b.code));
}

export function productIndexOf(state) {
  return Object.entries(state.products)
    .filter(([c, d]) => d && !/[a-z]{3,}/.test(c))
    .map(([c, d]) => ({ code: c, desc: d, key: mkey(d) }));
}

export function bestMatchFor(old, idx) {
  const k = mkey(old);
  const exact = idx.find(p => p.key === k);
  if (exact) return { p: exact, score: 1, kind: 'exact' };
  let best = null;
  idx.forEach(p => {
    const sc = dice(k, p.key);
    if (!best || sc > best.score) best = { p, score: sc };
  });
  return best && best.score >= 0.75 ? { ...best, kind: 'close' } : null;
}

// ---------- re-matching scans against current serial list ----------
export function rematchPreview(state, sheets) {
  let matched = 0;
  let moved = 0;
  let lost = 0;
  const affected = [];
  sheets.forEach(sh => {
    let a = 0;
    sh.scans.forEach(s => {
      const c = lookupSerial(state, s.serial);
      const old = s.code || null;
      if (c !== old) {
        a++;
        if (!old) matched++;
        else if (!c) lost++;
        else moved++;
      }
    });
    if (a) affected.push(sh);
  });
  return { matched, moved, lost, affected, total: matched + moved + lost };
}

export function rematchSheets(state, sheets) {
  const r = rematchPreview(state, sheets);
  const now = Date.now();
  r.affected.forEach(sh => {
    let m = 0;
    let mv = 0;
    let l = 0;
    sh.scans.forEach(s => {
      const c = lookupSerial(state, s.serial);
      const old = s.code || null;
      if (c !== old) {
        if (!old) m++;
        else if (!c) l++;
        else mv++;
        s.code = c;
        s.u = now;
      }
    });
    const parts = [
      m && `${m} newly matched`,
      mv && `${mv} moved to a different product code`,
      l && `${l} no longer on the list (now Unknown)`
    ].filter(Boolean).join(', ');
    sh.trail.push({
      t: now,
      msg: `Scans re-matched to the updated serial list${sh.status === 'open' ? '' : ' (sheet is closed)'}: ${parts}`
    });
    sh.updated = now;
  });
  return r;
}

export function rematchText(r) {
  if (!r.total) return 'no scans changed';
  return [
    r.matched && `${r.matched} unknown scan${r.matched === 1 ? '' : 's'} now matched`,
    r.moved && `${r.moved} scan${r.moved === 1 ? '' : 's'} moved to a different product code`,
    r.lost && `${r.lost} scan${r.lost === 1 ? '' : 's'} no longer on the list (now Unknown)`
  ].filter(Boolean).join(', ');
}

export function logRows(state, sheets) {
  return sheets
    .flatMap(sh => [
      ...sh.scans.map(s => ({
        sh,
        t: s.t,
        type: 'Scan',
        serial: s.serial,
        code: s.code || 'UNKNOWN',
        desc: s.code ? descOf(state, s.code, sh) : '',
        qty: 1
      })),
      ...sh.manual.map(m => ({
        sh,
        t: m.t,
        type: m.how === 'quick' ? 'Qty after scan' : m.how === 'pcode' ? 'Qty for product code' : 'Manual',
        serial: '',
        code: m.code,
        desc: descOf(state, m.code, sh),
        qty: m.qty
      }))
    ])
    .sort((a, b) => a.t - b.t);
}
