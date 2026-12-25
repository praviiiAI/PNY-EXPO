const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const XLSX = require('xlsx');
const QRCode = require('qrcode');
const { DatabaseSync } = require('node:sqlite');

const app = express();

// Lightweight .env loader (no extra dependency needed)
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const PORT = process.env.PORT || 3000;

// Official Google Sheet URL (reporting destination)
const GOOGLE_SHEET_URL =
  process.env.GOOGLE_SHEET_URL ||
  'https://docs.google.com/spreadsheets/d/1x9m_mM_Kk7scY3c68DdplsKlXSpAbdK8oGUFQLdAAw4/edit?gid=0#gid=0';

// Optional Google Apps Script Web App URL for automatic row append
const GOOGLE_APPS_SCRIPT_URL = process.env.GOOGLE_APPS_SCRIPT_URL || '';

// Admin authentication password (override in production via env var!)
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'pentacle2027';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(24).toString('hex');

const DATA_DIR = process.env.VERCEL ? '/tmp/pentacle-data' : path.join(__dirname, 'data');
const DB_PATH = path.join(DATA_DIR, 'pentacle_2027.db');
const EXCEL_PATH = path.join(DATA_DIR, 'Pentacle_Newyork_Expo_2027.xlsx');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

// Initialize SQLite database (primary source of truth)
const db = new DatabaseSync(DB_PATH);
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token_number TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    country_code TEXT NOT NULL DEFAULT '+91',
    mobile TEXT NOT NULL,
    full_mobile TEXT NOT NULL,
    address TEXT NOT NULL,
    email TEXT NOT NULL,
    consent INTEGER NOT NULL DEFAULT 1,
    reg_date TEXT NOT NULL,
    reg_time TEXT NOT NULL,
    iso_date TEXT NOT NULL,
    sheet_synced INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_mobile_email ON registrations(full_mobile, email);
  CREATE INDEX IF NOT EXISTS idx_token ON registrations(token_number);
