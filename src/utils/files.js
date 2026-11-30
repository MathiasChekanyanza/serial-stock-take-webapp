import * as XLSX from 'xlsx';

export const LIST_SPECS = [
  /serial|barcode|bar code|s\/n|imei/,
  /product|code|sku|item|article|material/,
  /desc|name/,
  /every|multi|repeat|each/
];
// serial list layout: A = product code, B = description, C = serial number
export const LIST_ORDER = [2, 0, 1, 3];
export const listHeader = (row, idx) => {
  const sv = String(row[idx[0]] || '');
  return !!sv && !/\d/.test(sv);
};
export const SYS_SPECS = [
  /product|code|sku|item|article|material/,
  /qty|quantity|stock|system|balance|on hand|soh/
];

export function splitCSV(line, d) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          q = false;
        }
      } else {
        cur += c;
      }
    } else if (c === '"') {
      q = true;
    } else if (c === d) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out.map(x => x.trim());
}

export function parseText(text) {
  text = String(text).replace(/^\uFEFF/, '');
  const ls = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
  if (!ls.length) return [];
  const first = ls[0];
  const delim = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  return ls.map(l => splitCSV(l, delim));
}

function cellText(v) {
  if (typeof v === 'number') {
    return Number.isInteger(v)
      ? v.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 0 })
      : String(v);
  }
  return String(v ?? '');
}

function decodeText(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

export function readSpreadsheet(buf) {
  const wb = XLSX.read(buf, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }).map(r => r.map(cellText));
}

export function readUploadedFile(file, onRows, onError) {
  const r = new FileReader();
  r.onerror = () =>
    onError(`Couldn't read ${file.name}. If the file is open in Excel, close it and try again.`);
  r.onload = () => {
    try {
      const rows = /\.(xlsx|xlsm|xls|ods)$/i.test(file.name)
        ? readSpreadsheet(r.result)
        : parseText(decodeText(r.result));
      onRows(rows);
    } catch (err) {
      onError(
        `Couldn't read ${file.name}. ${err.message || ''} If the file is password protected, remove the password or save it as CSV.`
      );
    }
  };
  r.readAsArrayBuffer(file);
}

export function arrange(rows, specs, order, looksLikeHeader) {
  rows = rows
    .map(r => r.map(c => String(c ?? '').replace(/^\uFEFF/, '').trim()))
    .filter(r => r.some(c => c));
  let idx = order || specs.map((_, i) => i);
  for (let h = 0; h < Math.min(rows.length, 10); h++) {
    const r = rows[h].map(c => c.toLowerCase());
    const found = [];
    specs.forEach((re, k) => {
      found[k] = r.findIndex((c, i) => !found.includes(i) && re.test(c));
    });
    if (found[0] >= 0 && found[1] >= 0) {
      idx = found;
      rows = rows.slice(h + 1);
      return rows.map(r2 => idx.map(i => (i >= 0 ? r2[i] : '')));
    }
  }
  if (
    rows.length &&
    (looksLikeHeader
      ? looksLikeHeader(rows[0], idx)
      : /[a-z]{3,}/i.test(rows[0][0]) && /[a-z]{3,}/i.test(rows[0][1] || ''))
  ) {
    rows = rows.slice(1);
  }
  return rows.map(r => idx.map(i => r[i]));
}

export const csvCell = v =>
  /[",\n;]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
export const safeName = s => String(s || '').replace(/[^\w-]+/g, '_').replace(/^_|_$/g, '');
export const baseName = sh => [sh.id, safeName(sh.shop), safeName(sh.area), sh.date].filter(Boolean).join('_');
export const txtLine = (code, qty, numFn, loc) => `${code},${numFn(qty)},${loc}`;

/**
 * Saves/downloads a file cleanly across Desktop browsers, Android Chrome, and iPhone Safari / PWA,
 * falling back to clipboard / copy box if downloads are blocked.
 */
export async function offerDownload(filename, blob, textFallback, { onToast, onCopyFallback }) {
  try {
    const isStandaloneIos =
      typeof navigator !== 'undefined' &&
      /iPad|iPhone|iPod/.test(navigator.userAgent || '') &&
      window.navigator.standalone === true;

    // On iOS Home Screen standalone PWA, Web Share API with files gives native "Save to Files" / AirDrop / WhatsApp sheet
    if (isStandaloneIos && navigator.canShare && typeof File !== 'undefined') {
      const shareFile = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
      if (navigator.canShare({ files: [shareFile] })) {
        try {
          await navigator.share({ files: [shareFile], title: filename });
          onToast(`Saved ${filename}.`);
          return true;
        } catch (err) {
          if (err && err.name === 'AbortError') {
            onToast('Save cancelled.');
            return false;
          }
        }
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    onToast(`Saved ${filename} to Downloads.`);
    return true;
  } catch {}

  if (textFallback != null && onCopyFallback) {
    onCopyFallback(textFallback);
    try {
      await navigator.clipboard.writeText(textFallback);
      onToast('Copied to clipboard.');
    } catch {}
    return true;
  }

  onToast("Saving files isn't available in this view. Open the app in Chrome, Safari or Edge and try again.");
  return false;
}
