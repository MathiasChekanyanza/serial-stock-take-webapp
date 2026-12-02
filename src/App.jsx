import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyListOp, mergeSheet } from '../shared/syncMerge.js';
import { loadPersistedState, requestPersistentStorage, savePersistedState } from './storage/idbStore.js';
import { beep, initAudioUnlock } from './utils/audio.js';
import {
  exportBackupJson,
  exportSerialListCsv,
  exportSheetLogCsv,
  exportSheetPdf,
  exportSheetTxt,
  exportSheetXlsx,
  exportStocktakeSummary
} from './utils/exporters.js';
import {
  LIST_ORDER,
  LIST_SPECS,
  arrange,
  listHeader,
  parseText,
  readUploadedFile
} from './utils/files.js';
import {
  SIGNERS,
  STORES,
  ago,
  aggregate,
  allSheetsOf,
  applyRows,
  badCodesOf,
  bestMatchFor,
  byCode,
  countFor,
  descOf,
  fmtDate,
  fmtTime,
  freshState,
  gkey,
  gkeyOf,
  groupOf,
  groupsOf,
  hasProduct,
  humanize,
  isMultiSerial,
  isYes,
  linesOf,
  locLabel,
  locsFor,
  looksWrong,
  lookupSerial,
  makeSheet,
  makeUid,
  migrateState,
  norm,
  num,
  onLocList,
  pad,
  plural,
  productIndexOf,
  rematchPreview,
  rematchSheets,
  rematchText,
  searchProducts,
  today,
  totalsOf,
  unitsOf,
  validateCountQty
} from './utils/helpers.js';

