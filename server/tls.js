import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Minimal, RFC 5280-compliant ASN.1 DER builder for generating a local Root CA
// and an iOS/Android/Desktop-compatible SAN server certificate (<= 398 days validity)
// using 100% built-in node:crypto (no external OpenSSL binary needed).

function encodeLength(len) {
  if (len < 0x80) return Buffer.from([len]);
  const bytes = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), encodeLength(buf.length), buf]);
}

const seq = (...items) => tlv(0x30, Buffer.concat(items));
const set = (...items) => tlv(0x31, Buffer.concat(items));
const bitString = buf => tlv(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
const octetString = buf => tlv(0x04, buf);
const boolTrue = () => Buffer.from([0x01, 0x01, 0xff]);
const nullVal = () => Buffer.from([0x05, 0x00]);
const utf8String = str => tlv(0x0c, Buffer.from(str, 'utf8'));
const ia5String = str => tlv(0x16, Buffer.from(str, 'ascii'));
const ctxExplicit = (num, inner) => tlv(0xa0 | num, inner);

function integer(bufOrNum) {
  let b;
  if (typeof bufOrNum === 'number') {
    if (bufOrNum === 0) return tlv(0x02, Buffer.from([0x00]));
    const arr = [];
    let n = bufOrNum;
    while (n > 0) {
      arr.unshift(n & 0xff);
      n = Math.floor(n / 256);
    }
    b = Buffer.from(arr);
  } else {
    b = Buffer.from(bufOrNum);
  }
  while (b.length > 1 && b[0] === 0x00 && (b[1] & 0x80) === 0) {
    b = b.subarray(1);
  }
  if (b[0] & 0x80) {
    b = Buffer.concat([Buffer.from([0x00]), b]);
  }
  return tlv(0x02, b);
}

function oid(dotStr) {
  const parts = dotStr.split('.').map(Number);
  const out = [40 * parts[0] + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i];
    if (v === 0) {
      out.push(0);
      continue;
    }
    const stack = [];
    while (v > 0) {
      stack.unshift(v & 0x7f);
      v = Math.floor(v / 128);
    }
    for (let j = 0; j < stack.length - 1; j++) stack[j] |= 0x80;
    out.push(...stack);
  }
  return tlv(0x06, Buffer.from(out));
}