`);

// Active admin sessions (in-memory token store)
const adminSessions = new Set();

function makeSessionToken() {
  const token = crypto.createHmac('sha256', SESSION_SECRET)
    .update(`${Date.now()}-${Math.random()}`)
    .digest('hex');
  adminSessions.add(token);
  return token;
}

function getBearerToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return req.query.token ? String(req.query.token) : '';
}

function requireAdmin(req, res, next) {
  const token = getBearerToken(req);
  if (!token || !adminSessions.has(token)) {
    return res.status(401).json({ success: false, error: 'Unauthorized. Please log in.' });
  }
  next();
}

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return 'localhost';
}

function getFormattedDateTime() {
  const now = new Date();
  const regDate = now.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const regTime = now.toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  // YYYY-MM-DD in IST for accurate "Today's Registrations"
  const isoDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
  return { regDate, regTime, isoDate, createdAt: `${regDate} ${regTime}` };
}

// Keep local Excel report synchronized
function syncExcel() {
  const rows = db.prepare(`
    SELECT
      id AS "Serial Number",
      token_number AS "Token Number",
      full_name AS "Customer Full Name",
      full_mobile AS "Mobile Number",
      address AS "Complete Address",
      email AS "Email Address",
      reg_date AS "Registration Date",
      reg_time AS "Registration Time"
    FROM registrations
    ORDER BY id ASC
  `).all();

  const worksheet = XLSX.utils.json_to_sheet(
    rows.length > 0
      ? rows
      : [{
          'Serial Number': '',
          'Token Number': '',
          'Customer Full Name': '',
          'Mobile Number': '',
          'Complete Address': '',
          'Email Address': '',
          'Registration Date': '',
          'Registration Time': '',
        }]
  );

  worksheet['!cols'] = [
    { wch: 14 }, { wch: 18 }, { wch: 24 }, { wch: 18 },
    { wch: 36 }, { wch: 28 }, { wch: 18 }, { wch: 16 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Expo 2027');
  XLSX.writeFile(workbook, EXCEL_PATH);
}

syncExcel();

// Google Sheets synchronization (non-blocking with DB retry flag)
async function pushToGoogleSheets(record) {
  if (!GOOGLE_APPS_SCRIPT_URL) return false;
  try {
    const response = await fetch(GOOGLE_APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serialNumber: record.id,
        tokenNumber: record.token_number,
        fullName: record.full_name,
        mobile: record.full_mobile,
        address: record.address,
        email: record.email,
        registrationDate: record.reg_date,
        registrationTime: record.reg_time,
      }),
    });
    if (!response.ok) return false;
    db.prepare('UPDATE registrations SET sheet_synced = 1 WHERE id = ?').run(record.id);
    return true;
  } catch (err) {
    console.warn('Google Sheets sync deferred (will retry):', err.message);
    return false;
  }
}

async function retryUnsyncedSheets() {
  if (!GOOGLE_APPS_SCRIPT_URL) return { attempted: 0, synced: 0 };
  const pending = db.prepare('SELECT * FROM registrations WHERE sheet_synced = 0 ORDER BY id ASC').all();
  let synced = 0;
  for (const row of pending) {
    if (await pushToGoogleSheets(row)) synced++;
  }
  return { attempted: pending.length, synced };
}

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ==================== PUBLIC VISITOR API ====================

// POST /api/register
app.post('/api/register', async (req, res) => {
  try {
    const fullName = String(req.body.fullName || '').trim();
    const countryCode = String(req.body.countryCode || '+91').trim();
    const rawMobile = String(req.body.mobile || '').replace(/\D/g, '');
    const address = String(req.body.address || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const consent = Boolean(req.body.consent);

    // Server-side validation
    const errors = {};
    if (fullName.length < 2) errors.fullName = 'Please enter your full name.';
    if (rawMobile.length < 7 || rawMobile.length > 15) {
      errors.mobile = 'Please enter a valid mobile number.';
    }
    if (address.length < 5) errors.address = 'Please enter your complete address.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email = 'Please enter a valid email address.';
    }
    if (!consent) {
      errors.consent = 'Please accept the privacy notice to continue.';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(400).json({ success: false, errors });
    }

    const fullMobile = `${countryCode} ${rawMobile}`;

    // Safe duplicate check (same mobile or email returns existing token instead of duplicating)
    const existing = db.prepare(`
      SELECT * FROM registrations
      WHERE full_mobile = ? AND email = ?
      LIMIT 1
    `).get(fullMobile, email);

    if (existing) {
      return res.status(200).json({
        success: true,
        duplicate: true,
        ticket: formatPublicTicket(existing),
      });
    }

    // Transactional unique token generation: PN-2027-0001
    const { regDate, regTime, isoDate, createdAt } = getFormattedDateTime();
    let savedRow;

    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM registrations').get();
      const nextNum = row.maxId + 1;
      const tokenNumber = `PN-2027-${String(nextNum).padStart(4, '0')}`;

      const info = db.prepare(`
        INSERT INTO registrations
          (token_number, full_name, country_code, mobile, full_mobile, address, email, consent, reg_date, reg_time, iso_date, sheet_synced, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        tokenNumber,
        fullName,
        countryCode,
        rawMobile,
        fullMobile,
        address,
        email,
        1,
        regDate,
        regTime,
        isoDate,
        createdAt
      );

      db.exec('COMMIT');
      savedRow = db.prepare('SELECT * FROM registrations WHERE id = ?').get(info.lastInsertRowid);
    } catch (txErr) {
      db.exec('ROLLBACK');
      throw txErr;
    }

    // Update local Excel report
    syncExcel();

    // Push to Google Sheets in background (never blocks confirmation)
    pushToGoogleSheets(savedRow);

    res.status(201).json({
      success: true,
      ticket: formatPublicTicket(savedRow),
    });
  } catch (err) {
    console.error('Registration error:', err);
    res.status(500).json({
      success: false,
      error: 'Unable to complete registration right now. Please try again.',
    });
  }
});

// GET /api/ticket/:token — for refresh persistence (returns only non-sensitive ticket data)
app.get('/api/ticket/:token', (req, res) => {
  const token = String(req.params.token || '').trim().toUpperCase();
  const row = db.prepare('SELECT * FROM registrations WHERE token_number = ?').get(token);
  if (!row) {
    return res.status(404).json({ success: false, error: 'Ticket not found.' });
  }
  res.json({ success: true, ticket: formatPublicTicket(row) });
});