function CommitInput({ value, onCommit, disabled, className, type = 'text', placeholder, id, ariaLabel, step }) {
  const [draft, setDraft] = useState(value ?? '');
  const focusedRef = useRef(false);

  useEffect(() => {
    if (!focusedRef.current) {
      setDraft(value ?? '');
    }
  }, [value]);

  const commit = raw => {
    onCommit(raw);
  };

  return (
    <input
      id={id}
      type={type}
      step={step}
      className={className}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={ariaLabel}
      value={draft}
      autoComplete="off"
      onFocus={() => {
        focusedRef.current = true;
      }}
      onChange={e => setDraft(e.target.value)}
      onBlur={e => {
        focusedRef.current = false;
        commit(e.target.value);
      }}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [appState, setAppState] = useState(() => freshState());
  const stateRef = useRef(appState);

  const [activeTab, setActiveTab] = useState('count');
  const [toastMsg, setToastMsg] = useState('');
  const toastTimerRef = useRef(null);

  // Sync status state
  const [syncMeta, setSyncMeta] = useState({
    on: false,
    online: false,
    devices: [],
    lastOk: 0,
    tick: 0
  });
  const syncRuntimeRef = useRef({
    on: false,
    online: false,
    busy: false,
    timer: null,
    first: true,
    devices: [],
    lastOk: 0
  });

  // Feedback banner state
  const [fb, setFb] = useState({
    kind: 'idle',
    label: 'Ready',
    serial: '',
    code: '—',
    desc: 'Scan a barcode or search for a product below, enter the quantity, and add.',
    tally: null,
    quick: null,
    autoFocusQuick: false,
    offerMultiSerial: null,
    flashId: 0
  });
  const [quickQty, setQuickQty] = useState('');

  // New sheet form
  const [newForm, setNewForm] = useState({
    open: false,
    mode: 'new',
    shop: STORES[0],
    date: today(),
    loc: ''
  });

  // Location inline editor
  const [locEditOpen, setLocEditOpen] = useState(false);
  const [locDraft, setLocDraft] = useState('');

  // Close sheet confirmation panel
  const [closePanelOpen, setClosePanelOpen] = useState(false);

  // Highlight last counted product code
  const [lastCode, setLastCode] = useState(null);

  // Manual / Count stock entry state
  const [mFind, setMFind] = useState('');
  const [mQty, setMQty] = useState('');
  const [mNewCode, setMNewCode] = useState('');
  const [mDesc, setMDesc] = useState('');
  const [mResultsOpen, setMResultsOpen] = useState(false);
  const [picked, setPicked] = useState(null);

  // Count sheet filters
  const [countFilter, setCountFilter] = useState('');
  const [showAllProducts, setShowAllProducts] = useState(false);

  // Match description codes panel & Fix single code panel
  const [matchState, setMatchState] = useState({ open: false, doneResult: null, checked: {}, includeClosed: false, items: [] });
  const [fixState, setFixState] = useState({ open: false, oldCode: '', newCode: '', desc: '', resultsOpen: false, fixAllOpen: true });

  // Unknown serial assignment drafts
  const [unkSelects, setUnkSelects] = useState({});
  const [unkInputs, setUnkInputs] = useState({});

  // All sheets filter & restore message
  const [sheetFilter, setSheetFilter] = useState('');
  const [restoreStatus, setRestoreStatus] = useState(null);

  // Serial list tab state
  const [importMode, setImportMode] = useState('replace');
  const [dragOver, setDragOver] = useState(false);
  const [importBanner, setImportBanner] = useState(null);
  const [rematchBanner, setRematchBanner] = useState(null);
  const [multiInput, setMultiInput] = useState('');
  const [pasteBox, setPasteBox] = useState('');
  const [listFilter, setListFilter] = useState('');
  const [addProdOpen, setAddProdOpen] = useState(false);
  const [newProdDraft, setNewProdDraft] = useState({ code: '', desc: '', serial: '' });
  const [editingRow, setEditingRow] = useState(null);
  const [deletingRowId, setDeletingRowId] = useState(null);
  const [locStore, setLocStore] = useState(STORES[0]);
  const [locNewCode, setLocNewCode] = useState('');
  const [locNewName, setLocNewName] = useState('');
  const locNewCodeRef = useRef(null);

  // Copy fallback box
  const [copyFallbackText, setCopyFallbackText] = useState(null);

  // Element refs for exact focus management
  const nfShopRef = useRef(null);
  const nfDateRef = useRef(null);
  const nfLocRef = useRef(null);
  const locInputRef = useRef(null);
  const quickQtyRef = useRef(null);
  const mFindRef = useRef(null);
  const mFindAutoTimerRef = useRef(null);
  const mQtyRef = useRef(null);
  const mNewCodeRef = useRef(null);
  const mDescRef = useRef(null);
  const fxCodeRef = useRef(null);
  const fxApplyRef = useRef(null);
  const multiInRef = useRef(null);
  const serialFileInputRef = useRef(null);
  const restoreFileInputRef = useRef(null);
  const closePanelRef = useRef(null);
  const matchPanelRef = useRef(null);
  const fixPanelRef = useRef(null);
  const copyAreaRef = useRef(null);

  const focusEntry = useCallback(() => {
    const f = mFindRef.current;
    if (f && !f.disabled) f.focus();
  }, []);

  const showToast = useCallback(msg => {
    setToastMsg(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMsg(''), 2600);
  }, []);

  const showIdleFb = useCallback((label, code, text) => {
    setFb(prev => ({
      kind: 'idle',
      label,
      serial: '',
      code,
      desc: text,
      tally: null,
      quick: null,
      autoFocusQuick: false,
      offerMultiSerial: null,
      flashId: prev.flashId + 1
    }));
  }, []);

  const showScanFb = useCallback((kind, label, serial, code, desc, tally, quick = null, opts = {}) => {
    setQuickQty('');
    setFb(prev => ({
      kind,
      label,
      serial: serial || '',
      code: code || '',
      desc: desc || '',
      tally,
      quick,
      autoFocusQuick: !!opts.autoFocusQuick,
      offerMultiSerial: opts.offerMultiSerial || null,
      flashId: prev.flashId + 1
    }));
  }, []);

  useEffect(() => {
    if (fb.autoFocusQuick && quickQtyRef.current) {
      quickQtyRef.current.focus();
    }
  }, [fb.flashId, fb.autoFocusQuick]);

  // ---------- Persistence & Sync Engine ----------
  const scheduleSyncRef = useRef(() => {});

  const commitState = useCallback((mutator, { noSync = false } = {}) => {
    const next = JSON.parse(JSON.stringify(stateRef.current));
    mutator(next);
    stateRef.current = next;
    setAppState(next);
    savePersistedState(next);
    if (!noSync) {
      scheduleSyncRef.current(500);
    }
    return next;
  }, []);

  const queueListOp = useCallback((draftState, op) => {
    if (!syncRuntimeRef.current.on) return;
    draftState.sync.listOps.push(JSON.parse(JSON.stringify(op)));
  }, []);

  const dirtySheetsOf = useCallback(s => {
    return allSheetsOf(s).filter(sh => (sh.updated || 0) > (s.sync.sent[sh.id] || 0));
  }, []);

  const pendingCountOf = useCallback(
    s => dirtySheetsOf(s).length + s.sync.sysDirty.length + s.sync.listOps.length,
    [dirtySheetsOf]
  );

  const doSync = useCallback(async () => {
    const rt = syncRuntimeRef.current;
    if (!rt.on || rt.busy) return;
    rt.busy = true;

    const snap = stateRef.current;
    const ss = snap.sync;
    const sheets = dirtySheetsOf(snap).map(sh => JSON.parse(JSON.stringify(sh)));
    const sentUpd = {};
    sheets.forEach(sh => {
      sentUpd[sh.id] = sh.updated || 0;
    });
    const sysN = ss.sysDirty.length;
    const listN = ss.listOps.length;
    const sys = ss.sysDirty.map(([k, c]) => ({
      key: k,
      code: c,
      q: snap.groupSystem[k] && c in snap.groupSystem[k] ? snap.groupSystem[k][c] : null,
      u: (snap.sysMeta[k] || {})[c] || Date.now()
    }));

    try {
      const res = await fetch('api/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          device: snap.device,
          uid: snap.devUid,
          name: ss.name || '',
          since: ss.seq,
          listVer: ss.listVer,
          sheets,
          sys,
          listOps: ss.listOps.slice(0, listN)
        })
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const r = await res.json();

      const needsFirstInit =
        rt.first &&
        (!r.hasLocations || (!r.listVer && !snap.example && (Object.keys(snap.mapping).length || snap.prefixes.length)));
      const hasServerChanges =
        (r.device && r.device !== snap.device) ||
        (r.list && r.listVer > ss.listVer) ||
        (r.listVer && r.listVer > ss.listVer) ||
        (r.sheets && r.sheets.length > 0) ||
        (r.sys && r.sys.length > 0) ||
        (r.seq && r.seq > ss.seq);

      if (sheets.length || sysN || listN || hasServerChanges || needsFirstInit) {
        commitState(
          s => {
            sheets.forEach(sh => {
              s.sync.sent[sh.id] = Math.max(s.sync.sent[sh.id] || 0, sentUpd[sh.id]);
            });
            s.sync.sysDirty = s.sync.sysDirty.slice(sysN);
            s.sync.listOps = s.sync.listOps.slice(listN);

            if (r.device && r.device !== s.device) s.device = r.device;
            if (r.list && r.listVer > s.sync.listVer) {
              s.mapping = r.list.mapping || {};
              s.prefixes = r.list.prefixes || [];
              s.products = r.list.products || {};
              s.multi = r.list.multi || {};
              if (r.list.locations && Object.keys(r.list.locations).length) {
                s.locations = r.list.locations;
              }
              s.sync.listOps.forEach(op => applyListOp(s, op));
              s.example = false;
              s.sync.listVer = r.listVer;
              rematchSheets(
                s,
                allSheetsOf(s).filter(sh => sh.status === 'open' && sh.id.includes(`-${s.device}-`))
              );
            } else if (r.listVer) {
              s.sync.listVer = Math.max(s.sync.listVer, r.listVer);
            }

            (r.sheets || []).forEach(inc => {
              const loc = s.sheets[inc.id];
              const localOnly = loc && (loc.updated || 0) > (s.sync.sent[inc.id] || 0);
              const merged = mergeSheet(loc, inc);
              s.sheets[inc.id] = merged;
              if (!loc && !s.order.includes(inc.id)) s.order.push(inc.id);
              if (!localOnly) s.sync.sent[inc.id] = merged.updated || 0;
            });

            (r.sys || []).forEach(e => {
              const meta = (s.sysMeta[e.key] = s.sysMeta[e.key] || {});
              if ((meta[e.code] || 0) <= e.u) {
                meta[e.code] = e.u;
                const g = (s.groupSystem[e.key] = s.groupSystem[e.key] || {});
                if (e.q == null) delete g[e.code];
                else g[e.code] = e.q;
              }
            });

            s.sync.seq = Math.max(s.sync.seq, r.seq || 0);

            if (rt.first) {
              rt.first = false;
              if (!r.hasLocations) {
                s.sync.listOps.push({
                  op: 'locations',
                  locations: JSON.parse(JSON.stringify(s.locations || {}))
                });
              }
              if (!r.listVer && !s.example && (Object.keys(s.mapping).length || s.prefixes.length)) {
                s.sync.listOps.push({
                  op: 'replace',
                  mapping: { ...s.mapping },
                  prefixes: [...s.prefixes],
                  products: { ...s.products },
                  multi: { ...s.multi }
                });
              }
            }
          },
          { noSync: true }
        );
      } else if (rt.first) {
        rt.first = false;
      }

      rt.online = true;
      rt.lastOk = Date.now();
      rt.devices = r.devices || [];
    } catch {
      rt.online = false;
    }

    rt.busy = false;
    setSyncMeta(prev => ({
      on: rt.on,
      online: rt.online,
      devices: rt.devices,
      lastOk: rt.lastOk,
      tick: prev.tick + 1
    }));

    if (rt.online && pendingCountOf(stateRef.current) > 0) {
      scheduleSyncRef.current(300);
    }
  }, [commitState, dirtySheetsOf, pendingCountOf]);

  const scheduleSync = useCallback(
    (delay = 500) => {
      const rt = syncRuntimeRef.current;
      if (!rt.on) return;
      clearTimeout(rt.timer);
      rt.timer = setTimeout(() => {
        doSync();
      }, delay);
    },
    [doSync]
  );

  useEffect(() => {
    scheduleSyncRef.current = scheduleSync;
  }, [scheduleSync]);

  // Initial load, wakeLock, audio unlock, and server detection
  useEffect(() => {
    let cancelled = false;
    let syncInterval = null;
    let tickInterval = null;

    initAudioUnlock();
    requestPersistentStorage();

    const acquireWakeLock = () => {
      try {
        if (navigator.wakeLock) navigator.wakeLock.request('screen').catch(() => {});
      } catch {}
    };
    acquireWakeLock();
    const onVis = () => {
      if (!document.hidden) acquireWakeLock();
    };
    document.addEventListener('visibilitychange', onVis);

    const onOnline = () => {
      if (syncRuntimeRef.current.on) doSync();
    };
    window.addEventListener('online', onOnline);

    (async () => {
      const persisted = await loadPersistedState();
      if (cancelled) return;
      const initial = migrateState(persisted || freshState());
      stateRef.current = initial;
      setAppState(initial);
      savePersistedState(initial);

      if (!initial.sheets[initial.currentId]) {
        setNewForm({
          open: true,
          mode: 'new',
          shop: STORES[0],
          date: today(),
          loc: ''
        });
        setTimeout(() => nfLocRef.current?.focus(), 0);
      }
      setReady(true);

      // Detect stock take server
      if (/^https?:$/.test(window.location.protocol)) {
        try {
          const res = await fetch('api/ping', { cache: 'no-store' });
          if (res.ok) {
            const j = await res.json();
            if (j && j.app === 'serial-stocktake-server' && !cancelled) {
              syncRuntimeRef.current.on = true;
              setSyncMeta(prev => ({ ...prev, on: true }));
              await doSync();
              syncInterval = setInterval(() => {
                doSync();
              }, 3000);
              tickInterval = setInterval(() => {
                setSyncMeta(prev => ({ ...prev, tick: prev.tick + 1 }));
              }, 15000);
            }
          }
        } catch {}
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(syncInterval);
      clearInterval(tickInterval);
      clearTimeout(syncRuntimeRef.current.timer);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', onOnline);
    };
  }, [doSync]);

  // ---------- Derived State ----------
  const cur = appState.sheets[appState.currentId] || null;
  const isOpen = !!cur && cur.status === 'open';
  const allSheets = useMemo(() => allSheetsOf(appState), [appState]);
  const curGroup = useMemo(() => (cur ? groupOf(appState, cur) : []), [appState, cur]);
  const curSeqIdx = useMemo(() => (cur ? curGroup.findIndex(x => x.id === cur.id) : -1), [curGroup, cur]);
  const isMultiSheetGroup = curGroup.length > 1;

  const curLinesUnfiltered = useMemo(
    () => (cur ? linesOf(appState, cur, showAllProducts) : []),
    [appState, cur, showAllProducts]
  );
  const curLinesOwn = useMemo(() => (cur ? linesOf(appState, cur, false) : []), [appState, cur]);
  const curTotalsOwn = useMemo(() => totalsOf(curLinesOwn), [curLinesOwn]);
  const curTotalsDisplay = useMemo(() => totalsOf(curLinesUnfiltered), [curLinesUnfiltered]);

  const filteredLines = useMemo(() => {
    const f = countFilter.trim().toLowerCase();
    if (!f) return curLinesUnfiltered;
    return curLinesUnfiltered.filter(l => l.code.toLowerCase().includes(f) || l.desc.toLowerCase().includes(f));
  }, [curLinesUnfiltered, countFilter]);

  const unknownMap = useMemo(() => {
    const m = {};
    if (cur) {
      for (const s of cur.scans) {
        if (!s.code) m[s.serial] = (m[s.serial] || 0) + 1;
      }
    }
    return m;
  }, [cur]);
  const unknownKeys = Object.keys(unknownMap);
  const curTakeUnits = useMemo(
    () => curGroup.reduce((n2, x) => n2 + unitsOf(appState, x), 0),
    [appState, curGroup]
  );
  const curOpenCount = useMemo(
    () => curGroup.filter(x => x.status === 'open').length,
    [curGroup]
  );

  const openBadCodes = useMemo(
    () => (isOpen ? badCodesOf(appState, false) : []),
    [appState, isOpen]
  );
  const badBannerMatchable = useMemo(() => {
    if (!openBadCodes.length) return 0;
    const idx = productIndexOf(appState);
    return openBadCodes.filter(e => bestMatchFor(e.code, idx)).length;
  }, [appState, openBadCodes]);

  const nfStoreOptions = useMemo(() => {
    const opts = [...STORES];
    if (newForm.shop && !opts.includes(newForm.shop)) opts.push(newForm.shop);
    return opts;
  }, [newForm.shop]);

  const locOptionsForShop = useCallback(
    shopName => {
      const s = String(shopName || '').trim().toLowerCase();
      return [
        ...new Set(
          allSheets
            .filter(x => !s || x.shop.trim().toLowerCase() === s)
            .map(x => x.area)
            .filter(Boolean)
        )
      ];
    },
    [allSheets]
  );

  const nfExistingSheets = useMemo(() => {
    const shop = newForm.shop.trim();
    const date = newForm.date;
    if (!shop || !date) return [];
    return allSheets
      .filter(s => gkey(s) === gkeyOf(shop, date))
      .sort((a, b) => (a.created || 0) - (b.created || 0));
  }, [allSheets, newForm.shop, newForm.date]);

  // ---------- Actions ----------
  const clearManualEntry = useCallback(() => {
    clearTimeout(mFindAutoTimerRef.current);
    setPicked(null);
    setMFind('');
    setMQty('');
    setMDesc('');
    setMNewCode('');
    setMResultsOpen(false);
  }, []);

  const openNewForm = useCallback(
    (mode, preset = null) => {
      const s = stateRef.current;
      const current = s.sheets[s.currentId] || null;
      const adding = mode === 'add' && (preset || current);
      const base = preset || current;
      setClosePanelOpen(false);
      const shop = adding && base && base.shop ? base.shop : STORES[0];
      const date = adding && base && base.date ? base.date : today();
      setNewForm({ open: true, mode: adding ? 'add' : 'new', shop, date, loc: '' });
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
      setTimeout(() => {
        nfLocRef.current?.focus();
      }, 0);
    },
    []
  );

  const handleCreateSheet = useCallback(() => {
    const shop = newForm.shop.trim();
    const date = newForm.date;
    const loc = newForm.loc.trim();
    if (!shop) {
      showToast('Choose the store.');
      nfShopRef.current?.focus();
      return;
    }
    if (!date) {
      showToast('Choose the stocktake date.');
      nfDateRef.current?.focus();
      return;
    }
    if (!loc) {
      showToast(
        locsFor(stateRef.current, shop).length
          ? 'Choose the count location.'
          : 'This store has no locations yet. Add them under Serial list > Store locations.'
      );
      nfLocRef.current?.focus();
      return;
    }
    let createdSheet = null;
    let groupLen = 1;
    commitState(s => {
      createdSheet = makeSheet(s, { shop, date, area: loc });
      groupLen = groupOf(s, createdSheet).length;
    });
    setLastCode(null);
    clearManualEntry();
    setNewForm(prev => ({ ...prev, open: false }));
    setActiveTab('count');
    if (createdSheet) {
      showIdleFb(
        'New sheet',
        createdSheet.id,
        `Sheet ${groupLen} of this stock take · ${loc}. Scan or search a product to start counting.`
      );
    }
    setTimeout(() => focusEntry(), 0);
  }, [newForm, commitState, clearManualEntry, showIdleFb, showToast, focusEntry]);

  const handleOpenSheet = useCallback(
    id => {
      const s = stateRef.current;
      if (!s.sheets[id]) return;
      commitState(draft => {
        draft.currentId = id;
      });
      const sh = stateRef.current.sheets[id];
      setLastCode(null);
      clearManualEntry();
      setClosePanelOpen(false);
      setNewForm(prev => ({ ...prev, open: false }));
      setFixState(prev => ({ ...prev, open: false }));
      setLocEditOpen(false);
      setActiveTab('count');
      showIdleFb('Opened', id, `${sh.shop} · ${sh.area || 'no location'} · ${fmtDate(sh.date)}`);
      try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
    },
    [commitState, clearManualEntry, showIdleFb]
  );

  const quickFor = code => ({
    code,
    how: 'quick',
    label: `Not scanning the rest? Add more of ${code} by quantity:`
  });

  const setMultiBarcode = useCallback(
    (serial, on) => {
      commitState(s => {
        if (on) s.multi[serial] = true;
        else delete s.multi[serial];
        queueListOp(s, on ? { op: 'merge', multi: { [serial]: true } } : { op: 'merge', unmulti: [serial] });
      });
    },
    [commitState, queueListOp]
  );

  const performScan = useCallback(
    raw => {
      const s = stateRef.current;
      const sh = s.sheets[s.currentId];
      if (!sh || sh.status !== 'open') return;
      const serial = norm(raw);
      if (!serial) return;
      const code = lookupSerial(s, serial);

      if (!code && Object.prototype.hasOwnProperty.call(s.products, serial)) {
        showScanFb(
          'warn',
          'This is a product code, not a serial number. Nothing was counted.',
          '',
          serial,
          descOf(s, serial, sh),
          countFor(sh, serial),
          { code: serial, how: 'pcode', label: `Enter how many of ${serial} to add:` },
          { autoFocusQuick: true }
        );
        beep('warn', s.sound);
        return;
      }

      const multi = isMultiSerial(s, serial);
      if (!s.allowDup && !multi) {
        const g = groupOf(s, sh);
        const other = g.find(o => o.id !== sh.id && o.scans.some(x => x.serial === serial));
        if (other) {
          showScanFb(
            'warn',
            `Already counted on sheet ${g.indexOf(other) + 1} (${other.area || 'no location'}) of this stock take. Not added again.`,
            serial,
            code || 'Unknown serial',
            code ? descOf(s, code, sh) : '',
            null,
            code ? quickFor(code) : null,
            { offerMultiSerial: serial }
          );
          beep('warn', s.sound);
          return;
        }
      }

      const prev = sh.scans.find(x => x.serial === serial);
      if (prev && !s.allowDup && !multi) {
        showScanFb(
          'warn',
          'Already counted on this sheet. Not added again.',
          serial,
          prev.code || 'Unknown serial',
          prev.code ? descOf(s, prev.code, sh) : '',
          prev.code ? countFor(sh, prev.code) : null,
          prev.code ? quickFor(prev.code) : null,
          { offerMultiSerial: serial }
        );
        beep('warn', s.sound);
        return;
      }

      let newCount = null;
      let resolvedDesc = '';
      commitState(draft => {
        const dsh = draft.sheets[draft.currentId];
        dsh.scans.push({ id: makeUid(draft.device), serial, code, t: Date.now() });
        dsh.updated = Date.now();
        if (code) {
          newCount = countFor(dsh, code);
          resolvedDesc = descOf(draft, code, dsh);
        }
      });

      setLastCode(code);
      if (code) {
        showScanFb(
          'ok',
          multi ? 'Counted (this barcode counts every scan)' : 'Counted',
          serial,
          code,
          resolvedDesc,
          newCount,
          quickFor(code)
        );
        beep('ok', s.sound);
      } else {
        showScanFb(
          'bad',
          'Not on serial list. Saved under Unknown.',
          serial,
          'Unknown',
          'Assign it to a product in the Unknown tab, or add the product without scanning below.',
          null
        );
        beep('bad', s.sound);
      }
    },
    [commitState, showScanFb]
  );

  const addManualLine = useCallback(
    (code, qty, desc, how) => {
      const s = stateRef.current;
      const sh = s.sheets[s.currentId];
      if (!sh || sh.status !== 'open') return false;
      let totalAfter = 0;
      let descAfter = '';
      commitState(draft => {
        const dsh = draft.sheets[draft.currentId];
        const known = !!draft.products[code];
        const now = Date.now();
        dsh.manual.push({
          id: makeUid(draft.device),
          code,
          qty,
          desc: known ? '' : desc || '',
          how: how || 'manual',
          t: now
        });
        if (!known && desc) {
          draft.products[code] = desc;
          queueListOp(draft, { op: 'merge', products: { [code]: desc } });
        }
        const what =
          how === 'quick'
            ? 'Added by quantity after scan'
            : how === 'pcode'
              ? 'Added by quantity for scanned product code'
              : 'Line added';
        dsh.trail.push({
          t: now,
          msg: `${what}: ${code}${desc && !known ? ' (' + desc + ')' : ''} qty ${num(qty)}`
        });
        dsh.updated = now;
        totalAfter = countFor(dsh, code);
        descAfter = descOf(draft, code, dsh);
      });
      setLastCode(code);
      showScanFb(
        'ok',
        how === 'manual' ? `Added ${num(qty)}` : `Added ${num(qty)} more`,
        '',
        code,
        descAfter,
        totalAfter,
        quickFor(code)
      );
      return true;
    },
    [commitState, queueListOp, showScanFb]
  );

  // ---------- Manual search & pick ----------
  const manualSearchResults = useMemo(
    () => searchProducts(appState, mFind),
    [appState, mFind]
  );

  const applyPick = useCallback(p => {
    setPicked(p);
    setMResultsOpen(false);
    if (p.isNew) {
      setMNewCode(p.code || '');
      setMDesc(p.desc || '');
      setTimeout(() => {
        if (p.fromDesc) mNewCodeRef.current?.focus();
        else mDescRef.current?.focus();
      }, 0);
      return;
    }
    setMFind(p.code);
    setTimeout(() => mQtyRef.current?.focus(), 0);
  }, []);

  const resolveManualFind = useCallback(
    overrideText => {
      const text = String(overrideText ?? mFind).trim();
      if (!text) return null;
      if (picked && (picked.isNew ? picked.text === text : picked.code === norm(text))) return picked;
      const res = searchProducts(stateRef.current, text);
      const s = norm(text);
      const exact = res.find(r => r.why && (r.why === 'product code' || r.why.startsWith('barcode')));
      if (exact) {
        const p = { code: exact.code, isNew: false };
        applyPick(p);
        return p;
      }
      if (res.length === 1) {
        const p = { code: res[0].code, isNew: false };
        applyPick(p);
        return p;
      }
      if (!res.length) {
        const looksLikeBarcode = /^\d{8,}$/.test(s);
        const looksLikeCode = !looksLikeBarcode && !/\s/.test(text) && /\d/.test(text) && text.length <= 20;
        const p = {
          isNew: true,
          text,
          code: looksLikeCode ? s : '',
          desc: looksLikeCode || looksLikeBarcode ? '' : text,
          fromDesc: !looksLikeCode,
          barcode: looksLikeBarcode
        };
        applyPick(p);
        return p;
      }
      setMResultsOpen(true);
      return null;
    },
    [mFind, picked, applyPick]
  );

  const handleManualAdd = useCallback(() => {
    if (!isOpen) return;
    const liveFind = mFindRef.current ? mFindRef.current.value : mFind;
    const p = resolveManualFind(liveFind);
    if (!p) {
      if (liveFind.trim()) showToast('Pick the product from the list.');
      else {
        showToast('Scan or type a barcode, product code or description first.');
        mFindRef.current?.focus();
      }
      return;
    }
    const rawQty = mQtyRef.current ? mQtyRef.current.value : mQty;
    const qCheck = validateCountQty(rawQty, stateRef.current);
    if (!qCheck.ok) {
      if (qCheck.isBarcode) {
        setMQty('');
        if (mQtyRef.current) mQtyRef.current.value = '';
      }
      showToast(qCheck.error);
      mQtyRef.current?.focus();
      return;
    }
    const qty = qCheck.qty;
    let code = p.code;
    if (p.isNew) {
      code = norm(mNewCodeRef.current ? mNewCodeRef.current.value : mNewCode);
      if (!code) {
        showToast('Enter the product code.');
        mNewCodeRef.current?.focus();
        return;
      }
      if (code.length > 20) {
        showToast('That looks like a description, not a product code. Enter the code from your system.');
        mNewCodeRef.current?.focus();
        return;
      }
    }
    addManualLine(code, qty, p.isNew ? mDesc.trim() : '', 'manual');
    clearManualEntry();
    mFindRef.current?.focus();
  }, [isOpen, resolveManualFind, mFind, mQty, mNewCode, mDesc, addManualLine, clearManualEntry, showToast]);

  // ---------- Match & Fix Hand-Added Codes ----------
  const dropIfUnusedInDraft = useCallback(
    (draft, old) => {
      const used =
        Object.values(draft.mapping).includes(old) ||
        draft.prefixes.some(x => x.code === old) ||
        allSheetsOf(draft).some(
          s => s.scans.some(x => x.code === old) || s.manual.some(x => x.code === old)
        );
      if (!used && hasProduct(draft, old)) {
        delete draft.products[old];
        queueListOp(draft, { op: 'merge', deleteProducts: [old] });
      }
    },
    [queueListOp]
  );

  const openMatchPanel = useCallback(() => {
    const s = stateRef.current;
    const idx = productIndexOf(s);
    const items = badCodesOf(s, true).map(e => ({ ...e, m: bestMatchFor(e.code, idx) }));
    const checked = {};
    items.forEach((it, i) => {
      if (it.m && (it.m.kind === 'exact' || it.m.score >= 0.9)) checked[i] = true;
    });
    setMatchState({ open: true, doneResult: null, checked, includeClosed: false, items });
    setTimeout(() => {
      try { matchPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch {}
    }, 0);
  }, []);

  const applyMatchFixes = useCallback(() => {
    const { items, checked, includeClosed } = matchState;
    let lines = 0;
    let products = 0;
    let skipped = 0;
    commitState(draft => {
      const now = Date.now();
      items.forEach((it, i) => {
        if (!it.m || !checked[i]) return;
        let any = 0;
        allSheetsOf(draft).forEach(sh => {
          const isClosed = sh.status !== 'open';
          let n = 0;
          sh.manual.forEach(x => {
            if (x.code !== it.code) return;
            if (isClosed && !includeClosed) {
              skipped++;
              return;
            }
            x.code = it.m.p.code;
            x.desc = '';
            x.u = now;
            n++;
          });
          if (n) {
            sh.trail.push({
              t: now,
              msg: `Product code matched from the serial list: ${it.code} → ${it.m.p.code} (${it.m.p.desc}) on ${plural(n, 'line')} added by hand${isClosed ? ' (sheet is closed)' : ''}`
            });
            sh.updated = now;
            lines += n;
            any = 1;
          }
        });
        products += any;
        dropIfUnusedInDraft(draft, it.code);
      });
    });
    const left = badCodesOf(stateRef.current, includeClosed).length;
    setMatchState(prev => ({
      ...prev,
      doneResult: { lines, products, skipped, left }
    }));
  }, [matchState, commitState, dropIfUnusedInDraft]);

  const openFixPanel = useCallback(oldCode => {
    const s = stateRef.current;
    const sh = s.sheets[s.currentId];
    if (!sh || sh.status !== 'open') return;
    setFixState({
      open: true,
      oldCode,
      newCode: '',
      desc: descOf(s, oldCode, sh) || humanize(oldCode),
      resultsOpen: false,
      fixAllOpen: true
    });
    setTimeout(() => {
      try { fixPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
      fxCodeRef.current?.focus();
    }, 0);
  }, []);

  const applySingleFix = useCallback(() => {
    const { oldCode, newCode, desc: rawDesc, fixAllOpen } = fixState;
    const nc = norm(newCode);
    const desc = rawDesc.trim();
    if (!nc) {
      showToast('Enter the correct product code.');
      fxCodeRef.current?.focus();
      return;
    }
    if (nc.length > 20) {
      showToast('That looks like a description, not a product code.');
      fxCodeRef.current?.focus();
      return;
    }
    if (nc === oldCode) {
      commitState(draft => {
        if (desc) {
          draft.products[oldCode] = desc;
          queueListOp(draft, { op: 'merge', products: { [oldCode]: desc } });
        }
        const dsh = draft.sheets[draft.currentId];
        const now = Date.now();
        dsh.trail.push({ t: now, msg: `Description for ${oldCode} set to ${desc || '(blank)'}` });
        dsh.updated = now;
      });
      setFixState(prev => ({ ...prev, open: false }));
      showToast(`Description saved for ${oldCode}.`);
      return;
    }
    let total = 0;
    commitState(draft => {
      const dsh = draft.sheets[draft.currentId];
      const others = groupOf(draft, dsh).filter(
        s => s.id !== dsh.id && s.status === 'open' && s.manual.some(m => m.code === oldCode)
      );
      const targets = [dsh, ...(fixAllOpen ? others : [])];
      const now = Date.now();
      targets.forEach(s => {
        let n = 0;
        s.manual.forEach(m => {
          if (m.code === oldCode) {
            m.code = nc;
            m.desc = '';
            m.u = now;
            n++;
          }
        });
        if (n) {
          s.trail.push({
            t: now,
            msg: `Product code corrected from ${oldCode} to ${nc} on ${plural(n, 'line')} added by hand`
          });
          s.updated = now;
          total += n;
        }
      });
      if (desc && !draft.products[nc]) {
        draft.products[nc] = desc;
        queueListOp(draft, { op: 'merge', products: { [nc]: desc } });
      }
      dropIfUnusedInDraft(draft, oldCode);
    });
    setLastCode(nc);
    setFixState(prev => ({ ...prev, open: false }));
    showToast(`Fixed ${plural(total, 'line')}: ${oldCode} → ${nc}.`);
  }, [fixState, commitState, queueListOp, dropIfUnusedInDraft, showToast]);

  // ---------- Serial List Import ----------
  const loadSerialRows = useCallback(
    (raw, source) => {
      const rows = arrange(raw, LIST_SPECS, LIST_ORDER, listHeader);
      const good = rows.filter(r => norm(r[0]) && norm(r[1]));
      const prodOnly = rows.filter(r => !norm(r[0]) && norm(r[1]) && String(r[2] ?? '').trim());
      const missing = rows.length - good.length - prodOnly.length;
      const sci = good.filter(r => /^\d(\.\d+)?e\+?\d+$/i.test(norm(r[0])));

      if (!good.length && !prodOnly.length) {
        const sample = raw.slice(0, 3).map(r => r.slice(0, 4).join(' | '));
        setImportBanner({
          kind: 'bad',
          emptyError: true,
          source,
          sample
        });
        return;
      }

      let n = 0;
      let rOpen = null;
      let pClosed = null;

      commitState(draft => {
        const wasExample = draft.example;
        n = good.length ? applyRows(draft, good, draft.example ? 'replace' : importMode) : 0;
        if (!good.length && draft.example) {
          draft.mapping = {};
          draft.prefixes = [];
          draft.products = {};
        }
        prodOnly.forEach(r => {
          draft.products[norm(r[1])] = String(r[2]).trim();
        });
        draft.example = false;

        if (good.length && (importMode === 'replace' || wasExample)) {
          queueListOp(draft, {
            op: 'replace',
            mapping: { ...draft.mapping },
            prefixes: [...draft.prefixes],
            products: { ...draft.products },
            multi: { ...draft.multi }
          });
        } else {
          const d = { op: 'merge', mapping: {}, prefixes: [], products: {}, multi: {} };
          good.forEach(r => {
            const sr = norm(r[0]);
            const c = norm(r[1]);
            if (sr.endsWith('*')) d.prefixes.push({ prefix: sr.slice(0, -1), code: c });
            else d.mapping[sr] = c;
            d.products[c] = draft.products[c] || '';
            if (isYes(r[3])) d.multi[sr] = true;
          });
          prodOnly.forEach(r => {
            d.products[norm(r[1])] = String(r[2]).trim();
          });
          queueListOp(draft, d);
        }

        const openS = allSheetsOf(draft).filter(sh => sh.status === 'open');
        const closedS = allSheetsOf(draft).filter(sh => sh.status !== 'open');
        rOpen = rematchSheets(draft, openS);
        pClosed = rematchPreview(draft, closedS);
      });

      const codes = new Set(good.map(r => norm(r[1]))).size;
      const badAfter = badCodesOf(stateRef.current, true).length;
      const notes = [];
      if (missing) {
        notes.push(
          `${missing} row${missing > 1 ? 's were' : ' was'} skipped because the product code was blank, or both the serial and description were blank.`
        );
      }
      if (prodOnly.length && good.length) {
        notes.push(
          `${prodOnly.length.toLocaleString()} product${prodOnly.length === 1 ? '' : 's'} without serials also loaded. Find them by description under Add lines without scanning.`
        );
      }
      if (prodOnly.length && !good.length) {
        notes.push('No serials were in this file, so your existing serials were kept.');
      }
      if (sci.length) {
        notes.push({
          type: 'sci',
          count: sci.length,
          sample: sci[0][0]
        });
      }
      if (rOpen && rOpen.total) {
        notes.push(
          `Open count sheets updated: ${rematchText(rOpen)} on ${plural(rOpen.affected.length, 'sheet')}.`
        );
      }
      if (rOpen && rOpen.lost) {
        notes.push(
          "Scans that are no longer on the list are in each sheet's Unknown tab, where you can assign them to a product."
        );
      }
      if (badAfter) {
        notes.push({
          type: 'badAfter',
          count: badAfter
        });
      }

      const headline = good.length
        ? `Loaded ${n.toLocaleString()} serials for ${codes.toLocaleString()} product${codes === 1 ? '' : 's'}`
        : `Loaded ${prodOnly.length.toLocaleString()} product${prodOnly.length === 1 ? '' : 's'} without serials`;

      setImportBanner({
        kind: notes.length && (missing || sci.length || (rOpen && rOpen.lost)) ? 'warn' : 'ok',
        headline,
        source,
        notes,
        closedPreview: pClosed && pClosed.total ? pClosed : null,
        closedDoneText: null
      });
    },
    [importMode, commitState, queueListOp]
  );

  const handleSerialFile = useCallback(
    file => {
      if (!file) return;
      setImportBanner({ kind: '', readingName: file.name });
      readUploadedFile(
        file,
        rows => loadSerialRows(rows, file.name),
        errMsg => setImportBanner({ kind: 'bad', errorText: errMsg })
      );
    },
    [loadSerialRows]
  );

  // ---------- Backup Restore ----------
  const handleRestoreFile = useCallback(
    file => {
      if (!file) return;
      const fail = () =>
        setRestoreStatus({
          kind: 'bad',
          fileName: file.name
        });
      const r = new FileReader();
      r.onload = () => {
        let d = null;
        try {
          const j = JSON.parse(r.result);
          d = j && j.app === 'serial-stocktake' ? j.data : null;
        } catch {
          d = null;
        }
        if (!d || typeof d.sheets !== 'object') {
          fail();
          return;
        }
        d = migrateState(d);
        let added = 0;
        let updated = 0;
        let listAdded = 0;
        commitState(draft => {
          const listBefore = Object.keys(draft.mapping).length;
          (d.order || Object.keys(d.sheets)).forEach(id => {
            const sh = d.sheets[id];
            if (!sh) return;
            if (!draft.sheets[id]) {
              draft.sheets[id] = sh;
              draft.order.push(id);
              sh.trail.push({ t: Date.now(), msg: `Restored from backup file ${file.name}` });
              added++;
            } else {
              const before = JSON.stringify(draft.sheets[id]);
              const mg = mergeSheet(draft.sheets[id], sh);
              if (JSON.stringify(mg) !== before) {
                mg.updated = Date.now();
                draft.sheets[id] = mg;
                updated++;
              }
            }
          });
          Object.entries(d.groupSystem || {}).forEach(([k, v]) => {
            const g = (draft.groupSystem[k] = draft.groupSystem[k] || {});
            Object.entries(v).forEach(([c, q]) => {
              if (!(c in g)) g[c] = q;
            });
          });
          if (!d.example && (Object.keys(d.mapping || {}).length || (d.prefixes || []).length)) {
            if (draft.example) {
              draft.mapping = {};
              draft.prefixes = [];
              draft.products = {};
              draft.example = false;
            }
            Object.assign(draft.mapping, d.mapping || {});
            (d.prefixes || []).forEach(p => {
              draft.prefixes = draft.prefixes.filter(x => x.prefix !== p.prefix);
              draft.prefixes.push(p);
            });
            draft.prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
            Object.entries(d.products || {}).forEach(([c, v]) => {
              if (v || !(c in draft.products)) draft.products[c] = v || draft.products[c] || '';
            });
            Object.assign(draft.multi, d.multi || {});
            queueListOp(draft, {
              op: 'merge',
              mapping: d.mapping || {},
              prefixes: d.prefixes || [],
              products: d.products || {},
              multi: d.multi || {}
            });
          }
          if (!draft.sheets[draft.currentId] && draft.order.length) {
            draft.currentId = draft.order[draft.order.length - 1];
          }
          listAdded = Object.keys(draft.mapping).length - listBefore;
        });
        setRestoreStatus({ kind: 'ok', added, updated, listAdded });
      };
      r.readAsText(file);
    },
    [commitState, queueListOp]
  );

  // ---------- Export Callbacks ----------
  const exportCallbacks = useMemo(
    () => ({
      onToast: showToast,
      onCopyFallback: text => {
        setCopyFallbackText(text);
        setTimeout(() => {
          try { copyAreaRef.current?.scrollIntoView({ behavior: 'smooth' }); } catch {}
        }, 0);
      },
      onLogExport: (what, sheetIds) => {
        commitState(draft => {
          const now = Date.now();
          (sheetIds || [draft.currentId]).forEach(id => {
            const sh = draft.sheets[id];
            if (sh) {
              sh.trail.push({ t: now, msg: `Exported ${what}` });
              sh.updated = now;
            }
          });
        });
      }
    }),
    [commitState, showToast]
  );

  // ---------- Computed Views for Tabs ----------
  const closeChecks = useMemo(() => {
    if (!closePanelOpen || !cur) return [];
    const own = aggregate(appState, [cur], null);
    const t = totalsOf(own);
    const unk = new Set(cur.scans.filter(s => !s.code).map(s => s.serial)).size;
    const missing = SIGNERS.filter(([k]) => !cur.signoff[k]).map(([, l]) => l);
    const checks = [
      {
        ok: t.counted !== 0,
        text: t.counted
          ? `${num(t.counted)} units counted on ${plural(own.filter(l => l.counted).length, 'product')}.`
          : 'Nothing has been counted on this sheet.'
      }
    ];
    if (unk) {
      checks.push({
        ok: false,
        text: `${plural(unk, 'unknown serial')} not included in the count. Assign them in the Unknown tab first if they should count.`
      });
    }
    const badN = own.filter(l => looksWrong(appState, l)).length;
    if (badN) {
      checks.push({
        ok: false,
        text: `${plural(badN, 'line')} added by hand ${badN === 1 ? 'has' : 'have'} a product code that isn't on your list. Use Fix code on the count sheet first.`
      });
    }
    checks.push(
      missing.length
        ? { ok: false, text: `Sign-off names not filled in: ${missing.join(', ')}.` }
        : { ok: true, text: 'All sign-off names filled in.' }
    );
    return checks;
  }, [closePanelOpen, appState, cur]);

  const logEntries = useMemo(() => {
    if (!cur) return [];
    return [
      ...cur.scans.map((s, i) => ({ kind: 'scan', i, t: s.t, serial: s.serial, code: s.code, qty: 1 })),
      ...cur.manual.map((m, i) => ({ kind: 'manual', i, t: m.t, serial: '', code: m.code, qty: m.qty, how: m.how }))
    ]
      .sort((a, b) => b.t - a.t)
      .slice(0, 400);
  }, [cur]);

  const trailEntries = useMemo(() => {
    if (!cur) return [];
    const first = cur.scans[0];
    const last = cur.scans[cur.scans.length - 1];
    const extra = first
      ? [
          { t: first.t, msg: 'First scan' },
          ...(last !== first ? [{ t: last.t, msg: `Latest scan (${cur.scans.length} scans in total)` }] : [])
        ]
      : [];
    return [...cur.trail, ...extra].sort((a, b) => b.t - a.t);
  }, [cur]);

  const filteredGroups = useMemo(() => {
    const f = sheetFilter.trim().toLowerCase();
    return groupsOf(appState).filter(
      g =>
        !f ||
        g.sheets.some(s =>
          `${s.id} ${s.shop} ${s.area} ${s.date} ${fmtDate(s.date)}`.toLowerCase().includes(f)
        )
    );
  }, [appState, sheetFilter]);

  const totalProductCount = useMemo(
    () => Object.keys(appState.products).length,
    [appState.products]
  );

  const totalSerialCount = useMemo(
    () => appState.prefixes.length + Object.keys(appState.mapping).length,
    [appState.prefixes, appState.mapping]
  );

  const catalogRows = useMemo(() => {
    if (activeTab !== 'list') return [];
    const covered = new Set();
    const out = [];
    appState.prefixes.forEach(p => {
      covered.add(p.code);
      out.push({
        id: `p:${p.prefix}`,
        kind: 'prefix',
        code: p.code,
        desc: appState.products[p.code] || '',
        serial: `${p.prefix}*`
      });
    });
    Object.entries(appState.mapping).forEach(([s, c]) => {
      covered.add(c);
      out.push({
        id: `s:${s}`,
        kind: 'serial',
        code: c,
        desc: appState.products[c] || '',
        serial: s
      });
    });
    Object.entries(appState.products).forEach(([c, desc]) => {
      if (!covered.has(c)) {
        out.push({
          id: `c:${c}`,
          kind: 'product',
          code: c,
          desc: desc || '',
          serial: ''
        });
      }
    });
    out.sort((a, b) => byCode(a.code, b.code) || byCode(a.serial, b.serial));
    return out;
  }, [activeTab, appState.prefixes, appState.mapping, appState.products]);

  const withoutSerialCount = useMemo(
    () => catalogRows.filter(r => r.kind === 'product').length,
    [catalogRows]
  );

  const filteredCatalogRows = useMemo(() => {
    const f = listFilter.trim().toLowerCase();
    if (!f) return catalogRows;
    return catalogRows.filter(
      r =>
        r.code.toLowerCase().includes(f) ||
        r.desc.toLowerCase().includes(f) ||
        r.serial.toLowerCase().includes(f)
    );
  }, [catalogRows, listFilter]);

  const handleAddCatalogProduct = useCallback(() => {
    const code = norm(newProdDraft.code);
    const desc = newProdDraft.desc.trim();
    const serial = norm(newProdDraft.serial);
    if (!code) {
      showToast('Enter the product code.');
      return;
    }
    if (code.length > 20) {
      showToast('That looks like a description, not a product code.');
      return;
    }
    if (serial === '*') {
      showToast('Enter digits before * for a prefix rule, or leave the barcode blank.');
      return;
    }

    commitState(draft => {
      const wasExample = draft.example;
      if (wasExample) {
        draft.mapping = {};
        draft.prefixes = [];
        draft.products = {};
        draft.multi = {};
        draft.example = false;
      }
      draft.products[code] = desc || draft.products[code] || '';
      if (serial) {
        if (serial.endsWith('*')) {
          const px = serial.slice(0, -1);
          draft.prefixes = draft.prefixes.filter(x => x.prefix !== px);
          draft.prefixes.push({ prefix: px, code });
          draft.prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
        } else {
          draft.mapping[serial] = code;
        }
      }

      if (wasExample) {
        queueListOp(draft, {
          op: 'replace',
          mapping: { ...draft.mapping },
          prefixes: [...draft.prefixes],
          products: { ...draft.products },
          multi: { ...draft.multi }
        });
      } else {
        const op = { op: 'merge', setProducts: { [code]: draft.products[code] }, mapping: {}, prefixes: [] };
        if (serial) {
          if (serial.endsWith('*')) op.prefixes.push({ prefix: serial.slice(0, -1), code });
          else op.mapping[serial] = code;
        }
        queueListOp(draft, op);
      }

      if (serial) {
        rematchSheets(
          draft,
          allSheetsOf(draft).filter(sh => sh.status === 'open')
        );
      }
    });

    setNewProdDraft({ code: '', desc: '', serial: '' });
    setAddProdOpen(false);
    showToast(`Saved product ${code}.`);
  }, [newProdDraft, commitState, queueListOp, showToast]);

  const handleSaveEditedRow = useCallback(() => {
    if (!editingRow) return;
    const newCode = norm(editingRow.code);
    const newDesc = editingRow.desc.trim();
    const newSerial = norm(editingRow.serial);
    if (!newCode) {
      showToast('Product code cannot be blank.');
      return;
    }
    if (newCode.length > 20) {
      showToast('That looks like a description, not a product code.');
      return;
    }
    if (newSerial === '*') {
      showToast('Enter characters before * for a prefix rule, or leave blank.');
      return;
    }

    const { origKind, origCode, origSerial } = editingRow;

    commitState(draft => {
      draft.example = false;
      const op = {
        op: 'merge',
        setProducts: {},
        deleteProducts: [],
        mapping: {},
        deleteSerials: [],
        prefixes: [],
        deletePrefixes: [],
        multi: {}
      };

      const wasMulti = origSerial && !!draft.multi[origSerial];

      if (origKind === 'serial' && origSerial !== newSerial) {
        delete draft.mapping[origSerial];
        delete draft.multi[origSerial];
        op.deleteSerials.push(origSerial);
      } else if (origKind === 'prefix' && origSerial !== newSerial) {
        const oldPx = origSerial.slice(0, -1);
        draft.prefixes = draft.prefixes.filter(x => x.prefix !== oldPx);
        delete draft.multi[origSerial];
        op.deletePrefixes.push(oldPx);
      }

      if (newSerial) {
        if (newSerial.endsWith('*')) {
          const px = newSerial.slice(0, -1);
          draft.prefixes = draft.prefixes.filter(x => x.prefix !== px);
          draft.prefixes.push({ prefix: px, code: newCode });
          draft.prefixes.sort((a, b) => b.prefix.length - a.prefix.length);
          op.prefixes.push({ prefix: px, code: newCode });
        } else {
          draft.mapping[newSerial] = newCode;
          op.mapping[newSerial] = newCode;
        }
        if (wasMulti) {
          draft.multi[newSerial] = true;
          op.multi[newSerial] = true;
        }
      }

      draft.products[newCode] = newDesc;
      op.setProducts[newCode] = newDesc;

      if (newCode !== origCode) {
        const stillUsedInList =
          Object.values(draft.mapping).includes(origCode) ||
          draft.prefixes.some(p => p.code === origCode);
        if (!stillUsedInList) {
          delete draft.products[origCode];
          op.deleteProducts.push(origCode);
        }
      }

      queueListOp(draft, op);

      if (origSerial !== newSerial || origCode !== newCode) {
        rematchSheets(
          draft,
          allSheetsOf(draft).filter(sh => sh.status === 'open')
        );
      }
    });

    setEditingRow(null);
    showToast(`Updated ${newCode}.`);
  }, [editingRow, commitState, queueListOp, showToast]);

  const handleDeleteCatalogRow = useCallback(
    row => {
      commitState(draft => {
        const op = {
          op: 'merge',
          deleteProducts: [],
          deleteSerials: [],
          deletePrefixes: []
        };

        if (row.kind === 'serial') {
          delete draft.mapping[row.serial];
          delete draft.multi[row.serial];
          op.deleteSerials.push(row.serial);
        } else if (row.kind === 'prefix') {
          const px = row.serial.slice(0, -1);
          draft.prefixes = draft.prefixes.filter(x => x.prefix !== px);
          delete draft.multi[row.serial];
          op.deletePrefixes.push(px);
        }

        const stillHasBarcodes =
          Object.values(draft.mapping).includes(row.code) ||
          draft.prefixes.some(p => p.code === row.code);

        if (row.kind === 'product' || !stillHasBarcodes) {
          delete draft.products[row.code];
          op.deleteProducts.push(row.code);
        }

        queueListOp(draft, op);

        if (row.serial) {
          rematchSheets(
            draft,
            allSheetsOf(draft).filter(sh => sh.status === 'open')
          );
        }
      });

      setDeletingRowId(null);
      showToast(`Deleted ${row.serial ? `${row.serial} (${row.code})` : row.code}.`);
    },
    [commitState, queueListOp, showToast]
  );

  const multiBarcodeKeys = useMemo(() => Object.keys(appState.multi).sort(), [appState.multi]);

  const fixResults = useMemo(
    () => (fixState.open && fixState.newCode.trim() ? searchProducts(appState, fixState.newCode) : []),
    [appState, fixState.open, fixState.newCode]
  );

  // Mobile compact scan view (auto-enabled on <=640px screens; expandable via Details button)
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(max-width: 640px)').matches : false
  );
  const [mobileFullView, setMobileFullView] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 640px)');
    const onChange = e => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    if (mq.addEventListener) mq.addEventListener('change', onChange);
    else mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener('change', onChange);
      else mq.removeListener(onChange);
    };
  }, []);

  const mobileCompact = isMobile && !mobileFullView && !!cur && !newForm.open;

  const pendingSyncCount = pendingCountOf(appState);

  if (!ready) return null;

  const feedbackBanner = cur && (
    <div
      key={fb.flashId}
      className={`feedback ${fb.kind} ${fb.flashId > 0 ? 'flash' : ''}`}
      id="fb"
      aria-live="polite"
    >
      <div className="k">{fb.label}</div>
      {fb.kind === 'idle' ? (
        <>
          <div className="code">{fb.code}</div>
          <div className="desc sub">{fb.desc}</div>
        </>
      ) : (
        <>
          <div>
            <span className="code">{fb.code}</span>
            {fb.serial ? <span className="serial"> · {fb.serial}</span> : null}
          </div>
          <div className="desc">{fb.desc}</div>
          {fb.tally !== null && (
            <div className="tally">
              <b>{num(fb.tally)}</b>
              <span>on this sheet</span>
            </div>
          )}
          {fb.quick && isOpen && (
            <div className="quick">
              <label htmlFor="qQty">{fb.quick.label}</label>
              <span className="qrow">
                <input
                  ref={quickQtyRef}
                  type="number"
                  id="qQty"
                  step="any"
                  inputMode="decimal"
                  placeholder="Qty"
                  value={quickQty}
                  onChange={e => setQuickQty(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.keyCode === 13) {
                      e.preventDefault();
                      const qCheck = validateCountQty(e.currentTarget.value, stateRef.current);
                      if (!qCheck.ok) {
                        if (qCheck.isBarcode) {
                          setQuickQty('');
                          e.currentTarget.value = '';
                        }
                        showToast(qCheck.error);
                        quickQtyRef.current?.focus();
                        return;
                      }
                      addManualLine(fb.quick.code, qCheck.qty, '', fb.quick.how);
                      focusEntry();
                    }
                  }}
                />
                <button
                  className="btn small primary"
                  type="button"
                  id="qAdd"
                  onClick={() => {
                    const rawQ = quickQtyRef.current ? quickQtyRef.current.value : quickQty;
                    const qCheck = validateCountQty(rawQ, stateRef.current);
                    if (!qCheck.ok) {
                      if (qCheck.isBarcode) {
                        setQuickQty('');
                        if (quickQtyRef.current) quickQtyRef.current.value = '';
                      }
                      showToast(qCheck.error);
                      quickQtyRef.current?.focus();
                      return;
                    }
                    addManualLine(fb.quick.code, qCheck.qty, '', fb.quick.how);
                    focusEntry();
                  }}
                >
                  Add
                </button>
              </span>
            </div>
          )}
          {fb.offerMultiSerial && isOpen && (
            <div className="quick">
              <span>Is this barcode the same on every unit?</span>
              <button
                className="btn small"
                type="button"
                id="mkMulti"
                onClick={() => {
                  const s = fb.offerMultiSerial;
                  setMultiBarcode(s, true);
                  showToast(`${s} now counts every scan, on every device.`);
                  performScan(s);
                  focusEntry();
                }}
              >
                Count every scan of {fb.offerMultiSerial}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );

  return (
    <>
      <div className={`wrap${mobileCompact ? ' m-compact' : ''}`}>
        {isMobile && cur && !newForm.open && (
          <div className={`mbar ${syncMeta.on ? (syncMeta.online ? 'ok' : 'off') : ''}`}>
            {syncMeta.on && <span className="dot" aria-hidden="true"></span>}
            <div className="mmeta">
              <div className="mtitle">
                {cur.id} · {locLabel(appState, cur.shop, cur.area)}
              </div>
              <div className="msub">
                {num(curTotalsOwn.counted)} units · {curLinesOwn.filter(l => l.counted).length} products
                {!isOpen ? ' · Closed' : syncMeta.on && !syncMeta.online ? ' · Offline' : ''}
              </div>
            </div>
            <button
              className="btn small"
              type="button"
              onClick={() => setMobileFullView(v => !v)}
            >
              {mobileFullView ? 'Scan view' : 'Details'}
            </button>
          </div>
        )}

        {!mobileCompact && (
          <div className="topbar">
            <div>
              <h1>Serial Stock Take</h1>
              <div className="sub">
                Count stock by store and location, and keep every count sheet numbered and on record.
              </div>
            </div>
          </div>
        )}

        {syncMeta.on && !mobileCompact && (
          <div className={`syncbar ${syncMeta.online ? 'ok' : 'off'}`} id="syncBar">
            <span className="dot" aria-hidden="true"></span>
            <span className="grow" id="syncText">
              {syncMeta.online ? (
                <>
                  <b>Connected to the stock take server</b> · {plural(syncMeta.devices.length, 'device')} connected ·{' '}
                  {pendingSyncCount ? 'sending changes…' : 'all changes saved'}
                </>
              ) : (
                <>
                  <b>Can&apos;t reach the stock take server.</b>{' '}
                  {pendingSyncCount ? `${plural(pendingSyncCount, 'change')} waiting. ` : ''}
                  Keep counting. Changes send when the connection is back.
                  {syncMeta.lastOk ? ` Last connected ${ago(syncMeta.lastOk)}.` : ''}
                </>
              )}
            </span>
            <label htmlFor="devName">
              This device{' '}
              <CommitInput
                id="devName"
                placeholder="e.g. Tablet 1 or Jeff"
                value={appState.sync?.name || ''}
                onCommit={val => {
                  const trimmed = val.trim();
                  if (trimmed !== (stateRef.current.sync?.name || '')) {
                    commitState(draft => {
                      draft.sync.name = trimmed;
                    });
                  }
                }}
              />
            </label>
          </div>
        )}

        {/* New sheet form */}
        {newForm.open && (
          <section className="form" id="newForm">
            <h2 id="nfTitle">
              {newForm.mode === 'add' && cur ? 'Add a count sheet to this stock take' : 'Start a new stock take'}
            </h2>
            <p className="note">
              A stock take is all the count sheets for one store on one date. Create one sheet per location or per counter, as many as you need.
            </p>
            <div className="fgrid">
              <div className="field">
                <label className="lbl" htmlFor="nfShop">Store</label>
                <select
                  ref={nfShopRef}
                  id="nfShop"
                  value={newForm.shop}
                  onChange={e => setNewForm(prev => ({ ...prev, shop: e.target.value, loc: '' }))}
                >
                  {nfStoreOptions.map(s => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="lbl" htmlFor="nfDate">Stocktake date</label>
                <input
                  ref={nfDateRef}
                  type="date"
                  id="nfDate"
                  value={newForm.date}
                  onChange={e => setNewForm(prev => ({ ...prev, date: e.target.value }))}
                />
              </div>
              <div className="field">
                <label className="lbl" htmlFor="nfLoc">Count location</label>
                <select
                  ref={nfLocRef}
                  id="nfLoc"
                  value={newForm.loc}
                  onChange={e => setNewForm(prev => ({ ...prev, loc: e.target.value }))}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleCreateSheet();
                    }
                  }}
                >
                  <option value="">
                    {locsFor(appState, newForm.shop).length
                      ? 'Choose location…'
                      : 'No locations set up for this store'}
                  </option>
                  {locsFor(appState, newForm.shop).map(l => (
                    <option key={l.code} value={l.code}>
                      {l.name ? `${l.name} (${l.code})` : l.code}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="sub" id="nfInfo">
              {nfExistingSheets.length ? (
                <>
                  This stock take already has {plural(nfExistingSheets.length, 'sheet')}:{' '}
                  {nfExistingSheets.map((s, idx) => (
                    <React.Fragment key={s.id}>
                      {idx > 0 ? ' ' : ''}
                      <span className={`pill ${s.status === 'open' ? 'ok' : 'muted'}`}>
                        {s.id} · {locLabel(appState, s.shop, s.area)}
                      </span>
                    </React.Fragment>
                  ))}
                  . The new sheet will be sheet {nfExistingSheets.length + 1}.
                </>
              ) : newForm.shop.trim() && newForm.date ? (
                'This starts a new stock take with sheet 1. Add more sheets later for other locations or counters.'
              ) : null}
            </div>
            <div className="toolbar">
              <button className="btn primary" type="button" id="nfCreate" onClick={handleCreateSheet}>
                Create count sheet
              </button>
              {cur && (
                <button
                  className="btn"
                  type="button"
                  id="nfCancel"
                  onClick={() => setNewForm(prev => ({ ...prev, open: false }))}
                >
                  Cancel
                </button>
              )}
              <span className="sub" id="nfNext">
                Next sheet number: ST-{appState.device}-{pad(appState.seq + 1, 4)}
              </span>
            </div>
          </section>
        )}

        {/* Current sheet header */}
        {cur && !mobileCompact && (
          <section className="sheethead" id="sheetHead">
            <div className="hgrid">
              <div>
                <div className="lbl">Sheet number</div>
                <div className="v no" id="hNo">{cur.id}</div>
                <div className="sub" id="hSeq">
                  Sheet {curSeqIdx + 1} of {curGroup.length} in this stock take
                </div>
              </div>
              <div>
                <div className="lbl">Store</div>
                <div className="v" id="hShop">{cur.shop || '—'}</div>
              </div>
              <div>
                <div className="lbl">Stocktake date</div>
                <div className="v" id="hDate">{fmtDate(cur.date)}</div>
              </div>
              <div>
                <div className="lbl">Count location</div>
                <div className={`v ${!cur.area || !onLocList(appState, cur) ? 'missing' : ''}`} id="hLoc">
                  {cur.area
                    ? locLabel(appState, cur.shop, cur.area) +
                      (onLocList(appState, cur) ? '' : ' (not on the location list)')
                    : 'Not set'}
                </div>
                {isOpen && !locEditOpen && (
                  <button
                    className="linkbtn"
                    type="button"
                    id="locEdit"
                    onClick={() => {
                      setLocDraft(cur.area || '');
                      setLocEditOpen(true);
                      setTimeout(() => locInputRef.current?.focus(), 0);
                    }}
                  >
                    Change location
                  </button>
                )}
                {isOpen && locEditOpen && (
                  <div className="locform" id="locForm">
                    <select
                      ref={locInputRef}
                      id="locInput"
                      aria-label="Count location"
                      value={locDraft}
                      onChange={e => setLocDraft(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const v = locDraft.trim();
                          if (!v) {
                            showToast('Choose the count location.');
                            locInputRef.current?.focus();
                            return;
                          }
                          if (v !== cur.area) {
                            commitState(draft => {
                              const dsh = draft.sheets[draft.currentId];
                              const now = Date.now();
                              dsh.trail.push({
                                t: now,
                                msg: `Count location changed from ${dsh.area || '(none)'} to ${v}`
                              });
                              dsh.area = v;
                              dsh.mu = now;
                              dsh.updated = now;
                            });
                          }
                          setLocEditOpen(false);
                        }
                        if (e.key === 'Escape') setLocEditOpen(false);
                      }}
                    >
                      <option value="">
                        {locsFor(appState, cur.shop).length
                          ? 'Choose location…'
                          : 'No locations set up for this store'}
                      </option>
                      {cur.area && !onLocList(appState, cur) && (
                        <option value={cur.area}>{cur.area} (not on the location list)</option>
                      )}
                      {locsFor(appState, cur.shop).map(l => (
                        <option key={l.code} value={l.code}>
                          {l.name ? `${l.name} (${l.code})` : l.code}
                        </option>
                      ))}
                    </select>
                    <button
                      className="btn small primary"
                      type="button"
                      id="locSave"
                      onClick={() => {
                        const v = locDraft.trim();
                        if (!v) {
                          showToast('Choose the count location.');
                          locInputRef.current?.focus();
                          return;
                        }
                        if (v !== cur.area) {
                          commitState(draft => {
                            const dsh = draft.sheets[draft.currentId];
                            const now = Date.now();
                            dsh.trail.push({
                              t: now,
                              msg: `Count location changed from ${dsh.area || '(none)'} to ${v}`
                            });
                            dsh.area = v;
                            dsh.mu = now;
                            dsh.updated = now;
                          });
                        }
                        setLocEditOpen(false);
                      }}
                    >
                      Save
                    </button>
                    <button className="btn small" type="button" id="locCancel" onClick={() => setLocEditOpen(false)}>
                      Cancel
                    </button>
                  </div>
                )}
              </div>
              <div>
                <div className="lbl">Status</div>
                <div className="v" id="hStatus">
                  {isOpen ? <span className="pill ok">Open</span> : <span className="pill muted">Closed</span>}
                </div>
              </div>
            </div>
            <div className="hacts">
              <label className="switch" htmlFor="switchSel">
                Switch sheet{' '}
                <select
                  id="switchSel"
                  value={cur.id}
                  onChange={e => {
                    const v = e.target.value;
                    if (v === '__all') setActiveTab('sheets');
                    else if (v && v !== cur.id) handleOpenSheet(v);
                  }}
                >
                  {curGroup.map((s, i) => (
                    <option key={s.id} value={s.id}>
                      Sheet {i + 1} · {locLabel(appState, s.shop, s.area)}
                      {s.status === 'open' ? '' : ' (closed)'}
                    </option>
                  ))}
                  <option value="__all">All sheets…</option>
                </select>
              </label>
              <span className="grow"></span>
              <button className="btn small" type="button" id="addSheetBtn" onClick={() => openNewForm('add')}>
                + Add sheet to this stock take
              </button>
              <button className="btn small" type="button" id="newTakeBtn" onClick={() => openNewForm('new')}>
                New stock take
              </button>
              {isOpen && (
                <button
                  className="btn small danger"
                  type="button"
                  id="closeHdrBtn"
                  onClick={() => {
                    setClosePanelOpen(true);
                    setTimeout(() => {
                      try { closePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
                    }, 0);
                  }}
                >
                  Close sheet
                </button>
              )}
            </div>
          </section>
        )}

        {/* Close sheet confirmation panel */}
        {isOpen && closePanelOpen && cur && (
          <section className="closepanel" id="closePanel" ref={closePanelRef}>
            <h2>Close sheet {cur.id} · {cur.area || 'no location'}?</h2>
            <p className="note">
              Scanning and edits will be locked. You can still view and export it, and reopen it if a correction is needed. Reopening is recorded in the date trail.
            </p>
            <ul className="checks">
              {closeChecks.map((c, idx) => (
                <li key={idx} className={c.ok ? 'ok' : 'warn'}>
                  {c.text}
                </li>
              ))}
            </ul>
            <div className="toolbar">
              <button
                className="btn danger"
                type="button"
                id="closeYes"
                onClick={() => {
                  const closedId = cur.id;
                  commitState(draft => {
                    const dsh = draft.sheets[draft.currentId];
                    const now = Date.now();
                    dsh.status = 'closed';
                    dsh.mu = now;
                    dsh.trail.push({ t: now, msg: 'Sheet closed and locked' });
                    dsh.updated = now;
                  });
                  setClosePanelOpen(false);
                  showToast(`${closedId} closed.`);
                  showIdleFb('Closed', closedId, 'This sheet is locked. Add another sheet for the next location, or export it.');
                  try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
                }}
              >
                Close sheet
              </button>
              <button className="btn" type="button" id="closeNo" onClick={() => setClosePanelOpen(false)}>
                Keep counting
              </button>
            </div>
          </section>
        )}

        {/* Closed sheet notice */}
        {cur && !isOpen && (
          <section className="closednote" id="closedNote">
            <span>This sheet is closed. Counting and edits are locked. You can still view and export it.</span>
            <span className="toolbar">
              <button className="btn small primary" type="button" id="addAfterClose" onClick={() => openNewForm('add')}>
                + Add another sheet
              </button>
              <button
                className="btn small"
                type="button"
                id="reopenBtn"
                onClick={() => {
                  commitState(draft => {
                    const dsh = draft.sheets[draft.currentId];
                    const now = Date.now();
                    dsh.status = 'open';
                    dsh.mu = now;
                    dsh.trail.push({ t: now, msg: 'Sheet reopened for corrections' });
                    dsh.updated = now;
                  });
                  showIdleFb('Reopened', cur.id, 'This sheet is open for corrections. Close it again when you are done.');
                }}
              >
                Reopen sheet
              </button>
            </span>
          </section>
        )}

        {/* Live Feedback (above tabs on desktop / full view; placed right under Count stock in mobile scan view) */}
        {!mobileCompact && feedbackBanner}

        {/* Stats */}
        {cur && !mobileCompact && (
          <div className="stats" id="stats">
            <div className="stat">
              <b id="sTotal">{num(curTotalsOwn.counted)}</b>
              <span>Units on this sheet</span>
            </div>
            <div className="stat">
              <b id="sTake">{num(curTakeUnits)}</b>
              <span>Units in this stock take</span>
            </div>
            <div className="stat">
              <b id="sProducts">{curLinesOwn.filter(l => l.counted).length}</b>
              <span>Products</span>
            </div>
            <div className="stat" id="sUnkBox">
              <b id="sUnknown">{cur.scans.length + cur.manual.length}</b>
              <span>Lines entered</span>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <nav className="tabs" role="tablist">
          <button
            className="tab"
            role="tab"
            type="button"
            aria-selected={activeTab === 'count'}
            onClick={() => setActiveTab('count')}
          >
            Count sheet
          </button>
          <button
            className="tab"
            role="tab"
            type="button"
            aria-selected={activeTab === 'unknown'}
            onClick={() => setActiveTab('unknown')}
          >
            Unknown<span className="n" id="tUnk">{unknownKeys.length}</span>
          </button>
          <button
            className="tab"
            role="tab"
            type="button"
            aria-selected={activeTab === 'log'}
            onClick={() => setActiveTab('log')}
          >
            Count log<span className="n" id="tLog">{cur ? cur.scans.length + cur.manual.length : 0}</span>
          </button>
          <button
            className="tab"
            role="tab"
            type="button"
            aria-selected={activeTab === 'trail'}
            onClick={() => setActiveTab('trail')}
          >
            Date trail
          </button>
          <button
            className="tab"
            role="tab"
            type="button"
            aria-selected={activeTab === 'sheets'}
            onClick={() => setActiveTab('sheets')}
          >
            All sheets<span className="n" id="tSheets">{appState.order.length}</span>
          </button>
          <button
            className="tab"
            role="tab"
            type="button"
            aria-selected={activeTab === 'list'}
            onClick={() => setActiveTab('list')}
          >
            Serial list<span className="n" id="tList">{totalProductCount}</span>
          </button>
        </nav>

        {/* ==================== COUNT SHEET PANE ==================== */}
        {activeTab === 'count' && (
          <section className="pane" data-pane="count">
            <div className="block" id="manualBlock">
              <h2>Count stock</h2>
              <p className="note">
                Scan a barcode, or type a product code or part of the description, and pick the product. Enter how many you counted and press Enter or Add. Use a minus quantity to correct a line.
              </p>
              <form
                className="manualrow"
                autoComplete="off"
                onSubmit={e => {
                  e.preventDefault();
                  clearTimeout(mFindAutoTimerRef.current);
                  if (document.activeElement === mQtyRef.current) {
                    handleManualAdd();
                  } else {
                    resolveManualFind(mFindRef.current ? mFindRef.current.value : mFind);
                  }
                }}
              >
                <div className="field find">
                  <label className="lbl" htmlFor="mFind">Scan barcode, or search product code or description</label>
                  <input
                    ref={mFindRef}
                    type="text"
                    id="mFind"
                    autoComplete="off"
                    enterKeyHint="search"
                    placeholder="e.g. 123456789, 999989 or t-bone"
                    disabled={!isOpen}
                    value={mFind}
                    onChange={e => {
                      clearTimeout(mFindAutoTimerRef.current);
                      const raw = e.target.value;
                      if (/[\r\n]/.test(raw)) {
                        const clean = raw.replace(/[\r\n]+/g, '').trim();
                        setMFind(clean);
                        setPicked(null);
                        if (clean) resolveManualFind(clean);
                        return;
                      }
                      setMFind(raw);
                      setPicked(null);
                      setMResultsOpen(!!raw.trim());

                      // Auto-resolve exact barcodes (8+ chars) for handheld Android scanners
                      // like Datalogic Memor 10 in Text Injection mode that don't fire Enter keydown
                      const s = norm(raw);
                      if (s.length >= 8 && lookupSerial(stateRef.current, s)) {
                        mFindAutoTimerRef.current = setTimeout(() => {
                          resolveManualFind(raw);
                        }, 80);
                      }
                    }}
                    onBeforeInput={e => {
                      const data = e.nativeEvent?.data || '';
                      const current = e.currentTarget.value;
                      if (
                        (e.nativeEvent?.inputType === 'insertLineBreak' || /[\r\n]/.test(data)) &&
                        (current.trim() || data.trim())
                      ) {
                        e.preventDefault();
                        clearTimeout(mFindAutoTimerRef.current);
                        const combined = (current + data).replace(/[\r\n]+/g, '').trim();
                        if (combined) {
                          setMFind(combined);
                          resolveManualFind(combined);
                        }
                      }
                    }}
                    onPaste={e => {
                      const clip = e.clipboardData?.getData('text') || '';
                      if (/[\r\n\t]$/.test(clip)) {
                        e.preventDefault();
                        clearTimeout(mFindAutoTimerRef.current);
                        const clean = clip.replace(/[\r\n\t]+/g, '').trim();
                        setMFind(clean);
                        setPicked(null);
                        if (clean) resolveManualFind(clean);
                      }
                    }}
                    onKeyDown={e => {
                      const live = e.currentTarget.value;
                      if (
                        e.key === 'Enter' ||
                        e.keyCode === 13 ||
                        (e.key === 'Tab' && live.trim())
                      ) {
                        e.preventDefault();
                        clearTimeout(mFindAutoTimerRef.current);
                        if (live !== mFind) setMFind(live);
                        resolveManualFind(live);
                      }
                      if (e.key === 'Escape') {
                        clearTimeout(mFindAutoTimerRef.current);
                        setMResultsOpen(false);
                      }
                    }}
                  />
                </div>
                <div className="field">
                  <label className="lbl" htmlFor="mQty">Qty</label>
                  <input
                    ref={mQtyRef}
                    type="number"
                    id="mQty"
                    step="any"
                    inputMode="decimal"
                    placeholder="0"
                    disabled={!isOpen}
                    value={mQty}
                    onChange={e => setMQty(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.keyCode === 13) {
                        e.preventDefault();
                        handleManualAdd();
                      }
                    }}
                  />
                </div>
                <button className="btn primary" type="button" id="mAdd" disabled={!isOpen} onClick={handleManualAdd}>
                  Add
                </button>
              </form>

              {mResultsOpen && mFind.trim() && (
                <div className="results" id="mResults">
                  {manualSearchResults.length ? (
                    manualSearchResults.map(r => (
                      <button
                        key={r.code}
                        type="button"
                        onClick={() => applyPick({ code: r.code, isNew: false })}
                      >
                        <span className="mono">{r.code}</span>
                        <span>{r.desc || 'No description'}</span>
                        {r.why ? <span className="sub">{r.why}</span> : null}
                      </button>
                    ))
                  ) : (
                    <div className="noresult">
                      No product matches. Press Enter or Add line to add it as a new product.
                    </div>
                  )}
                </div>
              )}

              {picked && !picked.isNew && cur && (
                <div className="picked" id="mPicked">
                  <span className="pill ok">Selected</span> <b className="mono">{picked.code}</b>{' '}
                  <span>{descOf(appState, picked.code, cur) || ''}</span>{' '}
                  <span className="sub">· {num(countFor(cur, picked.code))} on this sheet so far</span>
                </div>
              )}

              {picked && picked.isNew && (
                <div className="newprod" id="mDescWrap">
                  <p className="note" id="mNewNote">
                    {picked.barcode ? (
                      <>
                        <b>Barcode {picked.text} isn&apos;t on your serial list.</b> Enter the product code it belongs to, or clear the box and search by description.
                      </>
                    ) : picked.fromDesc ? (
                      <>
                        <b>No product matches “{picked.text}”.</b> Enter its product code from your system so it is counted under the right code.
                      </>
                    ) : (
                      <>
                        <b>Product code {picked.code} isn&apos;t on your list.</b> Check the code is correct and add a description.
                      </>
                    )}
                  </p>
                  <div className="fgrid2">
                    <div className="field">
                      <label className="lbl" htmlFor="mNewCode">Product code</label>
                      <input
                        ref={mNewCodeRef}
                        type="text"
                        id="mNewCode"
                        autoComplete="off"
                        placeholder="e.g. 340754"
                        disabled={!isOpen}
                        value={mNewCode}
                        onChange={e => setMNewCode(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            mDescRef.current?.focus();
                          }
                        }}
                      />
                    </div>
                    <div className="field">
                      <label className="lbl" htmlFor="mDesc">Description</label>
                      <input
                        ref={mDescRef}
                        type="text"
                        id="mDesc"
                        disabled={!isOpen}
                        value={mDesc}
                        onChange={e => setMDesc(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            mQtyRef.current?.focus();
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {mobileCompact && feedbackBanner}

            <div className="toolbar">
              <input
                type="text"
                id="filter"
                placeholder="Filter by product code or description"
                aria-label="Filter lines"
                value={countFilter}
                onChange={e => setCountFilter(e.target.value)}
              />
              <label className="opts">
                <input
                  type="checkbox"
                  id="showAll"
                  checked={showAllProducts}
                  onChange={e => setShowAllProducts(e.target.checked)}
                />{' '}
                Show all products on serial list
              </label>
            </div>

            {openBadCodes.length > 0 && (
              <div className="msg warn banner" id="badBanner">
                {badBannerMatchable ? (
                  <>
                    <span>
                      <b>
                        {plural(openBadCodes.length, 'product code')} on your open sheets{' '}
                        {openBadCodes.length === 1 ? 'looks' : 'look'} like{' '}
                        {openBadCodes.length === 1 ? 'a description' : 'descriptions'}.
                      </b>{' '}
                      {badBannerMatchable === openBadCodes.length
                        ? openBadCodes.length === 1
                          ? 'It matches'
                          : 'They all match'
                        : `${badBannerMatchable} of them match`}{' '}
                      a product on your serial list.
                    </span>
                    <button className="btn small primary" type="button" id="mtBtn" onClick={openMatchPanel}>
                      Match to serial list
                    </button>
                  </>
                ) : (
                  <span>
                    <b>
                      {plural(openBadCodes.length, 'product code')} on your open sheets{' '}
                      {openBadCodes.length === 1 ? "isn't" : "aren't"} on your serial list.
                    </b>{' '}
                    Use <b>Fix code</b> next to {openBadCodes.length === 1 ? 'the line' : 'each line'} to enter the right code, or add{' '}
                    {openBadCodes.length === 1 ? 'the product' : 'the products'} to your serial list.
                  </span>
                )}
              </div>
            )}

            {/* Match description codes panel */}
            {matchState.open && (
              <div className="block fixpanel" id="matchPanel" ref={matchPanelRef}>
                <h2>Match to serial list</h2>
                {matchState.doneResult ? (
                  <>
                    <div className="msg ok">
                      <b>
                        Fixed {plural(matchState.doneResult.lines, 'line')} for{' '}
                        {plural(matchState.doneResult.products, 'product')}.
                      </b>
                      {matchState.doneResult.skipped
                        ? ` ${plural(matchState.doneResult.skipped, 'line')} on closed sheets ${
                            matchState.doneResult.skipped === 1 ? 'was' : 'were'
                          } left as they were.`
                        : ''}
                      {matchState.doneResult.left ? (
                        <>
                          {' '}
                          {plural(matchState.doneResult.left, 'code')} still{' '}
                          {matchState.doneResult.left === 1 ? 'needs' : 'need'} fixing. Use <b>Fix code</b> next to{' '}
                          {matchState.doneResult.left === 1 ? 'it' : 'each one'}.
                        </>
                      ) : (
                        ' Every line now has a product code from your list.'
                      )}
                    </div>
                    <div className="toolbar">
                      <button
                        className="btn"
                        type="button"
                        onClick={() => setMatchState(prev => ({ ...prev, open: false }))}
                      >
                        Close
                      </button>
                    </div>
                  </>
                ) : !matchState.items.length ? (
                  <>
                    <p className="note">Every line added by hand already has a product code from your list.</p>
                    <div className="toolbar">
                      <button
                        className="btn"
                        type="button"
                        onClick={() => setMatchState(prev => ({ ...prev, open: false }))}
                      >
                        Close
                      </button>
                    </div>
                  </>
                ) : (
                  (() => {
                    const closedSheets = new Set();
                    matchState.items.forEach(it => it.closed.forEach(id => closedSheets.add(id)));
                    const exactN = matchState.items.filter(it => it.m && it.m.kind === 'exact').length;
                    const closeN = matchState.items.filter(it => it.m && it.m.kind === 'close').length;
                    const noneN = matchState.items.filter(it => !it.m).length;
                    return (
                      <>
                        <p className="note">
                          These lines were added by hand with a description instead of a product code. Each one is compared with the descriptions on your serial list.{' '}
                          {exactN} matched exactly
                          {closeN ? `, ${closeN} matched closely (check these before you tick them)` : ''}
                          {noneN ? `, ${noneN} found no match` : ''}.
                        </p>
                        <div className="tablebox">
                          <table className="mtable">
                            <thead>
                              <tr>
                                <th>Fix</th>
                                <th>Typed as</th>
                                <th className="num">Units</th>
                                <th>Product code</th>
                                <th>Description on list</th>
                                <th>Match</th>
                              </tr>
                            </thead>
                            <tbody>
                              {matchState.items.map((it, i) => (
                                <tr key={it.code}>
                                  <td>
                                    {it.m ? (
                                      <input
                                        type="checkbox"
                                        aria-label={`Fix ${it.code}`}
                                        checked={!!matchState.checked[i]}
                                        onChange={e =>
                                          setMatchState(prev => ({
                                            ...prev,
                                            checked: { ...prev.checked, [i]: e.target.checked }
                                          }))
                                        }
                                      />
                                    ) : null}
                                  </td>
                                  <td className="mono">
                                    {it.code}
                                    <div className="sub">
                                      {plural(it.lines, 'line')} on {plural(it.sheets.size, 'sheet')}
                                      {it.closed.size ? `, ${it.closed.size} closed` : ''}
                                    </div>
                                  </td>
                                  <td className="num">{num(it.units)}</td>
                                  <td className="mono">{it.m ? it.m.p.code : '—'}</td>
                                  <td>
                                    {it.m ? (
                                      it.m.p.desc
                                    ) : (
                                      <span className="sub">
                                        No match on the list. Use Fix code next to the line, or add the product to your list.
                                      </span>
                                    )}
                                  </td>
                                  <td className="kind">
                                    {it.m ? (
                                      it.m.kind === 'exact' ? (
                                        <span className="pill ok">Exact</span>
                                      ) : (
                                        <span className="pill warn">Close {Math.round(it.m.score * 100)}%</span>
                                      )
                                    ) : (
                                      <span className="pill bad">None</span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {closedSheets.size > 0 && (
                          <label className="opts">
                            <input
                              type="checkbox"
                              checked={matchState.includeClosed}
                              onChange={e =>
                                setMatchState(prev => ({ ...prev, includeClosed: e.target.checked }))
                              }
                            />{' '}
                            Also fix {plural(closedSheets.size, 'closed sheet')} (recorded in each sheet&apos;s date trail)
                          </label>
                        )}
                        <div className="toolbar">
                          <button className="btn primary" type="button" onClick={applyMatchFixes}>
                            Fix ticked lines
                          </button>
                          <button
                            className="btn"
                            type="button"
                            onClick={() => setMatchState(prev => ({ ...prev, open: false }))}
                          >
                            Cancel
                          </button>
                        </div>
                      </>
                    );
                  })()
                )}
              </div>
            )}

            {/* Fix single product code panel */}
            {isOpen && fixState.open && cur && (
              <div className="block fixpanel" id="fixPanel" ref={fixPanelRef}>
                {(() => {
                  const others = curGroup.filter(
                    s => s.id !== cur.id && s.status === 'open' && s.manual.some(m => m.code === fixState.oldCode)
                  );
                  const closedWith = curGroup.filter(
                    s => s.status !== 'open' && s.manual.some(m => m.code === fixState.oldCode)
                  ).length;
                  const here = cur.manual.filter(m => m.code === fixState.oldCode);
                  const qty = here.reduce((n, m) => n + m.qty, 0);
                  return (
                    <>
                      <h2>Fix product code</h2>
                      <p className="note">
                        Lines added by hand under <b className="mono">{fixState.oldCode}</b>:{' '}
                        {plural(here.length, 'line')}, {num(qty)} units on this sheet. Enter the correct product code, or search by code or description if the product is on your list.
                      </p>
                      <div className="fgrid2">
                        <div className="field">
                          <label className="lbl" htmlFor="fxCode">Correct product code</label>
                          <input
                            ref={fxCodeRef}
                            type="text"
                            id="fxCode"
                            autoComplete="off"
                            placeholder="Code or description"
                            value={fixState.newCode}
                            onChange={e =>
                              setFixState(prev => ({
                                ...prev,
                                newCode: e.target.value,
                                resultsOpen: !!e.target.value.trim()
                              }))
                            }
                            onKeyDown={e => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                applySingleFix();
                              }
                            }}
                          />
                        </div>
                        <div className="field">
                          <label className="lbl" htmlFor="fxDesc">Description</label>
                          <input
                            type="text"
                            id="fxDesc"
                            value={fixState.desc}
                            onChange={e => setFixState(prev => ({ ...prev, desc: e.target.value }))}
                          />
                        </div>
                      </div>
                      {fixState.resultsOpen && fixResults.length > 0 && (
                        <div className="results" id="fxResults">
                          {fixResults.map(r => (
                            <button
                              key={r.code}
                              type="button"
                              onClick={() => {
                                const knownDesc = descOf(appState, r.code);
                                setFixState(prev => ({
                                  ...prev,
                                  newCode: r.code,
                                  desc: knownDesc || prev.desc,
                                  resultsOpen: false
                                }));
                                setTimeout(() => fxApplyRef.current?.focus(), 0);
                              }}
                            >
                              <span className="mono">{r.code}</span>
                              <span>{r.desc || 'No description'}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {others.length > 0 && (
                        <label className="opts">
                          <input
                            type="checkbox"
                            checked={fixState.fixAllOpen}
                            onChange={e => setFixState(prev => ({ ...prev, fixAllOpen: e.target.checked }))}
                          />{' '}
                          Also fix it on {plural(others.length, 'other open sheet')} in this stock take
                        </label>
                      )}
                      {closedWith > 0 && (
                        <p className="note">
                          {plural(closedWith, 'closed sheet')} in this stock take also{' '}
                          {closedWith === 1 ? 'uses' : 'use'} this code. Reopen {closedWith === 1 ? 'it' : 'them'} to fix{' '}
                          {closedWith === 1 ? 'it' : 'them'} too.
                        </p>
                      )}
                      <div className="toolbar">
                        <button ref={fxApplyRef} className="btn primary" type="button" id="fxApply" onClick={applySingleFix}>
                          Fix code
                        </button>
                        <button
                          className="btn"
                          type="button"
                          id="fxCancel"
                          onClick={() => setFixState(prev => ({ ...prev, open: false }))}
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
            )}

            {/* Main Count Sheet Table */}
            <div className="tablebox">
              <table>
                {cur ? (
                  <>
                    <thead id="countHead">
                      <tr>
                        <th>Product code</th>
                        <th>Description</th>
                        <th className="num">{isMultiSheetGroup ? 'This sheet' : 'Counted'}</th>
                        {isMultiSheetGroup && <th className="num">All sheets</th>}
                      </tr>
                    </thead>
                    <tbody id="countBody">
                      {filteredLines.length ? (
                        filteredLines.map(l => {
                          const wrong = looksWrong(appState, l);
                          return (
                            <tr key={l.code} className={l.code === lastCode ? 'hit' : ''}>
                              <td className={`mono${wrong ? ' badcode' : ''}`}>
                                {l.code}
                                {isOpen && wrong && l.manual ? (
                                  <button
                                    className="linkbtn fixbtn"
                                    type="button"
                                    onClick={() => openFixPanel(l.code)}
                                  >
                                    Fix code
                                  </button>
                                ) : null}
                              </td>
                              <td>{l.desc}</td>
                              <td className="num big">{num(l.counted)}</td>
                              {isMultiSheetGroup && <td className="num">{num(l.groupCounted)}</td>}
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={isMultiSheetGroup ? 4 : 3} className="empty">
                            {curLinesUnfiltered.length
                              ? 'No lines match this filter.'
                              : 'Nothing counted yet. Scan or search a product above and enter the quantity.'}
                          </td>
                        </tr>
                      )}
                    </tbody>
                    <tfoot id="countFoot">
                      <tr>
                        <td colSpan={2}>{isMultiSheetGroup ? 'Total this sheet' : 'Total'}</td>
                        <td className="num">{num(curTotalsDisplay.counted)}</td>
                        {isMultiSheetGroup && <td className="num">{num(curTakeUnits)}</td>}
                      </tr>
                    </tfoot>
                  </>
                ) : (
                  <tbody id="countBody">
                    <tr>
                      <td className="empty">Create a count sheet to start.</td>
                    </tr>
                  </tbody>
                )}
              </table>
            </div>

            {cur && isMultiSheetGroup && (
              <p className="note" id="multiNote">
                This stock take has {curGroup.length} sheets. <b>All sheets</b> is the total for each product across every sheet. The combined import file below uses those totals.
              </p>
            )}

            <div className="block">
              <p className="cert">
                The undersigned certify that the above information is correct and accurate.
                <br />
                The HOD and shop supervisor confirm that the above count numbers agree to system captured numbers.
              </p>
              <div className="signoff">
                {[
                  ['soHod', 'hod', 'H.O.D name', 'H.O.D'],
                  ['soMgr', 'mgr', 'Shop mgr / supervisor', 'SHOP MGR/ SUPERVISOR'],
                  ['soRec', 'rec', 'Recorder', 'RECORDER'],
                  ['soChk', 'chk', 'Checker', 'CHECKER']
                ].map(([inputId, key, label, trailLabel]) => (
                  <div className="field" key={key}>
                    <label className="lbl" htmlFor={inputId}>{label}</label>
                    <CommitInput
                      id={inputId}
                      disabled={!isOpen}
                      value={cur ? cur.signoff[key] || '' : ''}
                      onCommit={rawVal => {
                        const sh = stateRef.current.sheets[stateRef.current.currentId];
                        if (!sh || sh.status !== 'open') return;
                        const v = rawVal.trim();
                        if (v === sh.signoff[key]) return;
                        commitState(draft => {
                          const dsh = draft.sheets[draft.currentId];
                          const now = Date.now();
                          dsh.signoff[key] = v;
                          dsh.mu = now;
                          dsh.trail.push({ t: now, msg: `${trailLabel} name set to ${v || '(blank)'}` });
                          dsh.updated = now;
                        });
                      }}
                    />
                  </div>
                ))}
              </div>
              <p className="note">Signatures go on the printed sheet.</p>
            </div>

            <div className="block">
              <h2>Import file for the whole stock take</h2>
              <p className="note">
                One TXT file that adds up the counted quantities from every count sheet in this stock take, one line per product (<code>product code,qty,,125</code>). Import this once.
              </p>
              <div className="exports">
                <button
                  className="btn primary"
                  type="button"
                  id="xCombined"
                  onClick={() => cur && exportStocktakeSummary(stateRef.current, gkey(cur), 'txt', exportCallbacks)}
                >
                  Combined import file (TXT)
                </button>
                <span className="sub" id="combinedInfo">
                  {cur
                    ? (() => {
                        const offList = curGroup.filter(x => !onLocList(appState, x)).length;
                        return `${plural(curGroup.length, 'sheet')}, ${num(curTakeUnits)} units${
                          curOpenCount ? ` · ${curOpenCount} still open` : ' · all closed'
                        }${offList ? ` · ${plural(offList, 'sheet')} with a location not on the list` : ''}`;
                      })()
                    : ''}
                </span>
              </div>
            </div>

            <div className="block">
              <h2>Export this sheet</h2>
              <div className="exports">
                <button
                  className="btn"
                  type="button"
                  id="xPdf"
                  onClick={() => cur && exportSheetPdf(stateRef.current, cur, exportCallbacks)}
                >
                  Count sheet (PDF)
                </button>
                <button
                  className="btn"
                  type="button"
                  id="xXlsx"
                  onClick={() => cur && exportSheetXlsx(stateRef.current, cur, exportCallbacks)}
                >
                  Count sheet (Excel)
                </button>
                <button
                  className="btn"
                  type="button"
                  id="xTxt"
                  onClick={() => cur && exportSheetTxt(stateRef.current, cur, exportCallbacks)}
                >
                  This sheet only (TXT)
                </button>
                <button
                  className="btn"
                  type="button"
                  id="xLog"
                  onClick={() => cur && exportSheetLogCsv(stateRef.current, cur, exportCallbacks)}
                >
                  Count log (CSV)
                </button>
              </div>
              {isOpen && (
                <div>
                  <button
                    className="btn danger"
                    type="button"
                    id="closeBottom"
                    onClick={() => {
                      setClosePanelOpen(true);
                      setTimeout(() => {
                        try { closePanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch {}
                      }, 0);
                    }}
                  >
                    Close this sheet
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ==================== UNKNOWN PANE ==================== */}
        {activeTab === 'unknown' && (
          <section className="pane" data-pane="unknown">
            <p className="note">
              These serials were scanned on this sheet but aren&apos;t on the serial list. Assign each one to a product code to add it to the list and count it.
            </p>
            <div className="tablebox">
              <table>
                <thead>
                  <tr>
                    <th>Serial</th>
                    <th className="num">Scans</th>
                    <th>Assign to product</th>
                  </tr>
                </thead>
                <tbody id="unkBody">
                  {unknownKeys.length ? (
                    unknownKeys.map(serial => {
                      const sortedCodes = Object.keys(appState.products).sort(byCode);
                      return (
                        <tr key={serial}>
                          <td className="mono">{serial}</td>
                          <td className="num">{unknownMap[serial]}</td>
                          <td>
                            {isOpen ? (
                              <div className="assign">
                                <select
                                  value={unkSelects[serial] || ''}
                                  onChange={e =>
                                    setUnkSelects(prev => ({ ...prev, [serial]: e.target.value }))
                                  }
                                >
                                  <option value="">Choose…</option>
                                  {sortedCodes.map(c => (
                                    <option key={c} value={c}>
                                      {c}
                                      {appState.products[c] ? ' – ' + appState.products[c].slice(0, 30) : ''}
                                    </option>
                                  ))}
                                </select>
                                <input
                                  type="text"
                                  placeholder="or new code"
                                  style={{ width: 110 }}
                                  value={unkInputs[serial] || ''}
                                  onChange={e =>
                                    setUnkInputs(prev => ({ ...prev, [serial]: e.target.value }))
                                  }
                                />
                                <button
                                  className="btn small primary"
                                  type="button"
                                  onClick={() => {
                                    const code = norm(unkInputs[serial] || '') || unkSelects[serial] || '';
                                    if (!code) {
                                      showToast('Choose a product or type a new code first.');
                                      return;
                                    }
                                    commitState(draft => {
                                      const newProd = !(code in draft.products);
                                      draft.mapping[serial] = code;
                                      if (newProd) draft.products[code] = '';
                                      queueListOp(draft, {
                                        op: 'merge',
                                        mapping: { [serial]: code },
                                        products: newProd ? { [code]: '' } : {}
                                      });
                                      const dsh = draft.sheets[draft.currentId];
                                      const now = Date.now();
                                      dsh.scans.forEach(s => {
                                        if (s.serial === serial) {
                                          s.code = code;
                                          s.u = now;
                                        }
                                      });
                                      dsh.trail.push({
                                        t: now,
                                        msg: `Unknown serial ${serial} assigned to ${code}`
                                      });
                                      dsh.updated = now;
                                    });
                                    showToast(`${serial} assigned to ${code}.`);
                                  }}
                                >
                                  Assign
                                </button>
                              </div>
                            ) : (
                              <span className="sub">Sheet closed</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={3} className="empty">No unknown serials on this sheet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ==================== SCAN LOG PANE ==================== */}
        {activeTab === 'log' && (
          <section className="pane" data-pane="log">
            <p className="note">Every scan and hand-added line on this sheet, newest first.</p>
            <div className="tablebox">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Type</th>
                    <th>Serial</th>
                    <th>Product</th>
                    <th className="num">Qty</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody id="logBody">
                  {cur ? (
                    logEntries.length ? (
                      logEntries.map(x => {
                        const howLabel =
                          x.how === 'quick' ? 'After scan' : x.how === 'pcode' ? 'Product code' : 'Manual';
                        return (
                          <tr key={`${x.kind}:${x.i}:${x.t}`}>
                            <td className="mono">{new Date(x.t).toLocaleTimeString('en-GB')}</td>
                            <td>
                              {x.kind === 'scan' ? (
                                'Scan'
                              ) : (
                                <span className="pill warn">{howLabel}</span>
                              )}
                            </td>
                            <td className="mono">{x.serial || '—'}</td>
                            <td>
                              {x.code ? (
                                <span className="mono">{x.code}</span>
                              ) : (
                                <span className="pill bad">Unknown</span>
                              )}
                            </td>
                            <td className="num">{num(x.qty)}</td>
                            <td>
                              {isOpen ? (
                                <button
                                  className="btn small danger"
                                  type="button"
                                  onClick={() => {
                                    commitState(draft => {
                                      const dsh = draft.sheets[draft.currentId];
                                      const now = Date.now();
                                      if (x.kind === 'scan') {
                                        const s = dsh.scans.splice(x.i, 1)[0];
                                        if (s) {
                                          dsh.removed.push(s.id);
                                          dsh.trail.push({
                                            t: now,
                                            msg: `Scan removed: serial ${s.serial}${s.code ? ' → ' + s.code : ''}`
                                          });
                                          dsh.updated = now;
                                        }
                                      } else {
                                        const m = dsh.manual.splice(x.i, 1)[0];
                                        if (m) {
                                          dsh.removed.push(m.id);
                                          dsh.trail.push({
                                            t: now,
                                            msg: `Manual line removed: ${m.code} qty ${num(m.qty)}`
                                          });
                                          dsh.updated = now;
                                        }
                                      }
                                    });
                                    showToast('Removed.');
                                  }}
                                >
                                  Remove
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan={6} className="empty">No scans or manual lines yet.</td>
                      </tr>
                    )
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ==================== DATE TRAIL PANE ==================== */}
        {activeTab === 'trail' && (
          <section className="pane" data-pane="trail">
            <p className="note">
              What happened to this sheet and when: created, location changes, lines added or removed, system quantities, sign-off names, exports, closing and reopening.
            </p>
            <div className="block">
              <ul className="trail" id="trailList">
                {trailEntries.map((e, idx) => (
                  <li key={`${e.t}-${idx}`}>
                    <span>{fmtTime(e.t)}</span>
                    <span>{e.msg}</span>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {/* ==================== ALL SHEETS PANE ==================== */}
        {activeTab === 'sheets' && (
          <section className="pane" data-pane="sheets">
            <div className="toolbar">
              <input
                type="text"
                id="sheetFilter"
                placeholder="Find by sheet number, shop, location or date"
                aria-label="Find sheet"
                value={sheetFilter}
                onChange={e => setSheetFilter(e.target.value)}
              />
              <button className="btn primary" type="button" id="newBtn2" onClick={() => openNewForm('new')}>
                New stock take
              </button>
            </div>
            <p className="note">
              Sheets are grouped into stock takes by shop and date. Open any sheet to view it, export it again, close it or reopen it. Each stock take has a summary that adds up all its sheets.
            </p>

            {syncMeta.on && syncMeta.devices.length > 0 && (
              <div className="msg" id="devList">
                <b>Connected devices:</b>{' '}
                {syncMeta.devices.map((d, idx) => (
                  <React.Fragment key={d.uid}>
                    {idx > 0 ? ' · ' : ''}
                    {d.name || 'Unnamed device'}{' '}
                    <span className="sub">
                      ({d.code}
                      {d.uid === appState.devUid ? ', this device' : ''}, {ago(d.last)})
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}

            <div className="groups" id="sheetsWrap">
              {filteredGroups.length ? (
                filteredGroups.map(g => {
                  const openN = g.sheets.filter(s => s.status === 'open').length;
                  const units = g.sheets.reduce((n, s) => n + unitsOf(appState, s), 0);
                  return (
                    <div className="grp" key={g.key}>
                      <div className="grphead">
                        <div>
                          <h2>{g.shop || 'Unnamed shop'}</h2>
                          <div className="sub">
                            {fmtDate(g.date)} · {plural(g.sheets.length, 'sheet')} ·{' '}
                            {openN ? (
                              <span className="pill ok">{openN} open</span>
                            ) : (
                              <span className="pill muted">All closed</span>
                            )}{' '}
                            · {num(units)} units
                          </div>
                        </div>
                        <div className="toolbar">
                          <button
                            className="btn small"
                            type="button"
                            onClick={() => openNewForm('add', { shop: g.shop, date: g.date })}
                          >
                            + Add sheet
                          </button>
                          <span className="sub">Stock take summary:</span>
                          <button
                            className="btn small primary"
                            type="button"
                            onClick={() => exportStocktakeSummary(stateRef.current, g.key, 'pdf', exportCallbacks)}
                          >
                            PDF
                          </button>
                          <button
                            className="btn small"
                            type="button"
                            onClick={() => exportStocktakeSummary(stateRef.current, g.key, 'xlsx', exportCallbacks)}
                          >
                            Excel
                          </button>
                          <button
                            className="btn small"
                            type="button"
                            onClick={() => exportStocktakeSummary(stateRef.current, g.key, 'txt', exportCallbacks)}
                          >
                            Combined import (TXT)
                          </button>
                        </div>
                      </div>
                      <div className="tablebox">
                        <table>
                          <thead>
                            <tr>
                              <th className="num">#</th>
                              <th>Sheet number</th>
                              <th>Count location</th>
                              <th>Status</th>
                              <th className="num">Units</th>
                              <th>Recorder</th>
                              <th>Last activity</th>
                              <th></th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.sheets.map((s, i) => (
                              <tr key={s.id} className={s.id === appState.currentId ? 'hit' : ''}>
                                <td className="num">{i + 1}</td>
                                <td className="mono">{s.id}</td>
                                <td>{locLabel(appState, s.shop, s.area)}</td>
                                <td>
                                  {s.status === 'open' ? (
                                    <span className="pill ok">Open</span>
                                  ) : (
                                    <span className="pill muted">Closed</span>
                                  )}
                                </td>
                                <td className="num">{num(unitsOf(appState, s))}</td>
                                <td>{s.signoff.rec || '—'}</td>
                                <td className="sub">{fmtTime(s.updated)}</td>
                                <td>
                                  <span className="rowacts">
                                    {s.id === appState.currentId ? (
                                      <span className="sub">Showing</span>
                                    ) : (
                                      <button
                                        className="btn small"
                                        type="button"
                                        onClick={() => handleOpenSheet(s.id)}
                                      >
                                        Open
                                      </button>
                                    )}
                                    {s.status === 'open' && (
                                      <button
                                        className="btn small danger"
                                        type="button"
                                        onClick={() => {
                                          handleOpenSheet(s.id);
                                          setClosePanelOpen(true);
                                          setTimeout(() => {
                                            try {
                                              closePanelRef.current?.scrollIntoView({
                                                behavior: 'smooth',
                                                block: 'center'
                                              });
                                            } catch {}
                                          }, 50);
                                        }}
                                      >
                                        Close
                                      </button>
                                    )}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="block empty">
                  {appState.order.length ? 'No sheets match.' : 'No count sheets yet.'}
                </div>
              )}
            </div>

            <div className="block">
              <h2>Backup and move data</h2>
              <p className="note">
                A backup file holds every count sheet and the serial list. Use it to keep a safe copy, or to move your sheets to another phone, computer or the installed app. Restoring adds sheets you don&apos;t already have and merges the serial list. Nothing on this device is deleted.
              </p>
              <div className="toolbar">
                <button
                  className="btn"
                  type="button"
                  id="backupBtn"
                  onClick={() => exportBackupJson(stateRef.current, exportCallbacks)}
                >
                  Back up all data
                </button>
                <button
                  className="btn"
                  type="button"
                  id="restoreBtn"
                  onClick={() => restoreFileInputRef.current?.click()}
                >
                  Restore from backup…
                </button>
                <input
                  ref={restoreFileInputRef}
                  type="file"
                  id="restoreIn"
                  className="vh"
                  accept=".json,application/json"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) handleRestoreFile(f);
                  }}
                />
              </div>
              {restoreStatus && (
                <div className={`msg ${restoreStatus.kind}`} id="restoreMsg">
                  {restoreStatus.kind === 'bad' ? (
                    <>
                      <b>Couldn&apos;t restore {restoreStatus.fileName}.</b> Choose a backup file made with{' '}
                      <i>Back up all data</i> (it ends in .json).
                    </>
                  ) : (
                    <>
                      <b>Backup restored.</b> {plural(restoreStatus.added, 'sheet')} added
                      {restoreStatus.updated ? `, ${restoreStatus.updated} updated` : ''}
                      {restoreStatus.listAdded > 0
                        ? `, ${restoreStatus.listAdded.toLocaleString()} serials added to the list`
                        : ''}
                      .
                    </>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {/* ==================== SERIAL LIST PANE ==================== */}
        {activeTab === 'list' && (
          <section className="pane" data-pane="list">
            <p className="note">
              The list that links serial numbers to product codes. It is shared by all count sheets on this device. An Excel file (.xlsx) or CSV works. Put the <b>product code in column A</b>, the <b>description in column B</b> and the <b>serial number in column C</b>, one serial per row. A heading row such as <code>Product code</code>, <code>Description</code>, <code>Serial number</code> is fine and is skipped. A serial ending in <code>*</code> is a prefix rule: <code>6001*</code> matches every serial starting with 6001.
            </p>
            <p className="note">
              Products without serial numbers can go in the same file: fill in the product code and description and leave the serial blank. They can then be found by description under <b>Count stock</b>.
            </p>

            {syncMeta.on && (
              <div className="msg ok" id="listShared">
                <b>Shared serial list.</b> This list comes from the stock take server. Loading or changing it here updates every connected device, including devices that connect later.
              </div>
            )}

            <div
              className={`dropzone ${dragOver ? 'over' : ''}`}
              id="dropzone"
              onDragEnter={e => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragOver={e => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={e => {
                e.preventDefault();
                setDragOver(false);
              }}
              onDrop={e => {
                e.preventDefault();
                setDragOver(false);
                handleSerialFile(e.dataTransfer.files?.[0]);
              }}
            >
              <div className="toolbar">
                <button
                  className="btn primary"
                  type="button"
                  id="fileBtn"
                  onClick={() => serialFileInputRef.current?.click()}
                >
                  Choose Excel or CSV file…
                </button>
                <input
                  ref={serialFileInputRef}
                  type="file"
                  id="fileIn"
                  className="vh"
                  accept=".xlsx,.xls,.csv,.txt,.tsv"
                  onChange={e => {
                    handleSerialFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <label className="opts">
                  <input
                    type="radio"
                    name="mode"
                    value="replace"
                    checked={importMode === 'replace'}
                    onChange={() => setImportMode('replace')}
                  />{' '}
                  Replace list
                </label>
                <label className="opts">
                  <input
                    type="radio"
                    name="mode"
                    value="merge"
                    checked={importMode === 'merge'}
                    onChange={() => setImportMode('merge')}
                  />{' '}
                  Add to list
                </label>
              </div>
              <div className="sub">On desktop you can also drag the file onto this box.</div>
            </div>

            {importBanner && (
              <div className={`msg ${importBanner.kind}`.trim()} id="importMsg">
                {importBanner.readingName ? (
                  <>Reading {importBanner.readingName}…</>
                ) : importBanner.errorText ? (
                  <b>{importBanner.errorText}</b>
                ) : importBanner.emptyError ? (
                  <>
                    <b>Nothing was loaded from {importBanner.source}.</b> No row had a product code with a serial number or a description.
                    <ul>
                      <li>
                        Put the product code in column A, the description in column B and the serial number in column C, one serial per row.
                      </li>
                      <li>Make sure the data is on the first sheet of the workbook.</li>
                    </ul>
                    {importBanner.sample?.length ? (
                      <div className="sub" style={{ marginTop: 6 }}>
                        First rows the app saw:
                        <br />
                        <span className="mono">
                          {importBanner.sample.map((line, i) => (
                            <React.Fragment key={i}>
                              {i > 0 && <br />}
                              {line}
                            </React.Fragment>
                          ))}
                        </span>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    <b>{importBanner.headline}</b> from {importBanner.source}.
                    {importBanner.notes?.length ? (
                      <ul>
                        {importBanner.notes.map((note, idx) => {
                          if (typeof note === 'string') return <li key={idx}>{note}</li>;
                          if (note.type === 'sci') {
                            return (
                              <li key={idx}>
                                {note.count} serial{note.count > 1 ? 's look' : ' looks'} like{' '}
                                <span className="mono">{note.sample}</span>. Excel has shortened{' '}
                                {note.count > 1 ? 'them' : 'it'} into scientific notation, so{' '}
                                {note.count > 1 ? 'they' : 'it'} won&apos;t match a scan. In Excel, format the serial column as Text, re-enter the serials, save, and load again.
                              </li>
                            );
                          }
                          if (note.type === 'badAfter') {
                            return (
                              <li key={idx}>
                                {plural(note.count, 'product code')} on your count sheets{' '}
                                {note.count === 1 ? 'looks' : 'look'} like{' '}
                                {note.count === 1 ? 'a description' : 'descriptions'}. Tap{' '}
                                <b>Match description codes to the list</b> below to fix them.
                              </li>
                            );
                          }
                          return null;
                        })}
                      </ul>
                    ) : null}
                    {importBanner.closedDoneText ? (
                      <div style={{ marginTop: 8 }}>
                        <b>Closed sheets updated:</b> {importBanner.closedDoneText}
                      </div>
                    ) : importBanner.closedPreview ? (
                      <div id="rmClosedBox" style={{ marginTop: 8 }}>
                        Closed sheets were left as counted. Under the new list,{' '}
                        {importBanner.closedPreview.total} scan
                        {importBanner.closedPreview.total === 1 ? '' : 's'} on{' '}
                        {plural(importBanner.closedPreview.affected.length, 'closed sheet')} would change (
                        {rematchText(importBanner.closedPreview)}).
                        <div className="toolbar" style={{ marginTop: 6 }}>
                          <button
                            className="btn small primary"
                            type="button"
                            id="rmClosed"
                            onClick={() => {
                              let res = null;
                              commitState(draft => {
                                const closedS = allSheetsOf(draft).filter(sh => sh.status !== 'open');
                                res = rematchSheets(draft, closedS);
                              });
                              if (res) {
                                setImportBanner(prev => ({
                                  ...prev,
                                  closedDoneText: `${rematchText(res)} on ${plural(res.affected.length, 'sheet')}. Each change is in that sheet's date trail.`
                                }));
                              }
                            }}
                          >
                            Update closed sheets too
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            )}

            <div className="block">
              <h2>Update count sheets</h2>
              <p className="note">
                Loading a list updates the scans on open sheets automatically. Use this button to check every sheet, closed ones included, against the current list. Every change is recorded in that sheet&apos;s date trail.
              </p>
              <div className="toolbar">
                <button
                  className="btn"
                  type="button"
                  id="rmAllBtn"
                  onClick={() => {
                    const s = stateRef.current;
                    const pv = rematchPreview(s, allSheetsOf(s));
                    if (!pv.total) {
                      setRematchBanner({ kind: 'ok', alreadyMatched: true });
                    } else {
                      setRematchBanner({ kind: 'warn', preview: pv });
                    }
                  }}
                >
                  Re-match all count sheets
                </button>
                <button
                  className="btn"
                  type="button"
                  id="mtFromList"
                  onClick={() => {
                    setActiveTab('count');
                    openMatchPanel();
                  }}
                >
                  Match description codes to the list
                </button>
              </div>
              {rematchBanner && (
                <div className={`msg ${rematchBanner.kind}`} id="rmMsg">
                  {rematchBanner.alreadyMatched ? (
                    <>
                      <b>All count sheets already match the serial list.</b> Nothing to update.
                    </>
                  ) : rematchBanner.doneText ? (
                    <>
                      <b>Count sheets updated.</b> {rematchBanner.doneText}
                    </>
                  ) : rematchBanner.preview ? (
                    (() => {
                      const pv = rematchBanner.preview;
                      const closedN = pv.affected.filter(s => s.status !== 'open').length;
                      return (
                        <>
                          <b>
                            {pv.total} scan{pv.total === 1 ? '' : 's'} on {plural(pv.affected.length, 'sheet')} would change
                          </b>
                          {closedN ? ` (${closedN} closed)` : ''}: {rematchText(pv)}.
                          <ul>
                            {pv.affected.slice(0, 12).map(s => (
                              <li key={s.id}>
                                <span className="mono">{s.id}</span> · {s.shop} · {s.area || 'no location'} ·{' '}
                                {fmtDate(s.date)}
                                {s.status === 'open' ? '' : ' (closed)'}
                              </li>
                            ))}
                            {pv.affected.length > 12 && <li>and {pv.affected.length - 12} more</li>}
                          </ul>
                          <div className="toolbar" style={{ marginTop: 6 }}>
                            <button
                              className="btn small primary"
                              type="button"
                              id="rmApply"
                              onClick={() => {
                                let r = null;
                                commitState(draft => {
                                  r = rematchSheets(draft, allSheetsOf(draft));
                                });
                                if (r) {
                                  setRematchBanner({
                                    kind: 'ok',
                                    doneText: `${rematchText(r)} on ${plural(r.affected.length, 'sheet')}. Each change is in that sheet's date trail.`
                                  });
                                }
                              }}
                            >
                              Update these sheets
                            </button>
                            <button
                              className="btn small"
                              type="button"
                              id="rmCancel"
                              onClick={() => setRematchBanner(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        </>
                      );
                    })()
                  ) : null}
                </div>
              )}
            </div>

            <div className="block">
              <h2>Store locations</h2>
              <p className="note">
                The count locations people can pick for each store. The location code goes into the TXT import file, for example <code>340754,200,125</code> or <code>340754,200,TMM-Pomona-Beef</code>. A name is optional and only shows on screen and on the printed sheets.
              </p>
              <div className="toolbar">
                <select
                  id="locStore"
                  aria-label="Store"
                  value={locStore}
                  onChange={e => setLocStore(e.target.value)}
                >
                  {STORES.map(st => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
                <input
                  ref={locNewCodeRef}
                  type="text"
                  id="locNewCode"
                  placeholder="Location code, e.g. 125"
                  autoComplete="off"
                  aria-label="Location code"
                  value={locNewCode}
                  onChange={e => setLocNewCode(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      document.getElementById('locAdd')?.click();
                    }
                  }}
                />
                <input
                  type="text"
                  id="locNewName"
                  placeholder="Name (optional), e.g. Beef counter"
                  autoComplete="off"
                  aria-label="Location name"
                  value={locNewName}
                  onChange={e => setLocNewName(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      document.getElementById('locAdd')?.click();
                    }
                  }}
                />
                <button
                  className="btn"
                  type="button"
                  id="locAdd"
                  onClick={() => {
                    const store = locStore || STORES[0];
                    const code = locNewCode.trim().replace(/\s+/g, ' ');
                    const name = locNewName.trim();
                    if (!code) {
                      showToast('Enter the location code.');
                      locNewCodeRef.current?.focus();
                      return;
                    }
                    if (/[,\r\n]/.test(code)) {
                      showToast('A location code cannot contain a comma.');
                      locNewCodeRef.current?.focus();
                      return;
                    }
                    const ls = locsFor(stateRef.current, store);
                    if (ls.some(l => l.code.toLowerCase() === code.toLowerCase())) {
                      showToast(`${code} is already on the list.`);
                      return;
                    }
                    commitState(draft => {
                      draft.locations = draft.locations || {};
                      draft.locations[store] = [...locsFor(draft, store), { code, name }];
                      queueListOp(draft, {
                        op: 'locations',
                        locations: JSON.parse(JSON.stringify(draft.locations))
                      });
                    });
                    setLocNewCode('');
                    setLocNewName('');
                    showToast(`Added ${code} to ${store}.`);
                    locNewCodeRef.current?.focus();
                  }}
                >
                  Add location
                </button>
              </div>
              <div id="locTable">
                {(() => {
                  const store = locStore || STORES[0];
                  const ls = locsFor(appState, store);
                  if (!ls.length) return <p className="sub">No locations for this store yet.</p>;
                  return (
                    <div className="tablebox">
                      <table>
                        <thead>
                          <tr>
                            <th>Location code (in the TXT file)</th>
                            <th>Name</th>
                            <th className="num">Sheets</th>
                            <th></th>
                          </tr>
                        </thead>
                        <tbody>
                          {ls.map((l, idx) => {
                            const used = allSheets.filter(x => x.shop === store && x.area === l.code).length;
                            return (
                              <tr key={`${l.code}-${idx}`}>
                                <td className="mono">{l.code}</td>
                                <td>{l.name || '—'}</td>
                                <td className="num">{used}</td>
                                <td>
                                  <button
                                    className="btn small danger"
                                    type="button"
                                    onClick={() => {
                                      commitState(draft => {
                                        draft.locations = draft.locations || {};
                                        draft.locations[store] = locsFor(draft, store).filter((_, i) => i !== idx);
                                        queueListOp(draft, {
                                          op: 'locations',
                                          locations: JSON.parse(JSON.stringify(draft.locations))
                                        });
                                      });
                                      showToast(`Removed ${l.code}. Sheets already using it keep it.`);
                                    }}
                                  >
                                    Remove
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}
              </div>
            </div>

            <div className="block" hidden>
              <h2>Barcodes that count every scan</h2>
              <p className="note">
                For products where every unit carries the same barcode. Each scan of these counts as one more unit instead of being flagged as already counted. You can also mark them in your serial list file with a fourth column headed <code>Count every scan</code> and a <code>Y</code>.
              </p>
              <div className="toolbar">
                <input
                  ref={multiInRef}
                  type="text"
                  id="multiIn"
                  placeholder="Scan or type the barcode"
                  autoComplete="off"
                  value={multiInput}
                  onChange={e => setMultiInput(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const v = norm(multiInput);
                      if (!v) {
                        showToast('Scan or type the barcode first.');
                        multiInRef.current?.focus();
                        return;
                      }
                      setMultiBarcode(v, true);
                      setMultiInput('');
                      showToast(`${v} now counts every scan.`);
                    }
                  }}
                />
                <button
                  className="btn"
                  type="button"
                  id="multiAdd"
                  onClick={() => {
                    const v = norm(multiInput);
                    if (!v) {
                      showToast('Scan or type the barcode first.');
                      multiInRef.current?.focus();
                      return;
                    }
                    setMultiBarcode(v, true);
                    setMultiInput('');
                    showToast(`${v} now counts every scan.`);
                  }}
                >
                  Add
                </button>
              </div>
              <div id="multiList">
                {multiBarcodeKeys.length ? (
                  <div className="tablebox">
                    <table>
                      <tbody>
                        {multiBarcodeKeys.map(k => {
                          const c = k.endsWith('*')
                            ? (appState.prefixes.find(p => p.prefix + '*' === k) || {}).code
                            : lookupSerial(appState, k);
                          return (
                            <tr key={k}>
                              <td className="mono">{k}</td>
                              <td>
                                {c ? (
                                  <>
                                    <span className="mono">{c}</span> {appState.products[c] || ''}
                                  </>
                                ) : (
                                  <span className="sub">Not on the serial list yet</span>
                                )}
                              </td>
                              <td>
                                <button
                                  className="btn small danger"
                                  type="button"
                                  onClick={() => {
                                    setMultiBarcode(k, false);
                                    showToast(`${k} is back to one count per barcode.`);
                                  }}
                                >
                                  Remove
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="sub">None yet.</p>
                )}
              </div>
            </div>

            <textarea
              id="pasteBox"
              placeholder={
                'Or paste rows here, one per line (product code, description, serial):\n999989\tBeef T-bone 1kg\t123456789\n999989\tBeef T-bone 1kg\t123456790'
              }
              value={pasteBox}
              onChange={e => setPasteBox(e.target.value)}
            />
            <div className="toolbar">
              <button
                className="btn primary"
                type="button"
                id="pasteBtn"
                onClick={() => {
                  if (!pasteBox.trim()) {
                    setImportBanner({
                      kind: 'bad',
                      errorText:
                        'The paste box is empty. Copy the columns in Excel, click in the box, press Ctrl + V, then click Load pasted rows.'
                    });
                    return;
                  }
                  loadSerialRows(parseText(pasteBox), 'the pasted rows');
                  setPasteBox('');
                }}
              >
                Load pasted rows
              </button>
              <button
                className="btn"
                type="button"
                id="exportList"
                onClick={() => exportSerialListCsv(stateRef.current, exportCallbacks)}
              >
                Export serial list (CSV)
              </button>
              <button
                className="btn"
                type="button"
                id="addProdBtn"
                onClick={() => {
                  setAddProdOpen(prev => !prev);
                  setEditingRow(null);
                }}
              >
                {addProdOpen ? 'Cancel add' : '+ Add product'}
              </button>
              <span className="sub" id="listMsg">
                {appState.example
                  ? 'The list below is example data. Load your own to replace it.'
                  : `${totalProductCount.toLocaleString()} product${totalProductCount === 1 ? '' : 's'} in system (${totalSerialCount.toLocaleString()} barcode${totalSerialCount === 1 ? '' : 's'}${withoutSerialCount ? `, ${withoutSerialCount.toLocaleString()} without barcode` : ''}).`}
              </span>
            </div>

            {addProdOpen && (
              <div className="block" id="addProdPanel">
                <h2>Add product to list</h2>
                <div className="fgrid">
                  <div className="field">
                    <label className="lbl" htmlFor="apCode">Product code</label>
                    <input
                      id="apCode"
                      type="text"
                      autoComplete="off"
                      placeholder="e.g. 340754"
                      value={newProdDraft.code}
                      onChange={e => setNewProdDraft(prev => ({ ...prev, code: e.target.value }))}
                    />
                  </div>
                  <div className="field">
                    <label className="lbl" htmlFor="apDesc">Description</label>
                    <input
                      id="apDesc"
                      type="text"
                      autoComplete="off"
                      placeholder="e.g. Beef Fillet 1kg"
                      value={newProdDraft.desc}
                      onChange={e => setNewProdDraft(prev => ({ ...prev, desc: e.target.value }))}
                    />
                  </div>
                  <div className="field">
                    <label className="lbl" htmlFor="apSerial">Serial / barcode (optional)</label>
                    <input
                      id="apSerial"
                      type="text"
                      autoComplete="off"
                      placeholder="Blank if none, or 6001* for prefix"
                      value={newProdDraft.serial}
                      onChange={e => setNewProdDraft(prev => ({ ...prev, serial: e.target.value }))}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCatalogProduct();
                        }
                      }}
                    />
                  </div>
                </div>
                <div className="toolbar">
                  <button className="btn primary" type="button" onClick={handleAddCatalogProduct}>
                    Save product
                  </button>
                  <button className="btn" type="button" onClick={() => setAddProdOpen(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            <div className="toolbar">
              <input
                type="text"
                id="listFilter"
                placeholder="Search products by code, description or serial/barcode"
                aria-label="Search products"
                value={listFilter}
                onChange={e => setListFilter(e.target.value)}
              />
              {listFilter && (
                <button className="btn small" type="button" onClick={() => setListFilter('')}>
                  Clear search
                </button>
              )}
            </div>

            <div className="tablebox">
              <table>
                <thead>
                  <tr>
                    <th>Product code</th>
                    <th>Description</th>
                    <th>Serial number</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody id="listBody">
                  {filteredCatalogRows.length ? (
                    filteredCatalogRows.slice(0, 200).map(row => {
                      const isEditing = editingRow && editingRow.id === row.id;
                      const isDeleting = deletingRowId === row.id;
                      if (isEditing) {
                        return (
                          <tr key={row.id} className="hit">
                            <td>
                              <input
                                type="text"
                                className="editinput mono"
                                aria-label="Edit product code"
                                autoComplete="off"
                                value={editingRow.code}
                                onChange={e => setEditingRow(prev => ({ ...prev, code: e.target.value }))}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveEditedRow();
                                  }
                                  if (e.key === 'Escape') setEditingRow(null);
                                }}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="editinput"
                                aria-label="Edit description"
                                autoComplete="off"
                                value={editingRow.desc}
                                onChange={e => setEditingRow(prev => ({ ...prev, desc: e.target.value }))}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveEditedRow();
                                  }
                                  if (e.key === 'Escape') setEditingRow(null);
                                }}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                className="editinput mono"
                                aria-label="Edit serial number"
                                placeholder="Optional"
                                autoComplete="off"
                                value={editingRow.serial}
                                onChange={e => setEditingRow(prev => ({ ...prev, serial: e.target.value }))}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    handleSaveEditedRow();
                                  }
                                  if (e.key === 'Escape') setEditingRow(null);
                                }}
                              />
                            </td>
                            <td>
                              <span className="rowacts">
                                <button className="btn small primary" type="button" onClick={handleSaveEditedRow}>
                                  Save
                                </button>
                                <button className="btn small" type="button" onClick={() => setEditingRow(null)}>
                                  Cancel
                                </button>
                              </span>
                            </td>
                          </tr>
                        );
                      }

                      return (
                        <tr key={row.id}>
                          <td className="mono">{row.code}</td>
                          <td>{row.desc || <span className="sub">—</span>}</td>
                          <td className="mono">
                            {row.serial ? (
                              <>
                                {row.serial}
                                {appState.multi[row.serial] ? (
                                  <>
                                    {' '}
                                    <span className="pill warn">every scan</span>
                                  </>
                                ) : null}
                              </>
                            ) : (
                              <span className="sub">No barcode</span>
                            )}
                          </td>
                          <td>
                            {isDeleting ? (
                              <span className="rowacts">
                                <button
                                  className="btn small danger"
                                  type="button"
                                  onClick={() => handleDeleteCatalogRow(row)}
                                >
                                  Confirm delete
                                </button>
                                <button
                                  className="btn small"
                                  type="button"
                                  onClick={() => setDeletingRowId(null)}
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <span className="rowacts">
                                <button
                                  className="btn small"
                                  type="button"
                                  onClick={() => {
                                    setDeletingRowId(null);
                                    setEditingRow({
                                      id: row.id,
                                      origKind: row.kind,
                                      origCode: row.code,
                                      origSerial: row.serial,
                                      code: row.code,
                                      desc: row.desc,
                                      serial: row.serial
                                    });
                                  }}
                                >
                                  Edit
                                </button>
                                <button
                                  className="btn small danger"
                                  type="button"
                                  onClick={() => {
                                    setEditingRow(null);
                                    setDeletingRowId(row.id);
                                  }}
                                >
                                  Delete
                                </button>
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={4} className="empty">
                        {catalogRows.length ? 'No products match this search.' : 'No serial list loaded.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="sub" id="listMore">
              {filteredCatalogRows.length > 200
                ? `Showing 200 of ${filteredCatalogRows.length.toLocaleString()} matching rows. Use search above to find a specific product.`
                : listFilter && filteredCatalogRows.length
                  ? `Showing ${plural(filteredCatalogRows.length, 'matching row')}.`
                  : ''}
            </div>
          </section>
        )}

        {/* Copy fallback area */}
        {copyFallbackText !== null && (
          <div className="block" id="copyArea" ref={copyAreaRef}>
            <p className="note">
              Saving the file wasn&apos;t allowed here. Copy the text below and paste it into Excel or Notepad.
            </p>
            <textarea id="copyText" readOnly value={copyFallbackText} />
            <div>
              <button
                className="btn small"
                type="button"
                id="copyClose"
                onClick={() => setCopyFallbackText(null)}
              >
                Close
              </button>
            </div>
          </div>
        )}
      </div>

      {toastMsg && (
        <div className="toast" id="toast">
          {toastMsg}
        </div>
      )}
    </>
  );
}
