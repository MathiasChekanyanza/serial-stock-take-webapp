# Serial Stock Take (Node.js + React PWA + SQLite)

Offline-first inventory counting Progressive Web App (PWA) for **Desktop**, **Android Mobile Scanners / Phones / Tablets**, and **iPhone / iPad**, backed by a **Node.js + SQLite** local server with built-in **HTTP + HTTPS**.

## Requirements

- **Node.js 22.5+** (uses Node's built-in native SQLite engine `node:sqlite` in WAL mode and built-in `node:crypto` X.509 TLS certificate generation — no external database or OpenSSL tools needed).

## Quick Start (Local Server)

### Windows Server / PC
Double-click **`Start Stock Take Server.bat`** (or run in PowerShell/Command Prompt):

```powershell
npm install
npm run build
npm start
```

### Linux / macOS Server
Run `./start-server.sh` (or run in Terminal):

```bash
npm install
npm run build
npm start
```

By default the server listens on:
- **HTTP port `8080`** (`http://<server-ip>:8080`) — instant zero-setup browser access + Root CA download (`/ca.crt`)
- **HTTPS port `8443`** (`https://<server-ip>:8443`) — full standalone **Install App** + **100% offline Service Worker** mode across Android, iPhone, and Desktop

*(Custom ports: `npm start -- 8081 8444`, or set `PORT` / `HTTPS_PORT` environment variables.)*

---

## Installing the Offline PWA on Phones, Mobile Scanners & PCs

To allow devices to **install the app to the Home Screen** and **open/reload even when Wi-Fi is completely off**, browsers require either `https://` (with the server's Root Certificate trusted once) or Chrome's local origin flag:

### Option A — Trusted Local HTTPS (Works on Android, Mobile Scanners, iPhone & Desktop)
1. Connect the device to the same Wi-Fi / LAN as the server.
2. **Trust the server's Root Certificate (once per device):**
   - **Android / Mobile Scanner**: Open `http://<server-ip>:8080/ca.crt` in Chrome → save the file → go to **Settings → Security → Encryption & credentials → Install a certificate → CA certificate** → select `serial-stocktake-ca.crt`.
   - **iPhone / iPad**: Open `http://<server-ip>:8080/ca.crt` in Safari → tap **Allow** → open **Settings → Profile Downloaded → Install** → then go to **Settings → General → About → Certificate Trust Settings** and toggle **Serial Stock Take Local Root CA** on.
   - **Windows PC**: Open `http://<server-ip>:8080/ca.crt` → **Install Certificate → Local Machine → Place all certificates in the following store → Trusted Root Certification Authorities**.
3. Open **`https://<server-ip>:8443`**:
   - **Android / Mobile Scanner (Chrome)**: Tap Menu (`⋮`) → **Install app**.
   - **iPhone / iPad (Safari)**: Tap **Share** → **Add to Home Screen**.
   - **Desktop (Chrome / Edge)**: Click the **Install** icon in the address bar.

### Option B — Instant Shortcut for Android Mobile Scanners (No Certificate Needed)
1. Open Chrome on the Android scanner and go to:
   `chrome://flags/#unsafely-treat-insecure-origin-as-secure`
2. Enter `http://<server-ip>:8080`, set the dropdown to **Enabled**, and tap **Relaunch**.
3. Open `http://<server-ip>:8080` → Menu (`⋮`) → **Install app**.

---

## Using Handheld Mobile Barcode Scanners

Works out of the box with **Zebra (DataWedge), Honeywell, Urovo, Sunmi, Chainway, Newland**, and Bluetooth barcode scanners:
- Supports **Keyboard Wedge (`Enter` suffix)**, **Keyboard Wedge (`Tab` suffix)**, and **Clipboard / Paste Wedge (`\n` / `\r` suffix)** automatically.
- Workflow:
  1. Creating or opening a sheet automatically focuses the **Count stock** scan box.
  2. Pull the scanner trigger → the barcode is matched to the serial list and focus jumps automatically to **Qty**.
  3. Enter the quantity and press **Enter** (or tap **Add**) → the count line is saved and focus returns automatically to the scan box for the next scan.

---

## Database & Backups

- **Primary SQLite Database**: `data/stocktake.db` (WAL mode enabled).
- **TLS Certificates**: `data/certs/` (persistent 10-year Root CA + auto-renewed SAN server certificate covering all LAN IPs).
- **Automatic Rolling Backups**: `data/backups/stocktake-YYYY-MM-DD_HHMM.db` (hourly when changes occur; retains the latest 72 snapshots).
- **Live Server Downloads**:
  - `http://<server-ip>:8080/api/export` — Full JSON data export.
  - `http://<server-ip>:8080/api/export.db` — Consistent compacted SQLite `.db` file snapshot.

## Running as a 24/7 Background Service

```bash
npm run build
npx pm2 start server/index.js --name serial-stocktake
npx pm2 save
```