function formatPublicTicket(row) {
  return {
    tokenNumber: row.token_number,
    fullName: row.full_name,
    registrationDate: row.reg_date,
    registrationTime: row.reg_time,
    eventName: 'Jubilant Tamilnadu – Global Expo & Knowledge Summit 2027',
    venue: 'CODISSIA Trade Fair Complex, Coimbatore',
  };
}

// ==================== QR CODE API ====================

app.get('/api/qr', async (req, res) => {
  try {
    const ip = getLocalIp();
    const baseUrl = process.env.PUBLIC_URL || `http://${ip}:${PORT}`;
    const targetUrl = req.query.url ? String(req.query.url) : `${baseUrl}/`;
    const qrDataUrl = await QRCode.toDataURL(targetUrl, {
      width: 600,
      margin: 2,
      color: { dark: '#101B45', light: '#FFFFFF' },
    });
    res.json({ success: true, url: targetUrl, qrDataUrl });
  } catch (err) {
    res.status(500).json({ success: false, error: 'Failed to generate QR code.' });
  }
});

// ==================== SECURE ADMIN API ====================

app.post('/api/admin/login', (req, res) => {
  const password = String(req.body.password || '');
  if (password !== ADMIN_PASSWORD) {
    return res.status(401).json({ success: false, error: 'Incorrect administrator passcode.' });
  }
  const token = makeSessionToken();
  res.json({ success: true, token });
});

app.post('/api/admin/logout', (req, res) => {
  const token = getBearerToken(req);
  if (token) adminSessions.delete(token);
  res.json({ success: true });
});

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const search = String(req.query.search || '').trim().toLowerCase();
  const { isoDate } = getFormattedDateTime();

  const total = db.prepare('SELECT COUNT(*) AS count FROM registrations').get().count;
  const today = db.prepare('SELECT COUNT(*) AS count FROM registrations WHERE iso_date = ?').get(isoDate).count;
  const unsynced = db.prepare('SELECT COUNT(*) AS count FROM registrations WHERE sheet_synced = 0').get().count;

  let records;
  if (search) {
    const like = `%${search}%`;
    records = db.prepare(`
      SELECT * FROM registrations
      WHERE LOWER(full_name) LIKE ? OR LOWER(full_mobile) LIKE ? OR LOWER(token_number) LIKE ?
      ORDER BY id DESC
      LIMIT 200
    `).all(like, like, like);
  } else {
    records = db.prepare('SELECT * FROM registrations ORDER BY id DESC LIMIT 200').all();
  }

  res.json({
    success: true,
    stats: {
      total,
      today,
      tokens: total,
      unsynced,
    },
    sheetUrl: GOOGLE_SHEET_URL,
    sheetsConfigured: Boolean(GOOGLE_APPS_SCRIPT_URL),
    records,
  });
});

app.post('/api/admin/sync-sheets', requireAdmin, async (req, res) => {
  if (!GOOGLE_APPS_SCRIPT_URL) {
    return res.status(400).json({
      success: false,
      error: 'GOOGLE_APPS_SCRIPT_URL is not configured yet. Follow the setup guide in google-apps-script/Code.gs.',
    });
  }
  const result = await retryUnsyncedSheets();
  res.json({ success: true, ...result });
});

app.get('/api/admin/export-excel', requireAdmin, (req, res) => {
  syncExcel();
  res.download(EXCEL_PATH, 'Pentacle_Newyork_Expo_2027.xlsx');
});

// ==================== ROUTE PAGES ====================

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Export for Vercel serverless, listen normally when run locally
if (process.env.VERCEL) {
  module.exports = app;
} else {
  app.listen(PORT, '0.0.0.0', () => {
    const ip = getLocalIp();
    console.log('\n✨ PENTACLE NEWYORK — JUBILANT TAMILNADU 2027 PLATFORM');
    console.log(`   Local Mobile Preview: http://localhost:${PORT}`);
    console.log(`   Smartphone Wi-Fi URL: http://${ip}:${PORT}`);
    console.log(`   Admin Dashboard:      http://localhost:${PORT}/admin`);
    console.log(`   Database:             ${DB_PATH}`);
    console.log(`   Excel Report:         ${EXCEL_PATH}\n`);
  });
}

