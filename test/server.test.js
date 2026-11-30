import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildServer } from '../server/index.js';

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'stocktake-test-'));
}

test('SQLite sync server handles ping, multi-device CRDT sync, listOps, system quantities, and exports', async () => {
  const dataDir = makeTempDir();
  const distDir = makeTempDir();
  fs.writeFileSync(path.join(distDir, 'index.html'), '<!doctype html><html><body>Serial Stock Take</body></html>');

  const { app, store, tls, backupTimer } = buildServer({ port: 0, httpsPort: 0, dataDir, distDir });
  const httpServer = await new Promise(resolve => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const httpsServer = await new Promise(resolve => {
    const srv = https.createServer({ key: tls.keyPem, cert: tls.certPem }, app).listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = httpServer.address();
  const httpsAddr = httpsServer.address();
  const base = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Ping
    const pingRes = await fetch(`${base}/api/ping`);
    assert.equal(pingRes.status, 200);
    const pingJson = await pingRes.json();
    assert.equal(pingJson.app, 'serial-stocktake-server');
    assert.equal(pingJson.storage, 'sqlite');

    // 2. Device 1 uploads serial list and creates sheet ST-DV1-0001
    const sync1 = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: 'DV1',
        uid: 'uid-device-1',
        name: 'Counter Tablet 1',
        since: 0,
        listVer: 0,
        listOps: [
          {
            op: 'replace',
            mapping: { '100001': '999989', '100002': '999989' },
            prefixes: [{ prefix: '5500', code: '999450' }],
            products: { '999989': 'Beef T-bone 1kg', '999450': 'Chicken pack' },
            multi: { '888888': true }
          }
        ],
        sheets: [
          {
            id: 'ST-DV1-0001',
            shop: 'Texas Budiriro',
            date: '2026-11-26',
            area: 'Cold room 1',
            status: 'open',
            created: 1000,
            updated: 1100,
            mu: 1000,
            scans: [
              { id: 'sc1', serial: '100001', code: '999989', t: 1050 },
              { id: 'sc2', serial: '100002', code: '999989', t: 1060 }
            ],
            manual: [{ id: 'mn1', code: '999450', qty: 5, desc: '', how: 'manual', t: 1070 }],
            removed: [],
            signoff: { hod: '', mgr: '', rec: 'Jeff', chk: '' },
            trail: [{ t: 1000, msg: 'Sheet created' }]
          }
        ],
        sys: [{ key: 'texas budiriro|2026-11-26', code: '999989', q: 10, u: 1080 }]
      })
    }).then(r => r.json());

    assert.equal(sync1.device, 'DV1');
    assert.ok(sync1.seq > 0);
    assert.ok(sync1.listVer > 0);
    assert.equal(sync1.sheets.length, 1);

    // 3. Device 2 connects with colliding device code 'DV1' -> gets reassigned unique code & receives full list + sheet
    const sync2 = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: 'DV1',
        uid: 'uid-device-2',
        name: 'iPhone Supervisor',
        since: 0,
        listVer: 0,
        sheets: [],
        sys: [],
        listOps: []
      })
    }).then(r => r.json());

    assert.notEqual(sync2.device, 'DV1');
    assert.equal(sync2.list.mapping['100001'], '999989');
    assert.equal(sync2.list.prefixes[0].prefix, '5500');
    assert.equal(sync2.list.multi['888888'], true);
    assert.equal(sync2.sheets.length, 1);
    assert.equal(sync2.sheets[0].scans.length, 2);
    assert.equal(sync2.sys.length, 1);
    assert.equal(sync2.sys[0].q, 10);
    assert.equal(sync2.devices.length, 2);

    // 4. Supervisor removes scan 'sc2' and closes sheet on Device 2 while Device 1 adds scan 'sc3' -> CRDT merge preserves sc1 + sc3, removes sc2, keeps closed status
    const afterSupervisor = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: sync2.device,
        uid: 'uid-device-2',
        name: 'iPhone Supervisor',
        since: sync2.seq,
        listVer: sync2.listVer,
        sheets: [
          {
            ...sync2.sheets[0],
            status: 'closed',
            mu: 2000,
            updated: 2000,
            scans: [{ id: 'sc1', serial: '100001', code: '999989', t: 1050 }],
            removed: ['sc2'],
            trail: [...sync2.sheets[0].trail, { t: 2000, msg: 'Sheet closed and locked' }]
          }
        ]
      })
    }).then(r => r.json());
    assert.equal(afterSupervisor.sheets[0].status, 'closed');

    const afterCounterConcurrent = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: 'DV1',
        uid: 'uid-device-1',
        name: 'Counter Tablet 1',
        since: sync1.seq,
        listVer: sync1.listVer,
        sheets: [
          {
            ...sync1.sheets[0],
            status: 'open',
            mu: 1000,
            updated: 1500,
            scans: [
              ...sync1.sheets[0].scans,
              { id: 'sc3', serial: '550099', code: '999450', t: 1500 }
            ]
          }
        ]
      })
    }).then(r => r.json());

    const merged = afterCounterConcurrent.sheets[0];
    assert.equal(merged.status, 'closed');
    assert.deepEqual(
      merged.scans.map(s => s.id),
      ['sc1', 'sc3']
    );

    // 5. Inline product/serial edit & delete sync operations
    const afterListEdit = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: 'DV1',
        uid: 'uid-device-1',
        name: 'Counter Tablet 1',
        since: afterCounterConcurrent.seq,
        listVer: afterCounterConcurrent.listVer,
        listOps: [
          {
            op: 'merge',
            setProducts: { '999989': 'Beef T-bone Prime 1kg', '40006': 'Mackerel Retail' },
            deleteSerials: ['100002'],
            mapping: { '100099': '999989' },
            deletePrefixes: ['5500'],
            deleteProducts: ['999450']
          },
          {
            op: 'locations',
            locations: {
              'TMM-POMONA': [
                { code: '125', name: 'Main Store' },
                { code: 'TMM-Pomona-Beef', name: 'Beef Counter' }
              ]
            }
          }
        ]
      })
    }).then(r => r.json());
    assert.ok(afterListEdit.listVer > afterCounterConcurrent.listVer);
    assert.equal(afterListEdit.hasLocations, true);

    const sync2AfterEdit = await fetch(`${base}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: sync2.device,
        uid: 'uid-device-2',
        name: 'iPhone Supervisor',
        since: afterCounterConcurrent.seq,
        listVer: afterCounterConcurrent.listVer
      })
    }).then(r => r.json());
    assert.equal(sync2AfterEdit.list.products['999989'], 'Beef T-bone Prime 1kg');
    assert.equal(sync2AfterEdit.list.products['40006'], 'Mackerel Retail');
    assert.equal(sync2AfterEdit.list.products['999450'], undefined);
    assert.equal(sync2AfterEdit.list.mapping['100002'], undefined);
    assert.equal(sync2AfterEdit.list.mapping['100099'], '999989');
    assert.equal(sync2AfterEdit.list.prefixes.length, 0);
    assert.equal(sync2AfterEdit.hasLocations, true);
    assert.equal(sync2AfterEdit.list.locations['TMM-POMONA'].length, 2);
    assert.equal(sync2AfterEdit.list.locations['TMM-POMONA'][1].code, 'TMM-Pomona-Beef');

    // 6. Export JSON & SQLite snapshot
    const expJson = await fetch(`${base}/api/export`).then(r => r.json());
    assert.ok(expJson.sheets['ST-DV1-0001']);
    assert.equal(expJson.list.products['999989'], 'Beef T-bone Prime 1kg');

    const expDbRes = await fetch(`${base}/api/export.db`);
    assert.equal(expDbRes.status, 200);
    const dbBytes = new Uint8Array(await expDbRes.arrayBuffer());
    const header = new TextDecoder().decode(dbBytes.slice(0, 15));
    assert.equal(header, 'SQLite format 3');

    // 6. Static SPA index.html served
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const htmlText = await htmlRes.text();
    assert.ok(htmlText.includes('Serial Stock Take'));

    // 7. Root CA download & real trusted HTTPS TLS handshake (verifying SANs & <=398-day iOS rule)
    const caRes = await fetch(`${base}/ca.crt`);
    assert.equal(caRes.status, 200);
    const caPem = await caRes.text();
    assert.ok(caPem.includes('BEGIN CERTIFICATE'));

    const caX509 = new crypto.X509Certificate(caPem);
    const leafX509 = new crypto.X509Certificate(tls.certPem);
    assert.equal(caX509.ca, true);
    assert.equal(leafX509.ca, false);
    assert.equal(leafX509.verify(caX509.publicKey), true);
    assert.ok(leafX509.subjectAltName.includes('IP Address:127.0.0.1'));
    const validityDays = (Date.parse(leafX509.validTo) - Date.parse(leafX509.validFrom)) / (24 * 60 * 60 * 1000);
    assert.ok(validityDays <= 398, `Leaf cert validity (${validityDays}d) must be <= 398 days for iOS Safari`);

    const httpsPingJson = await new Promise((resolve, reject) => {
      https
        .get(
          `https://127.0.0.1:${httpsAddr.port}/api/ping`,
          { ca: caPem },
          res => {
            let body = '';
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
              try {
                assert.equal(res.statusCode, 200);
                resolve(JSON.parse(body));
              } catch (e) {
                reject(e);
              }
            });
          }
        )
        .on('error', reject);
    });
    assert.equal(httpsPingJson.app, 'serial-stocktake-server');
  } finally {
    clearInterval(backupTimer);
    await new Promise(resolve => httpsServer.close(resolve));
    await new Promise(resolve => httpServer.close(resolve));
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(distDir, { recursive: true, force: true });
  }
});