function utcOrGeneralizedTime(date) {
  const y = date.getUTCFullYear();
  const p = n => String(n).padStart(2, '0');
  const rest = `${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
  if (y >= 1950 && y <= 2049) {
    return tlv(0x17, Buffer.from(`${String(y).slice(-2)}${rest}`, 'ascii'));
  }
  return tlv(0x18, Buffer.from(`${y}${rest}`, 'ascii'));
}

function buildName(attrs) {
  // attrs: [[oidStr, valueStr], ...]
  return seq(
    ...attrs.map(([oidStr, val]) =>
      set(seq(oid(oidStr), utf8String(val)))
    )
  );
}

function extension(oidStr, critical, valueDer) {
  return critical
    ? seq(oid(oidStr), boolTrue(), octetString(valueDer))
    : seq(oid(oidStr), octetString(valueDer));
}

function keyUsageBitString(bits) {
  // bits: array of bit positions from MSB (0 = digitalSignature, 2 = keyEncipherment, 5 = keyCertSign, 6 = cRLSign)
  const maxBit = Math.max(...bits);
  const byteLen = Math.floor(maxBit / 8) + 1;
  const bytes = Buffer.alloc(byteLen, 0);
  for (const b of bits) {
    bytes[Math.floor(b / 8)] |= 1 << (7 - (b % 8));
  }
  const lastBitInLastByte = maxBit % 8;
  const unusedBits = 7 - lastBitInLastByte;
  return tlv(0x03, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

function ipv4ToBuffer(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return Buffer.from(parts);
}

function buildSanExtension({ dnsNames = [], ips = [] }) {
  const entries = [];
  for (const d of dnsNames) {
    if (d) entries.push(tlv(0x82, Buffer.from(d, 'ascii'))); // dNSName [2]
  }
  for (const ip of ips) {
    const b = ipv4ToBuffer(ip);
    if (b) entries.push(tlv(0x87, b)); // iPAddress [7]
  }
  return seq(...entries);
}

function derToPem(der, label) {
  const b64 = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

function spkiSubjectKeyId(spkiDer) {
  // Extract subjectPublicKey BIT STRING content from SubjectPublicKeyInfo
  // and hash with SHA-1 per RFC 5280 4.2.1.2
  return crypto.createHash('sha1').update(spkiDer).digest();
}

function createSignedCert({ subjectAttrs, issuerAttrs, publicKey, signingPrivateKey, issuerSpkiDer, days, extensions }) {
  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] &= 0x7f;
  if (serialBytes[0] === 0) serialBytes[0] = 0x01;

  const now = Date.now();
  const notBefore = new Date(now - 24 * 60 * 60 * 1000); // -1 day for clock skew
  const notAfter = new Date(now + days * 24 * 60 * 60 * 1000);

  // sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sigAlg = seq(oid('1.2.840.113549.1.1.11'), nullVal());

  const ski = spkiSubjectKeyId(spkiDer);
  const aki = spkiSubjectKeyId(issuerSpkiDer || spkiDer);

  const fullExtensions = [
    ...extensions,
    // Subject Key Identifier (2.5.29.14)
    extension('2.5.29.14', false, octetString(ski)),
    // Authority Key Identifier (2.5.29.35): SEQUENCE { [0] IMPLICIT KeyIdentifier }
    extension('2.5.29.35', false, seq(tlv(0x80, aki)))
  ];

  const tbs = seq(
    ctxExplicit(0, integer(2)), // v3
    integer(serialBytes),
    sigAlg,
    buildName(issuerAttrs),
    seq(utcOrGeneralizedTime(notBefore), utcOrGeneralizedTime(notAfter)),
    buildName(subjectAttrs),
    spkiDer,
    ctxExplicit(3, seq(...fullExtensions))
  );

  const signature = crypto.sign('sha256', tbs, signingPrivateKey);
  const certDer = seq(tbs, sigAlg, bitString(signature));
  return derToPem(certDer, 'CERTIFICATE');
}

export function getLanIpv4Addresses() {
  const addrs = [];
  Object.values(os.networkInterfaces()).forEach(list =>
    (list || []).forEach(a => {
      if (a.family === 'IPv4' && !a.internal && !addrs.includes(a.address)) {
        addrs.push(a.address);
      }
    })
  );
  return addrs;
}

/**
 * Ensures a persistent local Root CA and an up-to-date SAN leaf TLS certificate
 * covering localhost, 127.0.0.1, machine hostname, and all current LAN IPv4 addresses.
 */
export function ensureLocalHttpsCerts(dataDir) {
  const certDir = path.join(dataDir, 'certs');
  fs.mkdirSync(certDir, { recursive: true });

  const caKeyPath = path.join(certDir, 'stocktake-ca.key.pem');
  const caCertPath = path.join(certDir, 'stocktake-ca.crt');
  const serverKeyPath = path.join(certDir, 'server.key.pem');
  const serverCertPath = path.join(certDir, 'server.crt');
  const metaPath = path.join(certDir, 'san-meta.json');

  const caSubject = [
    ['2.5.4.10', 'Serial Stock Take Local Server'],
    ['2.5.4.3', 'Serial Stock Take Local Root CA']
  ];

  let caPrivateKey;
  let caCertPem;

  if (fs.existsSync(caKeyPath) && fs.existsSync(caCertPath)) {
    caPrivateKey = crypto.createPrivateKey(fs.readFileSync(caKeyPath, 'utf8'));
    caCertPem = fs.readFileSync(caCertPath, 'utf8');
  } else {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    caPrivateKey = privateKey;
    caCertPem = createSignedCert({
      subjectAttrs: caSubject,
      issuerAttrs: caSubject,
      publicKey,
      signingPrivateKey: privateKey,
      days: 3650, // 10-year Root CA
      extensions: [
        // BasicConstraints: CA=TRUE (critical)
        extension('2.5.29.19', true, seq(boolTrue())),
        // KeyUsage: keyCertSign (5), cRLSign (6) (critical)
        extension('2.5.29.15', true, keyUsageBitString([5, 6]))
      ]
    });
    fs.writeFileSync(caKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    fs.writeFileSync(caCertPath, caCertPem);
  }

  const lanIps = getLanIpv4Addresses();
  const hostname = (os.hostname() || '').trim();
  const dnsNames = ['localhost', ...(hostname && /^[a-zA-Z0-9.-]+$/.test(hostname) ? [hostname.toLowerCase(), `${hostname.toLowerCase()}.local`] : [])];
  const ips = ['127.0.0.1', ...lanIps];
  const sanSignature = JSON.stringify({ dnsNames: [...new Set(dnsNames)].sort(), ips: [...new Set(ips)].sort() });

  let needLeaf = !(fs.existsSync(serverKeyPath) && fs.existsSync(serverCertPath) && fs.existsSync(metaPath));
  if (!needLeaf) {
    try {
      const prev = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      const x509 = new crypto.X509Certificate(fs.readFileSync(serverCertPath, 'utf8'));
      const expiresMs = Date.parse(x509.validTo);
      // Regenerate if LAN IP changed or leaf expires within 30 days
      if (prev.sanSignature !== sanSignature || !Number.isFinite(expiresMs) || expiresMs - Date.now() < 30 * 24 * 60 * 60 * 1000) {
        needLeaf = true;
      }
    } catch {
      needLeaf = true;
    }
  }

  if (needLeaf) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const caX509 = new crypto.X509Certificate(caCertPem);
    const caSpkiDer = caX509.publicKey.export({ type: 'spki', format: 'der' });

    const leafSubject = [
      ['2.5.4.10', 'Serial Stock Take'],
      ['2.5.4.3', lanIps[0] || 'localhost']
    ];

    // Apple iOS/macOS requires TLS server certificates to have validity <= 398 days (we use 365 days)
    const serverCertPem = createSignedCert({
      subjectAttrs: leafSubject,
      issuerAttrs: caSubject,
      publicKey,
      signingPrivateKey: caPrivateKey,
      issuerSpkiDer: caSpkiDer,
      days: 365,
      extensions: [
        // BasicConstraints: CA=FALSE (critical)
        extension('2.5.29.19', true, seq()),
        // KeyUsage: digitalSignature (0), keyEncipherment (2) (critical)
        extension('2.5.29.15', true, keyUsageBitString([0, 2])),
        // ExtendedKeyUsage: serverAuth (1.3.6.1.5.5.7.3.1)
        extension('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),
        // SubjectAltName (2.5.29.17)
        extension('2.5.29.17', false, buildSanExtension({
          dnsNames: [...new Set(dnsNames)],
          ips: [...new Set(ips)]
        }))
      ]
    });

    fs.writeFileSync(serverKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    fs.writeFileSync(serverCertPath, serverCertPem);
    fs.writeFileSync(metaPath, JSON.stringify({ sanSignature, createdAt: Date.now() }, null, 2));
  }

  return {
    caCertPath,
    caCertPem,
    keyPem: fs.readFileSync(serverKeyPath, 'utf8'),
    certPem: fs.readFileSync(serverCertPath, 'utf8'),
    lanIps
  };
}
