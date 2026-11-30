import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import {
  CERT1,
  CERT2,
  SIGNERS,
  aggregate,
  fmtDate,
  fmtTime,
  groupOf,
  groupsOf,
  linesOf,
  locLabel,
  logRows,
  num,
  onLocList,
  plural,
  today,
  totalsOf,
  unitsOf
} from './helpers.js';
import { baseName, csvCell, offerDownload, safeName, txtLine } from './files.js';

function makePdf(o) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: o.landscape ? 'landscape' : 'portrait' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 14;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(o.title, M, 17);
  doc.setFontSize(12);
  doc.setTextColor(140, 28, 43);
  doc.text(o.right, W - M, 17, { align: 'right' });
  doc.setTextColor(0);
  doc.setDrawColor(0);
  doc.setLineWidth(0.4);
  doc.line(M, 20, W - M, 20);

  const cw = (W - 2 * M) / o.meta.length;
  let metaH = 1;
  o.meta.forEach(([k, val], i) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(90);
    doc.text(k.toUpperCase(), M + i * cw, 26);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(0);
    const lns = doc.splitTextToSize(String(val || '—'), cw - 4);
    doc.text(lns, M + i * cw, 31);
    metaH = Math.max(metaH, lns.length);
  });

  let y = 31 + metaH * 4.5 + 3;
  o.tables.forEach(tb => {
    if (tb.title) {
      if (y > H - 45) {
        doc.addPage();
        y = 18;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.text(tb.title, M, y + 3);
      y += 6;
    }
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, bottom: 16 },
      head: [tb.head],
      body: tb.body.length ? tb.body : [['', 'Nothing counted', ...tb.head.slice(2).map(() => '')]],
      foot: tb.foot && tb.foot.length ? tb.foot : undefined,
      showFoot: 'lastPage',
      showHead: 'everyPage',
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: tb.small ? 8 : 9,
        cellPadding: 1.8,
        lineColor: [0, 0, 0],
        lineWidth: 0.2,
        textColor: [0, 0, 0],
        valign: 'middle'
      },
      headStyles: { fillColor: [230, 230, 230], textColor: [0, 0, 0], fontStyle: 'bold', fontSize: 8.5 },
      footStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold' },
      columnStyles: tb.cols || {},
      didParseCell: d => {
        if ((tb.num || []).includes(d.column.index)) d.cell.styles.halign = 'right';
      }
    });
    y = doc.lastAutoTable.finalY + 5;
    (tb.notes || []).filter(Boolean).forEach(n => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      const ls = doc.splitTextToSize(n, W - 2 * M);
      if (y + ls.length * 4.2 > H - 18) {
        doc.addPage();
        y = 18;
      }
      doc.text(ls, M, y + 2);
      y += ls.length * 4.2 + 2;
    });
    y += 2;
  });

  if (o.signoff) {
    const boxH = 74;
    if (y + boxH > H - 18) {
      doc.addPage();
      y = 18;
    }
    doc.setDrawColor(46, 125, 50);
    doc.setLineWidth(0.35);
    doc.setLineDashPattern([1.6, 1.2], 0);
    doc.rect(M, y, W - 2 * M, boxH);
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(0);
    doc.setFont('times', 'bold');
    doc.setFontSize(10);
    const certLines = [
      ...doc.splitTextToSize(CERT1, W - 2 * M - 6),
      ...doc.splitTextToSize(CERT2, W - 2 * M - 6)
    ];
    doc.text(certLines, M + 3, y + 6);
    let ry = y + 6 + certLines.length * 4.6 + 4;
    const xName = M + 62;
    const lw = 55;
    const xSig = Math.min(M + 125, W - M - lw - 4);
    doc.text('Name', xName, ry);
    doc.text('Signature', xSig, ry);
    ry += 10;
    doc.setLineWidth(0.3);
    SIGNERS.forEach(([k, label]) => {
      doc.setFont('times', 'bold');
      doc.setFontSize(10);
      doc.text(label, M + 3, ry);
      if (o.signoff[k]) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9.5);
        doc.text(doc.splitTextToSize(o.signoff[k], lw - 2)[0], xName + 1, ry - 1);
      }
      doc.line(xName, ry + 1, xName + lw, ry + 1);
      doc.line(xSig, ry + 1, xSig + lw, ry + 1);
      ry += 10.5;
    });
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(90);
    doc.text(doc.splitTextToSize(o.footer, W - 2 * M - 25)[0], M, H - 8);
    doc.text(`Page ${i} of ${pages}`, W - M, H - 8, { align: 'right' });
    doc.setTextColor(0);
  }
  return doc;
}

