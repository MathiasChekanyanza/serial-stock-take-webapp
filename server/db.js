import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { mergeSheet, stableStringify } from '../shared/syncMerge.js';

const ACTIVE_MS = 2 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function createStocktakeDb({ dataDir, legacyJsonPaths = [] }) {
  const backupDir = path.join(dataDir, 'backups');
  fs.mkdirSync(backupDir, { recursive: true });

  const dbPath = path.join(dataDir, 'stocktake.db');
  const db = new DatabaseSync(dbPath);

  // Configure SQLite for high-concurrency LAN/server workloads and durability
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      val INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS device_codes (
      code TEXT PRIMARY KEY,
      uid TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      uid TEXT PRIMARY KEY,
      code TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      last_seen INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      code TEXT PRIMARY KEY,
      description TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS serial_mappings (
      serial TEXT PRIMARY KEY,
      code TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_serial_mappings_code ON serial_mappings(code);

    CREATE TABLE IF NOT EXISTS serial_prefixes (
      prefix TEXT PRIMARY KEY,
      code TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS multi_barcodes (
      barcode TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS store_locations (
      store TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (store, code)
    );

    CREATE TABLE IF NOT EXISTS sheets (
      id TEXT PRIMARY KEY,
      shop TEXT NOT NULL DEFAULT '',
      date TEXT NOT NULL DEFAULT '',
      area TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open',
      created INTEGER,
      updated INTEGER,
      mu INTEGER,
      hod TEXT NOT NULL DEFAULT '',
      mgr TEXT NOT NULL DEFAULT '',
      rec TEXT NOT NULL DEFAULT '',
      chk TEXT NOT NULL DEFAULT '',
      seq INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sheets_seq ON sheets(seq);
    CREATE INDEX IF NOT EXISTS idx_sheets_shop_date ON sheets(shop, date);

    CREATE TABLE IF NOT EXISTS sheet_scans (
      sheet_id TEXT NOT NULL,
      id TEXT NOT NULL,
      serial TEXT NOT NULL,
      code TEXT,
      t INTEGER NOT NULL,
      u INTEGER,
      PRIMARY KEY (sheet_id, id),
      FOREIGN KEY (sheet_id) REFERENCES sheets(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sheet_scans_sheet ON sheet_scans(sheet_id, t);

    CREATE TABLE IF NOT EXISTS sheet_manual (
      sheet_id TEXT NOT NULL,
      id TEXT NOT NULL,
      code TEXT NOT NULL,
      qty REAL NOT NULL,
      desc TEXT NOT NULL DEFAULT '',
      how TEXT NOT NULL DEFAULT 'manual',
      t INTEGER NOT NULL,
      u INTEGER,
      PRIMARY KEY (sheet_id, id),
      FOREIGN KEY (sheet_id) REFERENCES sheets(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sheet_manual_sheet ON sheet_manual(sheet_id, t);

    CREATE TABLE IF NOT EXISTS sheet_removed (
      sheet_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      PRIMARY KEY (sheet_id, item_id),
      FOREIGN KEY (sheet_id) REFERENCES sheets(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS sheet_trail (
      sheet_id TEXT NOT NULL,
      t INTEGER NOT NULL,
      msg TEXT NOT NULL,
      PRIMARY KEY (sheet_id, t, msg),
      FOREIGN KEY (sheet_id) REFERENCES sheets(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_sheet_trail_sheet ON sheet_trail(sheet_id, t);

    CREATE TABLE IF NOT EXISTS system_quantities (
      group_key TEXT NOT NULL,
      code TEXT NOT NULL,
      qty REAL,
      updated_at INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      PRIMARY KEY (group_key, code)
    );
    CREATE INDEX IF NOT EXISTS idx_sys_seq ON system_quantities(seq);
  `);

  const stmts = {
    getMeta: db.prepare('SELECT val FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta(key, val) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET val = excluded.val'),

    getCodeOwner: db.prepare('SELECT uid FROM device_codes WHERE code = ?'),
    setCodeOwner: db.prepare('INSERT INTO device_codes(code, uid) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET uid = excluded.uid'),
    allCodes: db.prepare('SELECT code, uid FROM device_codes'),

    upsertDevice: db.prepare(`
      INSERT INTO devices(uid, code, name, last_seen)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(uid) DO UPDATE SET code = excluded.code, name = excluded.name, last_seen = excluded.last_seen
    `),
    activeDevices: db.prepare('SELECT uid, code, name, last_seen AS last FROM devices WHERE last_seen > ? ORDER BY code ASC'),

    clearMappings: db.prepare('DELETE FROM serial_mappings'),
    clearPrefixes: db.prepare('DELETE FROM serial_prefixes'),
    clearProducts: db.prepare('DELETE FROM products'),
    clearMulti: db.prepare('DELETE FROM multi_barcodes'),

    upsertMapping: db.prepare('INSERT INTO serial_mappings(serial, code) VALUES (?, ?) ON CONFLICT(serial) DO UPDATE SET code = excluded.code'),
    deleteMapping: db.prepare('DELETE FROM serial_mappings WHERE serial = ?'),
    upsertPrefix: db.prepare('INSERT INTO serial_prefixes(prefix, code) VALUES (?, ?) ON CONFLICT(prefix) DO UPDATE SET code = excluded.code'),
    deletePrefix: db.prepare('DELETE FROM serial_prefixes WHERE prefix = ?'),
    upsertProductWithDesc: db.prepare('INSERT INTO products(code, description) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET description = excluded.description'),
    insertProductIfMissing: db.prepare('INSERT OR IGNORE INTO products(code, description) VALUES (?, \'\')'),
    deleteProduct: db.prepare('DELETE FROM products WHERE code = ?'),
    upsertMulti: db.prepare('INSERT OR IGNORE INTO multi_barcodes(barcode) VALUES (?)'),
    deleteMulti: db.prepare('DELETE FROM multi_barcodes WHERE barcode = ?'),
    clearLocations: db.prepare('DELETE FROM store_locations'),
    insertLocation: db.prepare('INSERT OR REPLACE INTO store_locations(store, code, name, sort_order) VALUES (?, ?, ?, ?)'),

    allMappings: db.prepare('SELECT serial, code FROM serial_mappings'),
    allPrefixes: db.prepare('SELECT prefix, code FROM serial_prefixes ORDER BY LENGTH(prefix) DESC'),
    allProducts: db.prepare('SELECT code, description FROM products'),
    allMulti: db.prepare('SELECT barcode FROM multi_barcodes'),
    allLocations: db.prepare('SELECT store, code, name FROM store_locations ORDER BY store ASC, sort_order ASC'),
    countLocations: db.prepare('SELECT COUNT(*) AS n FROM store_locations'),

    getSheetRow: db.prepare('SELECT * FROM sheets WHERE id = ?'),
    getSheetScans: db.prepare('SELECT id, serial, code, t, u FROM sheet_scans WHERE sheet_id = ? ORDER BY t ASC'),
    getSheetManual: db.prepare('SELECT id, code, qty, desc, how, t, u FROM sheet_manual WHERE sheet_id = ? ORDER BY t ASC'),
    getSheetRemoved: db.prepare('SELECT item_id FROM sheet_removed WHERE sheet_id = ?'),
    getSheetTrail: db.prepare('SELECT t, msg FROM sheet_trail WHERE sheet_id = ? ORDER BY t ASC'),
    getSheetIdsSince: db.prepare('SELECT id FROM sheets WHERE seq > ? ORDER BY seq ASC'),
    getAllSheetIds: db.prepare('SELECT id FROM sheets ORDER BY created ASC, id ASC'),

    upsertSheet: db.prepare(`
      INSERT INTO sheets(id, shop, date, area, status, created, updated, mu, hod, mgr, rec, chk, seq)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        shop = excluded.shop,
        date = excluded.date,
        area = excluded.area,
        status = excluded.status,
        created = excluded.created,
        updated = excluded.updated,
        mu = excluded.mu,
        hod = excluded.hod,
        mgr = excluded.mgr,
        rec = excluded.rec,
        chk = excluded.chk,
        seq = excluded.seq
    `),
    clearSheetScans: db.prepare('DELETE FROM sheet_scans WHERE sheet_id = ?'),
    insertSheetScan: db.prepare('INSERT INTO sheet_scans(sheet_id, id, serial, code, t, u) VALUES (?, ?, ?, ?, ?, ?)'),
    clearSheetManual: db.prepare('DELETE FROM sheet_manual WHERE sheet_id = ?'),
    insertSheetManual: db.prepare('INSERT INTO sheet_manual(sheet_id, id, code, qty, desc, how, t, u) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    insertSheetRemoved: db.prepare('INSERT OR IGNORE INTO sheet_removed(sheet_id, item_id) VALUES (?, ?)'),
    insertSheetTrail: db.prepare('INSERT OR IGNORE INTO sheet_trail(sheet_id, t, msg) VALUES (?, ?, ?)'),

    getSysOne: db.prepare('SELECT qty, updated_at, seq FROM system_quantities WHERE group_key = ? AND code = ?'),
    upsertSys: db.prepare(`
      INSERT INTO system_quantities(group_key, code, qty, updated_at, seq)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(group_key, code) DO UPDATE SET
        qty = excluded.qty,
        updated_at = excluded.updated_at,
        seq = excluded.seq
    `),
    getSysSince: db.prepare('SELECT group_key AS key, code, qty AS q, updated_at AS u FROM system_quantities WHERE seq > ?'),
    getAllSys: db.prepare('SELECT group_key AS key, code, qty AS q, updated_at AS u, seq AS s FROM system_quantities')
  };

  function getMetaInt(key) {
    const row = stmts.getMeta.get(key);
    return row ? Number(row.val) : 0;
  }

  // Ensure initial meta rows exist
  if (!stmts.getMeta.get('seq')) stmts.setMeta.run('seq', 0);
  if (!stmts.getMeta.get('listVer')) stmts.setMeta.run('listVer', 0);

  let listCache = { ver: -1, data: null };
  let lastBackupAt = 0;
  let dirtySinceBackup = false;

  function inTransaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      throw err;
    }
  }

  function applyListOpSql(op) {
    if (!op || typeof op !== 'object') return;
    if (op.op === 'locations') {
      stmts.clearLocations.run();
      for (const [store, locs] of Object.entries(op.locations || {})) {
        if (!store || !Array.isArray(locs)) continue;
        locs.forEach((loc, idx) => {
          if (loc && loc.code) {
            stmts.insertLocation.run(String(store), String(loc.code), String(loc.name || ''), idx);
          }
        });
      }
      listCache.ver = -1;
      return;
    }
    if (op.op === 'replace') {
      stmts.clearMappings.run();
      stmts.clearPrefixes.run();
      stmts.clearProducts.run();
      stmts.clearMulti.run();
      for (const [serial, code] of Object.entries(op.mapping || {})) {
        if (serial && code) stmts.upsertMapping.run(String(serial), String(code));
      }
      for (const p of op.prefixes || []) {
        if (p && p.prefix && p.code) stmts.upsertPrefix.run(String(p.prefix), String(p.code));
      }
      for (const [code, desc] of Object.entries(op.products || {})) {
        if (code) stmts.upsertProductWithDesc.run(String(code), String(desc ?? ''));
      }
      for (const [barcode, flag] of Object.entries(op.multi || {})) {
        if (barcode && flag) stmts.upsertMulti.run(String(barcode));
      }
    } else {
      for (const [serial, code] of Object.entries(op.mapping || {})) {
        if (serial && code) stmts.upsertMapping.run(String(serial), String(code));
      }
      for (const s of op.deleteSerials || []) {
        if (s) {
          stmts.deleteMapping.run(String(s));
          stmts.deleteMulti.run(String(s));
        }
      }
      for (const [barcode, flag] of Object.entries(op.multi || {})) {
        if (barcode && flag) stmts.upsertMulti.run(String(barcode));
      }
      for (const k of op.unmulti || []) {
        if (k) stmts.deleteMulti.run(String(k));
      }
      for (const px of op.deletePrefixes || []) {
        if (px) {
          stmts.deletePrefix.run(String(px));
          stmts.deleteMulti.run(String(px) + '*');
        }
      }
      for (const p of op.prefixes || []) {
        if (p && p.prefix && p.code) stmts.upsertPrefix.run(String(p.prefix), String(p.code));
      }
      for (const [code, desc] of Object.entries(op.products || {})) {
        if (!code) continue;
        const d = String(desc ?? '');
        if (d) stmts.upsertProductWithDesc.run(String(code), d);
        else stmts.insertProductIfMissing.run(String(code));
      }
      for (const [code, desc] of Object.entries(op.setProducts || {})) {
        if (!code) continue;
        stmts.upsertProductWithDesc.run(String(code), String(desc ?? ''));
      }
      for (const c of op.deleteProducts || []) {
        if (c) stmts.deleteProduct.run(String(c));
      }
    }
    listCache.ver = -1;
  }

  function getList(currentListVer) {
    if (listCache.ver === currentListVer && listCache.data) return listCache.data;
    const mapping = {};
    for (const r of stmts.allMappings.all()) mapping[r.serial] = r.code;
    const prefixes = stmts.allPrefixes.all().map(r => ({ prefix: r.prefix, code: r.code }));
    const products = {};
    for (const r of stmts.allProducts.all()) products[r.code] = r.description;
    const multi = {};
    for (const r of stmts.allMulti.all()) multi[r.barcode] = true;
    const locations = {};
    for (const r of stmts.allLocations.all()) {
      locations[r.store] = locations[r.store] || [];
      locations[r.store].push({ code: r.code, name: r.name || '' });
    }

    const data = { mapping, prefixes, products, multi, locations };
    listCache = { ver: currentListVer, data };
    return data;
  }

  function loadSheet(id) {
    const row = stmts.getSheetRow.get(id);
    if (!row) return null;
    const scans = stmts.getSheetScans.all(id).map(r => {
      const item = { id: r.id, serial: r.serial, code: r.code ?? null, t: r.t };
      if (r.u != null) item.u = r.u;
      return item;
    });
    const manual = stmts.getSheetManual.all(id).map(r => {
      const item = { id: r.id, code: r.code, qty: r.qty, desc: r.desc || '', how: r.how || 'manual', t: r.t };
      if (r.u != null) item.u = r.u;
      return item;
    });
    const removed = stmts.getSheetRemoved.all(id).map(r => r.item_id);
    const trail = stmts.getSheetTrail.all(id).map(r => ({ t: r.t, msg: r.msg }));
    return {
      id: row.id,
      shop: row.shop || '',
      date: row.date || '',
      area: row.area || '',
      status: row.status || 'open',
      created: row.created ?? null,
      updated: row.updated ?? 0,
      mu: row.mu ?? 1,
      scans,
      manual,
      removed,
      signoff: {
        hod: row.hod || '',
        mgr: row.mgr || '',
        rec: row.rec || '',
        chk: row.chk || ''
      },
      trail,
      _seq: row.seq
    };
  }

  function saveSheetSql(sh, seq) {
    const so = sh.signoff || {};
    stmts.upsertSheet.run(
      sh.id,
      String(sh.shop || ''),
      String(sh.date || ''),
      String(sh.area || ''),
      String(sh.status || 'open'),
      sh.created != null && Number.isFinite(sh.created) ? Math.trunc(sh.created) : null,
      Math.trunc(sh.updated || 0),
      Math.trunc(sh.mu || sh.created || 1),
      String(so.hod || ''),
      String(so.mgr || ''),
      String(so.rec || ''),
      String(so.chk || ''),
      seq
    );

    stmts.clearSheetScans.run(sh.id);
    for (const s of sh.scans || []) {
      if (!s || !s.id) continue;
      stmts.insertSheetScan.run(
        sh.id,
        String(s.id),
        String(s.serial || ''),
        s.code == null ? null : String(s.code),
        Math.trunc(s.t || 0),
        s.u == null ? null : Math.trunc(s.u)
      );
    }

    stmts.clearSheetManual.run(sh.id);
    for (const m of sh.manual || []) {
      if (!m || !m.id) continue;
      stmts.insertSheetManual.run(
        sh.id,
        String(m.id),
        String(m.code || ''),
        Number(m.qty || 0),
        String(m.desc || ''),
        String(m.how || 'manual'),
        Math.trunc(m.t || 0),
        m.u == null ? null : Math.trunc(m.u)
      );
    }

    for (const itemId of sh.removed || []) {
      if (itemId) stmts.insertSheetRemoved.run(sh.id, String(itemId));
    }

    for (const tr of sh.trail || []) {
      if (tr && tr.msg != null) {
        stmts.insertSheetTrail.run(sh.id, Math.trunc(tr.t || 0), String(tr.msg));
      }
    }
  }

  function newDeviceCode() {
    for (;;) {
      let s = '';
      for (let i = 0; i < 3; i++) {
        s += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
      }
      if (!stmts.getCodeOwner.get(s)) return s;
    }
  }

  // Migrate legacy stocktake-data.json automatically if database is empty
  if (getMetaInt('seq') === 0) {
    const candidate = [path.join(dataDir, 'stocktake-data.json'), ...legacyJsonPaths].find(p => p && fs.existsSync(p));
    if (candidate) {
      try {
        const raw = JSON.parse(fs.readFileSync(candidate, 'utf8'));
        inTransaction(() => {
          let seq = Number(raw.seq) || 0;
          const listVer = Number(raw.listVer) || 0;
          if (raw.list) {
            applyListOpSql({ op: 'replace', ...raw.list });
            if (raw.list.locations) applyListOpSql({ op: 'locations', locations: raw.list.locations });
          }
          for (const [c, uid] of Object.entries(raw.codes || {})) {
            if (c && uid) stmts.setCodeOwner.run(String(c), String(uid));
          }
          for (const sh of Object.values(raw.sheets || {})) {
            if (!sh || !sh.id) continue;
            const shSeq = Number(sh._seq) || (++seq);
            saveSheetSql(sh, shSeq);
          }
          for (const [gkey, entries] of Object.entries(raw.sys || {})) {
            for (const [code, v] of Object.entries(entries || {})) {
              const sSeq = Number(v.s) || (++seq);
              stmts.upsertSys.run(gkey, code, v.q == null ? null : Number(v.q), Math.trunc(v.u || Date.now()), sSeq);
            }
          }
          stmts.setMeta.run('seq', seq);
          stmts.setMeta.run('listVer', listVer);
        });
        console.log(`  Migrated existing JSON data from ${candidate} into SQLite.`);
      } catch (err) {
        console.error(`  Warning: Could not migrate ${candidate}: ${err.message}`);
      }
    }
  }

  function sync(body = {}) {
    const now = Date.now();
    return inTransaction(() => {
      let seq = getMetaInt('seq');
      let listVer = getMetaInt('listVer');
      let changed = false;

      let code = String(body.device || '').toUpperCase().slice(0, 6) || newDeviceCode();
      const uid = String(body.uid || code);
      const existingOwner = stmts.getCodeOwner.get(code);
      if (existingOwner && existingOwner.uid !== uid) {
        code = newDeviceCode();
      }
      const afterOwner = stmts.getCodeOwner.get(code);
      if (!afterOwner || afterOwner.uid !== uid) {
        stmts.setCodeOwner.run(code, uid);
        changed = true;
      }
      stmts.upsertDevice.run(uid, code, String(body.name || '').slice(0, 60), now);

      for (const op of body.listOps || []) {
        applyListOpSql(op);
        seq += 1;
        listVer = seq;
        changed = true;
      }

      for (const sh of body.sheets || []) {
        if (!sh || typeof sh.id !== 'string') continue;
        const old = loadSheet(sh.id);
        const merged = mergeSheet(old, sh);
        if (!old || stableStringify(old) !== stableStringify(merged)) {
          seq += 1;
          merged._seq = seq;
          saveSheetSql(merged, seq);
          changed = true;
        }
      }

      for (const e of body.sys || []) {
        if (!e || !e.key || !e.code) continue;
        const existing = stmts.getSysOne.get(String(e.key), String(e.code));
        const incU = Number(e.u) || 0;
        if (!existing || incU >= Number(existing.updated_at || 0)) {
          seq += 1;
          stmts.upsertSys.run(
            String(e.key),
            String(e.code),
            e.q == null ? null : Number(e.q),
            Math.trunc(incU || now),
            seq
          );
          changed = true;
        }
      }

      if (changed) {
        stmts.setMeta.run('seq', seq);
        stmts.setMeta.run('listVer', listVer);
        dirtySinceBackup = true;
      }

      const since = Number(body.since) || 0;
      const changedSheets = stmts.getSheetIdsSince.all(since).map(r => loadSheet(r.id)).filter(Boolean);
      const sys = stmts.getSysSince.all(since).map(r => ({
        key: r.key,
        code: r.code,
        q: r.q == null ? null : r.q,
        u: r.u
      }));
      const devices = stmts.activeDevices.all(now - ACTIVE_MS);

      const locRow = stmts.countLocations.get();
      const response = {
        seq,
        listVer,
        device: code,
        hasLocations: Boolean(locRow && Number(locRow.n) > 0),
        sheets: changedSheets,
        sys,
        devices
      };
      if ((Number(body.listVer) || 0) < listVer) {
        response.list = getList(listVer);
      }
      return response;
    });
  }

  function exportJson() {
    const seq = getMetaInt('seq');
    const listVer = getMetaInt('listVer');
    const list = getList(listVer);
    const sheets = {};
    for (const r of stmts.getAllSheetIds.all()) {
      const sh = loadSheet(r.id);
      if (sh) sheets[sh.id] = sh;
    }
    const sys = {};
    for (const r of stmts.getAllSys.all()) {
      sys[r.key] = sys[r.key] || {};
      sys[r.key][r.code] = { q: r.q == null ? null : r.q, u: r.u, s: r.s };
    }
    const codes = {};
    for (const r of stmts.allCodes.all()) {
      codes[r.code] = r.uid;
    }
    return { seq, listVer, list, sheets, sys, codes };
  }

  function createSqliteSnapshot(targetFile) {
    if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
    const escaped = targetFile.replace(/'/g, "''");
    db.exec(`VACUUM INTO '${escaped}'`);
    return targetFile;
  }

  function maybeBackup(force = false) {
    if (!force && (!dirtySinceBackup || Date.now() - lastBackupAt < 60 * 60 * 1000)) return;
    dirtySinceBackup = false;
    lastBackupAt = Date.now();
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
    const snapPath = path.join(backupDir, `stocktake-${stamp}.db`);
    createSqliteSnapshot(snapPath);

    const old = fs.readdirSync(backupDir).filter(f => f.endsWith('.db')).sort();
    old.slice(0, Math.max(0, old.length - 72)).forEach(f => {
      try { fs.unlinkSync(path.join(backupDir, f)); } catch {}
    });
  }

  function close() {
    try { maybeBackup(dirtySinceBackup); } catch {}
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } catch {}
    try { db.close(); } catch {}
  }

  return {
    dbPath,
    backupDir,
    sync,
    exportJson,
    createSqliteSnapshot,
    maybeBackup,
    close
  };
}
