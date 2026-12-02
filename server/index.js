import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';
import { createStocktakeDb } from './db.js';
import { ensureLocalHttpsCerts, getLanIpv4Addresses } from './tls.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT_DIR, 'data');

export const VERSION = '2.5.0';

export function buildServer({
  port = Number(process.env.PORT || process.argv[2] || 8080),
  httpsPort = process.env.HTTPS_PORT !== undefined
    ? Number(process.env.HTTPS_PORT)
    : process.argv[3] !== undefined
      ? Number(process.argv[3])
      : port === 8080
        ? 8443
        : port + 363,
  dataDir = DATA_DIR,
  distDir = DIST_DIR,
  enableHttps = process.env.HTTPS_PORT !== '0'
} = {}) {
  const store = createStocktakeDb({
    dataDir,
    legacyJsonPaths: [path.join(ROOT_DIR, 'legacy', 'data', 'stocktake-data.json')]
  });

  const tls = enableHttps ? ensureLocalHttpsCerts(dataDir) : null;

  const app = express();
  app.disable('x-powered-by');
  app.use(compression());
  app.use(express.json({ limit: '100mb' }));

  // Match both /api/... and nested path prefixes (.../api/...), plus /ca.crt download
  app.use((req, res, next) => {
    const p = req.path;

    if (req.method === 'GET' && (p === '/ca.crt' || p.endsWith('/api/ca.crt'))) {
      if (!tls) return res.status(404).type('text/plain').send('HTTPS disabled');
      res.set('Cache-Control', 'no-cache');
      res.set('Content-Disposition', 'attachment; filename="serial-stocktake-ca.crt"');
      return res.type('application/x-x509-ca-cert').send(tls.caCertPem);
    }

    if (req.method === 'GET' && p.endsWith('/api/ping')) {
      res.set('Cache-Control', 'no-cache');
      return res.json({
        app: 'serial-stocktake-server',
        version: VERSION,
        storage: 'sqlite',
        httpsPort: tls ? httpsPort : null
      });
    }

    if (req.method === 'POST' && p.endsWith('/api/sync')) {
      res.set('Cache-Control', 'no-cache');
      try {
        const result = store.sync(req.body || {});
        return res.json(result);
      } catch (err) {
        console.error('Sync error:', err);
        return res.status(500).json({ error: 'server error' });
      }
    }

    if (req.method === 'GET' && p.endsWith('/api/export')) {
      res.set('Cache-Control', 'no-cache');
      try {
        const d = new Date().toISOString().slice(0, 10);
        const payload = store.exportJson();
        res.set('Content-Disposition', `attachment; filename="stocktake-server-data-${d}.json"`);
        return res.type('application/json').send(JSON.stringify(payload));
      } catch (err) {
        console.error('Export error:', err);
        return res.status(500).json({ error: 'export failed' });
      }
    }

    if (req.method === 'GET' && p.endsWith('/api/export.db')) {
      res.set('Cache-Control', 'no-cache');
      const d = new Date().toISOString().slice(0, 10);
      const tmpFile = path.join(dataDir, `export-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
      try {
        store.createSqliteSnapshot(tmpFile);
        return res.download(tmpFile, `stocktake-${d}.db`, () => {
          try { fs.unlinkSync(tmpFile); } catch {}
        });
      } catch (err) {
        try { fs.unlinkSync(tmpFile); } catch {}
        console.error('DB export error:', err);
        return res.status(500).json({ error: 'sqlite export failed' });
      }
    }

    next();
  });

  if (fs.existsSync(distDir)) {
    app.use(
      express.static(distDir, {
        etag: true,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html') || filePath.endsWith('sw.js') || filePath.endsWith('.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        }
      })
    );

    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.includes('/api/')) return next();
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.set('Cache-Control', 'no-cache');
        return res.sendFile(indexFile);
      }
      next();
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(503).type('text/plain').send('Frontend build not found in dist/. Run "npm run build" first.');
    });
  }

  const backupTimer = setInterval(() => {
    try {
      store.maybeBackup(false);
    } catch (err) {
      console.error('Backup failed:', err.message);
    }
  }, 60 * 1000);
  backupTimer.unref();

  return { app, store, port, httpsPort, tls, backupTimer };
}

// Run directly when executed as main entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { app, store, port, httpsPort, tls, backupTimer } = buildServer();
  const httpServer = http.createServer(app);
  const httpsServer = tls ? https.createServer({ key: tls.keyPem, cert: tls.certPem }, app) : null;

  httpServer.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.error(
        `\n  Port ${port} is already in use. Close the other server, or start on another port:  npm start -- 8081\n`
      );
    } else {
      console.error(e);
    }
    store.close();
    process.exit(1);
  });

  if (httpsServer) {
    httpsServer.on('error', e => {
      if (e.code === 'EADDRINUSE') {
        console.warn(`  Warning: HTTPS port ${httpsPort} is already in use; continuing on HTTP port ${port} only.`);
      } else {
        console.warn(`  Warning: HTTPS server error: ${e.message}`);
      }
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    const startPrint = httpsReady => {
      const addrs = getLanIpv4Addresses();
      const primaryIp = addrs[0] || 'localhost';
      console.log('');
      console.log(`  Serial Stock Take server ${VERSION} (Node.js + SQLite) is running.`);
      console.log('');
      console.log('  Standard browser access (Phones, Mobile Scanners, Tablets, PCs):');
      (addrs.length ? addrs : ['(no network found - check this server is connected to Wi-Fi or LAN)']).forEach(a => {
        console.log('      http://' + a + (a.includes('.') ? ':' + port : ''));
      });
      if (httpsReady && addrs.length) {
        console.log('');
        console.log('  Full Offline PWA Install (HTTPS for Android, iPhone & Desktop):');
        addrs.forEach(a => {
          console.log(`      https://${a}:${httpsPort}`);
        });
        console.log(`      1-time Root Certificate download:  http://${primaryIp}:${port}/ca.crt`);
      }
      console.log('');
      console.log('  On this computer:  http://localhost:' + port);
      console.log('  SQLite database:   ' + store.dbPath);
      console.log('');
      console.log('  Keep this window open while counting. Press Ctrl+C or close it to stop.');
      console.log('');
    };

    if (httpsServer && httpsPort > 0) {
      httpsServer.listen(httpsPort, '0.0.0.0', () => startPrint(true));
      httpsServer.once('error', () => startPrint(false));
    } else {
      startPrint(false);
    }
  });

  const shutdown = () => {
    clearInterval(backupTimer);
    let pending = httpsServer && httpsServer.listening ? 2 : 1;
    const done = () => {
      pending -= 1;
      if (pending <= 0) {
        store.close();
        process.exit(0);
      }
    };
    httpServer.close(done);
    if (httpsServer && httpsServer.listening) httpsServer.close(done);
    setTimeout(() => {
      store.close();
      process.exit(0);
    }, 2000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