function sheetInfo(state, sh) {
  const g = groupOf(state, sh);
  const idx = g.findIndex(x => x.id === sh.id);
  return { g, idx, multi: g.length > 1, seq: `${idx + 1} of ${g.length}` };
}

export async function exportSheetPdf(state, sh, callbacks) {
  const { g, idx, multi, seq } = sheetInfo(state, sh);
  const ls = linesOf(state, sh, false);
  const t = totalsOf(ls);
  const unk = sh.scans.filter(s => !s.code).length;
  const head = ['Product code', 'Description', 'Qty counted'];
  const body = ls.map(l => [l.code, l.desc, num(l.counted)]);
  const foot = [['Total', '', num(t.counted)]];

  const doc = makePdf({
    title: 'STOCK COUNT SHEET',
    right: sh.id,
    meta: [
      ['Store', sh.shop],
      ['Stocktake date', fmtDate(sh.date)],
      ['Count location', locLabel(state, sh.shop, sh.area)],
      ['Sheet', seq],
      ['Status', sh.status === 'open' ? 'Open' : 'Closed']
    ],
    tables: [
      {
        head,
        body,
        foot,
        num: [2],
        cols: { 0: { cellWidth: 30 }, 2: { cellWidth: 28 } },
        notes: [
          unk ? `Unknown serials scanned (not included in totals): ${unk}` : '',
          multi
            ? `This is sheet ${idx + 1} of ${g.length} in this stock take. The stock take summary adds up all sheets.`
            : ''
        ]
      }
    ],
    signoff: sh.signoff,
    footer: `${sh.id} · ${sh.shop} · ${sh.area} · ${fmtDate(sh.date)} · Printed ${fmtTime(Date.now())} · ${plural(sh.scans.length + sh.manual.length, 'line')} entered`
  });

  if (await offerDownload(`${baseName(sh)}.pdf`, doc.output('blob'), null, callbacks)) {
    callbacks.onLogExport('count sheet (PDF)', [sh.id]);
  }
}

export async function exportSheetXlsx(state, sh, callbacks) {
  const { multi, seq, g } = sheetInfo(state, sh);
  const ls = linesOf(state, sh, false);
  const t = totalsOf(ls);
  const unk = sh.scans.filter(s => !s.code).length;
  const a = [
    ['STOCK COUNT SHEET'],
    ['Sheet number', sh.id],
    ['Store', sh.shop],
    ['Stocktake date', fmtDate(sh.date)],
    ['Count location', locLabel(state, sh.shop, sh.area)],
    ['Sheet in stock take', seq],
    ['Status', sh.status === 'open' ? 'Open' : 'Closed'],
    ['Created', fmtTime(sh.created)],
    ['Exported', fmtTime(Date.now())],
    [],
    ['Product code', 'Description', 'Qty counted'],
    ...ls.map(l => [l.code, l.desc, l.counted]),
    ['Total', '', t.counted],
    ...(multi ? [[], [`Sheet ${seq} of a ${g.length}-sheet stock take. The stock take summary adds up all sheets.`]] : []),
    ...(unk ? [[], [`Unknown serials scanned (not in totals): ${unk}`]] : []),
    [],
    [CERT1],
    [CERT2],
    [],
    ['', 'Name', '', 'Signature'],
    ...SIGNERS.map(([k, label]) => [label, sh.signoff[k] || '', '', '______________________'])
  ];

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(a);
  ws['!cols'] = [{ wch: 22 }, { wch: 40 }, { wch: 14 }];
  XLSX.utils.book_append_sheet(wb, ws, 'Count sheet');

  const log = [
    ['Time', 'Type', 'Serial', 'Product code', 'Description', 'Qty'],
    ...logRows(state, [sh]).map(r => [fmtTime(r.t), r.type, r.serial, r.code, r.desc, r.qty])
  ];
  const ws2 = XLSX.utils.aoa_to_sheet(log);
  ws2['!cols'] = [{ wch: 24 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 34 }, { wch: 6 }];
  XLSX.utils.book_append_sheet(wb, ws2, 'Scan log');

  const tr = [['Date & time', 'Event'], ...[...sh.trail].sort((x, y) => x.t - y.t).map(e => [fmtTime(e.t), e.msg])];
  const ws3 = XLSX.utils.aoa_to_sheet(tr);
  ws3['!cols'] = [{ wch: 24 }, { wch: 80 }];
  XLSX.utils.book_append_sheet(wb, ws3, 'Date trail');

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  if (await offerDownload(`${baseName(sh)}.xlsx`, blob, null, callbacks)) {
    callbacks.onLogExport('count sheet (Excel)', [sh.id]);
  }
}

