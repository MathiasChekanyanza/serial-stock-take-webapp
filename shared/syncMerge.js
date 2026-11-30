// Shared CRDT-style merge rules used by both the React PWA client and Node.js SQLite server.

export function applyListOp(L, op) {
  L.multi = L.multi || {};
  L.mapping = L.mapping || {};
  L.prefixes = L.prefixes || [];
  L.products = L.products || {};

  if (op.op === 'locations') {
    L.locations = JSON.parse(JSON.stringify(op.locations || {}));
    return L;
  }

  if (op.op === 'replace') {
    L.mapping = { ...(op.mapping || {}) };
    L.prefixes = [...(op.prefixes || [])];
    L.products = { ...(op.products || {}) };
    L.multi = { ...(op.multi || {}) };
  } else {
    Object.assign(L.mapping, op.mapping || {});
    (op.deleteSerials || []).forEach(s => {
      delete L.mapping[s];
      delete L.multi[s];
    });
    Object.assign(L.multi, op.multi || {});
    (op.unmulti || []).forEach(k => { delete L.multi[k]; });
    (op.deletePrefixes || []).forEach(px => {
      L.prefixes = L.prefixes.filter(x => x.prefix !== px);
      delete L.multi[px + '*'];
    });
    (op.prefixes || []).forEach(p => {
      L.prefixes = L.prefixes.filter(x => x.prefix !== p.prefix);
      L.prefixes.push(p);
    });
    Object.entries(op.products || {}).forEach(([c, d]) => {
      if (d || !(c in L.products)) L.products[c] = d || L.products[c] || '';
    });
    Object.entries(op.setProducts || {}).forEach(([c, d]) => {
      if (c) L.products[c] = String(d ?? '');
    });
    (op.deleteProducts || []).forEach(c => { delete L.products[c]; });
  }
  L.prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
  return L;
}

export function mergeSheet(a, b) {
  if (!a) return b;
  if (!b) return a;
  const rm = new Set([...(a.removed || []), ...(b.removed || [])]);
  const items = (x, y) => {
    const m = new Map();
    [...(x || []), ...(y || [])].forEach(it => {
      if (!it || !it.id) return;
      const o = m.get(it.id);
      if (!o || (it.u || it.t || 0) > (o.u || o.t || 0)) m.set(it.id, it);
    });
    return [...m.values()].filter(it => !rm.has(it.id)).sort((p, q) => (p.t || 0) - (q.t || 0));
  };
  const tr = new Map();
  [...(a.trail || []), ...(b.trail || [])].forEach(e => {
    if (e) tr.set(`${e.t}|${e.msg}`, e);
  });
  const base = (b.mu || 0) > (a.mu || 0) ? b : a;
  const createdVals = [a.created, b.created].filter(v => typeof v === 'number' && Number.isFinite(v));
  return {
    ...base,
    signoff: Object.assign({ hod: '', mgr: '', rec: '', chk: '' }, base.signoff || {}),
    scans: items(a.scans, b.scans),
    manual: items(a.manual, b.manual),
    removed: [...rm],
    trail: [...tr.values()].sort((p, q) => (p.t || 0) - (q.t || 0)),
    updated: Math.max(a.updated || 0, b.updated || 0),
    created: createdVals.length ? Math.min(...createdVals) : Date.now()
  };
}

export function stableStringify(v) {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v)
      .filter(k => k !== '_seq')
      .sort()
      .map(k => JSON.stringify(k) + ':' + stableStringify(v[k]))
      .join(',') + '}';
  }
  return JSON.stringify(v);
}