export async function exportSheetTxt(state, sh, callbacks) {
  const ls = aggregate(state, [sh], null).filter(l => l.counted !== 0);
  if (!ls.length) {
    callbacks.onToast('Nothing counted on this sheet yet.');
    return;
  }
  if (!sh.area) {
    callbacks.onToast('Set the count location for this sheet first.');
    return;
  }
  const body = ls.map(l => txtLine(l.code, l.counted, num, sh.area)).join('\r\n') + '\r\n';
  if (await offerDownload(`${baseName(sh)}.txt`, new Blob([body], { type: 'text/plain' }), body, callbacks)) {
    callbacks.onLogExport(`this sheet only (TXT: code,qty,${sh.area}, ${ls.length} lines)`, [sh.id]);
  }
  const unk = sh.scans.filter(s => !s.code).length;
  if (unk) {
    setTimeout(
      () =>
        callbacks.onToast(
          `${unk} unknown serial scan${unk > 1 ? 's are' : ' is'} not in the TXT file. Assign them in the Unknown tab.`
        ),
      2800
    );
  }
}

export async function exportSheetLogCsv(state, sh, callbacks) {
  const rows = [
    ['Sheet number', 'Shop', 'Count location', 'Stocktake date', 'Time', 'Type', 'Serial', 'Product code', 'Description', 'Qty'],
    ...logRows(state, [sh]).map(r => [
      sh.id,
      sh.shop,
      sh.area,
      sh.date,
      fmtTime(r.t),
      r.type,
      r.serial,
      r.code,
      r.desc,
      r.qty
    ])
  ];
  const text = rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  if (await offerDownload(`${baseName(sh)}_scanlog.csv`, new Blob([text], { type: 'text/csv' }), text, callbacks)) {
    callbacks.onLogExport('scan log (CSV)', [sh.id]);
  }
}

export async function exportStocktakeSummary(state, key, kind, callbacks) {
  const g = groupsOf(state).find(x => x.key === key);
  if (!g) return;
  const sys = state.groupSystem[key] || {};
  const ls = aggregate(state, g.sheets, sys);
  const t = totalsOf(ls);
  const openN = g.sheets.filter(s => s.status === 'open').length;
  const unk = g.sheets.reduce((n, s) => n + s.scans.filter(x => !x.code).length, 0);
  const base = `${safeName(g.shop)}_${g.date}_stocktake`;
  const n = g.sheets.length;
  const sheetLabel = (s, i) => `Sheet ${i + 1}${s.area ? ' ' + locLabel(state, s.shop, s.area) : ''}`;
  let ok = false;

  if (kind === 'txt') {
    // one line per product per location: sheets at the same location are added together
    const byLoc = new Map();
    g.sheets.forEach(x => {
      const k = x.area || '';
      if (!byLoc.has(k)) byLoc.set(k, []);
      byLoc.get(k).push(x);
    });
    const out = [];
    byLoc.forEach((shs, loc) => {
      aggregate(state, shs, null)
        .filter(l => l.counted !== 0)
        .forEach(l => out.push(txtLine(l.code, l.counted, num, loc)));
    });
    if (!out.length) {
      callbacks.onToast('Nothing counted in this stock take yet.');
      return;
    }
    const off = g.sheets.filter(x => !onLocList(state, x));
    const body = out.join('\r\n') + '\r\n';
    if (off.length) {
      setTimeout(
        () =>
          callbacks.onToast(
            `Check: ${plural(off.length, 'sheet')} ${off.length === 1 ? 'has' : 'have'} a location that isn't on the store's location list (${off.map(x => x.area || 'none').join(', ')}). Use Change location on ${off.length === 1 ? 'it' : 'them'} before importing.`
          ),
        2900
      );
    }
    ok = await offerDownload(`${base}_combined_import.txt`, new Blob([body], { type: 'text/plain' }), body, callbacks);
  }

  if (kind === 'pdf') {
    const per = n <= 5;
    const head = ['Product code', 'Description', ...(per ? g.sheets.map(sheetLabel) : []), 'Total counted'];
    const body = ls.map(l => [
      l.code,
      l.desc,
      ...(per ? g.sheets.map(s => (l.per[s.id] ? num(l.per[s.id]) : '')) : []),
      num(l.counted)
    ]);
    const foot = [
      ['Total', '', ...(per ? g.sheets.map(s => num(unitsOf(state, s))) : []), num(t.counted)]
    ];
    const numCols = Array.from({ length: head.length - 2 }, (_, i) => i + 2);
    const doc = makePdf({
      title: 'STOCK TAKE SUMMARY',
      right: plural(n, 'sheet'),
      landscape: per && n >= 3,
      meta: [
        ['Store', g.shop],
        ['Stocktake date', fmtDate(g.date)],
        ['Count sheets', `${n} (${openN} open)`],
        ['Status', openN ? 'Count in progress' : 'All sheets closed']
      ],
      tables: [
        {
          head,
          body,
          foot,
          num: numCols,
          small: per && n >= 3,
          cols: { 0: { cellWidth: 24 } },
          notes: [
            openN ? `${plural(openN, 'sheet')} still open. These totals can change until every sheet is closed.` : '',
            unk ? `Unknown serials scanned across all sheets (not included in totals): ${unk}` : ''
          ]
        },
        {
          title: 'Count sheets in this stock take',
          head: ['#', 'Sheet number', 'Count location', 'Status', 'Units', 'Recorder', 'Checker'],
          body: g.sheets.map((s, i) => [
            String(i + 1),
            s.id,
            locLabel(state, s.shop, s.area),
            s.status === 'open' ? 'Open' : 'Closed',
            num(unitsOf(state, s)),
            s.signoff.rec || '',
            s.signoff.chk || ''
          ]),
          num: [0, 4],
          cols: {}
        }
      ],
      signoff: {},
      footer: `Stock take summary · ${g.shop} · ${fmtDate(g.date)} · ${plural(n, 'sheet')} · Printed ${fmtTime(Date.now())}`
    });
    ok = await offerDownload(`${base}_summary.pdf`, doc.output('blob'), null, callbacks);
  }

  if (kind === 'xlsx') {
    const hdr = [
      'Product code',
      'Description',
      ...g.sheets.map((s, i) => `${sheetLabel(s, i)} (${s.id})`),
      'Total counted'
    ];
    const a = [
      ['STOCK TAKE SUMMARY'],
      ['Store', g.shop],
      ['Stocktake date', fmtDate(g.date)],
      ['Count sheets', n],
      ['Open sheets', openN],
      ['Exported', fmtTime(Date.now())],
      [],
      hdr,
      ...ls.map(l => [
        l.code,
        l.desc,
        ...g.sheets.map(s => l.per[s.id] || ''),
        l.counted
      ]),
      ['Total', '', ...g.sheets.map(s => unitsOf(state, s)), t.counted],
      ...(unk ? [[], [`Unknown serials scanned across all sheets (not in totals): ${unk}`]] : []),
      ...(openN ? [[], [`${plural(openN, 'sheet')} still open. Totals can change until every sheet is closed.`]] : []),
      [],
      [CERT1],
      [CERT2],
      [],
      ['', 'Name', '', 'Signature'],
      ...SIGNERS.map(([, label]) => [label, '', '', '______________________'])
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(a);
    ws['!cols'] = [{ wch: 22 }, { wch: 40 }, ...g.sheets.map(() => ({ wch: 16 })), { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Summary');

    const sl = [
      ['#', 'Sheet number', 'Count location', 'Status', 'Units', 'Scans', 'Manual lines', 'Recorder', 'Checker', 'Created', 'Last activity'],
      ...g.sheets.map((s, i) => [
        i + 1,
        s.id,
        s.area,
        s.status === 'open' ? 'Open' : 'Closed',
        unitsOf(state, s),
        s.scans.length,
        s.manual.length,
        s.signoff.rec,
        s.signoff.chk,
        fmtTime(s.created),
        fmtTime(s.updated)
      ])
    ];
    const ws2 = XLSX.utils.aoa_to_sheet(sl);
    ws2['!cols'] = [
      { wch: 4 },
      { wch: 16 },
      { wch: 22 },
      { wch: 8 },
      { wch: 8 },
      { wch: 8 },
      { wch: 12 },
      { wch: 18 },
      { wch: 18 },
      { wch: 22 },
      { wch: 22 }
    ];
    XLSX.utils.book_append_sheet(wb, ws2, 'Count sheets');

    const log = [
      ['Sheet number', 'Count location', 'Time', 'Type', 'Serial', 'Product code', 'Description', 'Qty'],
      ...logRows(state, g.sheets).map(r => [r.sh.id, r.sh.area, fmtTime(r.t), r.type, r.serial, r.code, r.desc, r.qty])
    ];
    const ws3 = XLSX.utils.aoa_to_sheet(log);
    ws3['!cols'] = [{ wch: 16 }, { wch: 20 }, { wch: 24 }, { wch: 18 }, { wch: 20 }, { wch: 14 }, { wch: 34 }, { wch: 6 }];
    XLSX.utils.book_append_sheet(wb, ws3, 'Scan log');

    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([out], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    ok = await offerDownload(`${base}_summary.xlsx`, blob, null, callbacks);
  }

  if (ok) {
    callbacks.onLogExport(
      `stock take summary (${kind.toUpperCase()}, ${plural(n, 'sheet')})`,
      g.sheets.map(s => s.id)
    );
    if (openN) {
      setTimeout(() => callbacks.onToast(`Note: ${plural(openN, 'sheet')} still open in this stock take.`), 2800);
    }
  }
}

export async function exportSerialListCsv(state, callbacks) {
  const coveredCodes = new Set([
    ...state.prefixes.map(p => p.code),
    ...Object.values(state.mapping)
  ]);
  const productOnlyRows = Object.entries(state.products)
    .filter(([c]) => !coveredCodes.has(c))
    .sort(([a], [b]) => String(a).localeCompare(String(b), undefined, { numeric: true }))
    .map(([c, desc]) => [c, desc || '', '', '']);

  const rows = [
    ['Product code', 'Description', 'Serial number', 'Count every scan'],
    ...state.prefixes.map(p => [
      p.code,
      state.products[p.code] || '',
      p.prefix + '*',
      state.multi[p.prefix + '*'] ? 'Y' : ''
    ]),
    ...Object.entries(state.mapping).map(([s, c]) => [
      c,
      state.products[c] || '',
      s,
      state.multi[s] ? 'Y' : ''
    ]),
    ...productOnlyRows
  ];
  const text = rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  await offerDownload(`serial-list-${today()}.csv`, new Blob([text], { type: 'text/csv' }), text, callbacks);
}

export async function exportBackupJson(state, callbacks) {
  const text = JSON.stringify({
    app: 'serial-stocktake',
    version: 2,
    exported: Date.now(),
    data: state
  });
  await offerDownload(`stocktake-backup-${today()}.json`, new Blob([text], { type: 'application/json' }), text, callbacks);
}
