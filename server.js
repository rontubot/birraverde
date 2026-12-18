import express from 'express';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import fs from 'fs';
import XLSX from 'xlsx';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import multer from 'multer';
import pg from 'pg';
import { Resend } from 'resend';

// --- CONFIGURACIÓN DE ZONA HORARIA (BUENOS AIRES / ARGENTINA UTC-3) ---
const STUDIO_TIMEZONE = 'America/Argentina/Buenos_Aires';

const getArgentinaDateString = (date = new Date()) => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: STUDIO_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(date);
  } catch {
    const d = new Date(date.getTime() - 3 * 60 * 60 * 1000);
    return d.toISOString().slice(0, 10);
  }
};

const formatDisplayDate = (dateStr) => {
  if (!dateStr) return '-';
  const parts = String(dateStr).slice(0, 10).split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const formatLongDateEs = (dateStr) => {
  if (!dateStr) return '-';
  const [year, month, day] = String(dateStr).slice(0, 10).split('-');
  const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
  return `${parseInt(day, 10)} de ${months[parseInt(month, 10) - 1]} ${year}`;
};

// --- CONFIGURACIÓN DE RESEND ---
const resendClient = process.env.SENDGRID_API_KEY
  ? new Resend(process.env.SENDGRID_API_KEY)
  : null;

const FROM_EMAIL = 'Birraverde Studio <admin@birraverde.com>';
const ADMIN_EMAIL = 'birraverdefilms@gmail.com';

const sendEmail = async ({ to, subject, html }) => {
  if (!resendClient) {
    console.warn('[EMAIL] SENDGRID_API_KEY no configurada. El correo NO fue enviado.');
    console.log(`[EMAIL] (simulado) To: ${to} | Subject: ${subject}`);
    return { simulated: true };
  }

  const normalizeRecipients = (input) => {
    if (Array.isArray(input)) {
      return input.flatMap(e => e.split(',').map(s => s.trim())).filter(Boolean);
    }
    return String(input || '').split(',').map(s => s.trim()).filter(Boolean);
  };

  const recipients = normalizeRecipients(to);
  if (recipients.length === 0) return { skipped: true };

  try {
    const { data, error } = await resendClient.emails.send({
      from: FROM_EMAIL,
      to: recipients,
      subject,
      html
    });
    if (error) {
      console.error(`[EMAIL] Error Resend al enviar a ${recipients.join(', ')}:`, error);
      return { error };
    }
    console.log(`[EMAIL] Correo enviado vía Resend a ${recipients.join(', ')}. ID: ${data?.id}`);
    return { data };
  } catch (err) {
    console.error(`[EMAIL] Excepción al enviar correo vía Resend a ${recipients.join(', ')}:`, err);
    return { error: err };
  }
};

// --- GOOGLE CALENDAR HELPERS ---
const createCalendarEvent = async (payloadData) => {
  const FALLBACK_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzOiS6qNNUCsUOlFdPWkOhndnIyWMb7izoVvUJScw-U-1QX0irbPnUxhSultjyfZvWu/exec';
  const scriptURL = process.env.GOOGLE_SCRIPT_URL || FALLBACK_SCRIPT_URL;

  console.log(`[CALENDAR] Intentando crear evento: "${payloadData.title || payloadData.name}" el ${payloadData.date} a las ${payloadData.time}`);

  try {
    const payload = {
      token: 'BIRRAVERDE_2024_SECURE',
      ...payloadData
    };

    const res = await fetch(scriptURL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    console.log(`[CALENDAR] Respuesta del script (status ${res.status}): ${text}`);
  } catch (err) {
    console.error('[CALENDAR] ❌ Excepción al llamar al Apps Script:', err.message);
  }
};

const deleteCalendarEvent = async (payloadData) => {
  const FALLBACK_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzOiS6qNNUCsUOlFdPWkOhndnIyWMb7izoVvUJScw-U-1QX0irbPnUxhSultjyfZvWu/exec';
  const scriptURL = process.env.GOOGLE_SCRIPT_URL || FALLBACK_SCRIPT_URL;

  console.log(`[CALENDAR] Intentando borrar evento: "${payloadData.title}" el ${payloadData.date} a las ${payloadData.time}`);

  try {
    const payload = {
      token: 'BIRRAVERDE_2024_SECURE',
      action: 'delete',
      ...payloadData
    };

    const res = await fetch(scriptURL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    console.log(`[CALENDAR] Respuesta del script de borrado (status ${res.status}): ${text}`);
  } catch (err) {
    console.error('[CALENDAR] ❌ Excepción al llamar al Apps Script para borrar:', err.message);
  }
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

const JWT_SECRET = process.env.JWT_SECRET || 'birraverde_super_secret_jwt_2026';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '30d';

// Uploads directory
const UPLOADS_DIR = join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});
const upload = multer({ storage });

// --- JSON FALLBACK STORAGE ---
const readJsonFile = (filePath) => {
  if (!fs.existsSync(filePath)) return [];
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    console.error(`Error reading ${filePath}:`, e);
    return [];
  }
};

const writeJsonFile = (filePath, data) => {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
  } catch (e) {
    console.error(`Error saving ${filePath}:`, e);
  }
};

const DATA_FILE = join(__dirname, 'bookings.json');
let bookings = readJsonFile(DATA_FILE);
const saveBookings = () => writeJsonFile(DATA_FILE, bookings);

const USERS_FILE = join(__dirname, 'users.json');
let users = readJsonFile(USERS_FILE);
const saveUsers = () => writeJsonFile(USERS_FILE, users);

const BANDS_FILE = join(__dirname, 'bands.json');
let bands = readJsonFile(BANDS_FILE);
const saveBands = () => writeJsonFile(BANDS_FILE, bands);

const ACCOUNTING_FILE = join(__dirname, 'accounting.json');
let accounting = readJsonFile(ACCOUNTING_FILE);
const saveAccounting = () => writeJsonFile(ACCOUNTING_FILE, accounting);

const ROOM_REQUESTS_FILE = join(__dirname, 'room_requests.json');
let roomRequests = readJsonFile(ROOM_REQUESTS_FILE);
const saveRoomRequests = () => writeJsonFile(ROOM_REQUESTS_FILE, roomRequests);

const NOTIFICATIONS_FILE = join(__dirname, 'notifications.json');
let notifications = readJsonFile(NOTIFICATIONS_FILE);
const saveNotifications = () => writeJsonFile(NOTIFICATIONS_FILE, notifications);

const INVOICES_FILE = join(__dirname, 'invoices.json');
let invoices = readJsonFile(INVOICES_FILE);
const saveInvoices = () => writeJsonFile(INVOICES_FILE, invoices);

// --- CONFIGURACIÓN DE POSTGRESQL ---
const isPostgres = !!process.env.DATABASE_URL;
let pgPool = null;

if (isPostgres) {
  pgPool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
  });
}

const initDatabase = async () => {
  if (!isPostgres) {
    const adminEmail = 'birraverdefilms@gmail.com';
    const adminExists = users.some(u => u.email === adminEmail);
    if (!adminExists) {
      const salt = bcrypt.genSaltSync(10);
      const passwordHash = bcrypt.hashSync('AdminBirra2026!', salt);
      users.push({
        id: 'admin-superuser',
        name: 'Super Usuario Admin',
        email: adminEmail,
        password: passwordHash,
        role: 'admin',
        canBookRoom: true,
        createdAt: new Date()
      });
      saveUsers();
      console.log('🔴 Default Admin created (JSON): birraverdefilms@gmail.com / AdminBirra2026!');
    }
    return;
  }

  try {
    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(100) PRIMARY KEY,
        name VARCHAR(100),
        email VARCHAR(100) UNIQUE,
        password VARCHAR(255),
        role VARCHAR(50),
        "canBookRoom" BOOLEAN DEFAULT FALSE,
        "resetPasswordToken" VARCHAR(255),
        "resetPasswordExpires" BIGINT,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS bookings (
        id VARCHAR(100) PRIMARY KEY,
        "userId" VARCHAR(100),
        name VARCHAR(100),
        email VARCHAR(255),
        phone VARCHAR(100),
        people INTEGER,
        duration INTEGER,
        date VARCHAR(50),
        time VARCHAR(20),
        notes TEXT,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS bands (
        id VARCHAR(100) PRIMARY KEY,
        name VARCHAR(255) UNIQUE,
        "driveLink" TEXT,
        members JSONB,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS accounting (
        id VARCHAR(100) PRIMARY KEY,
        item VARCHAR(255) NOT NULL,
        description TEXT,
        type VARCHAR(50) DEFAULT 'Libro',
        income NUMERIC DEFAULT 0,
        expense NUMERIC DEFAULT 0,
        date VARCHAR(10) NOT NULL,
        "invoiceId" VARCHAR(100),
        deleted BOOLEAN DEFAULT FALSE,
        deleted_at TIMESTAMP NULL,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS room_requests (
        id VARCHAR(100) PRIMARY KEY,
        "userId" VARCHAR(100) NOT NULL,
        "userName" VARCHAR(150),
        "userEmail" VARCHAR(150),
        message TEXT,
        status VARCHAR(30) DEFAULT 'pending',
        "reviewedBy" VARCHAR(100),
        "reviewedAt" TIMESTAMP NULL,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id VARCHAR(100) PRIMARY KEY,
        "userId" VARCHAR(100) NOT NULL,
        type VARCHAR(50) DEFAULT 'info',
        title VARCHAR(255) NOT NULL,
        message TEXT,
        link VARCHAR(255),
        read BOOLEAN DEFAULT FALSE,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS invoices (
        id VARCHAR(100) PRIMARY KEY,
        "invoiceNumber" VARCHAR(50) NOT NULL,
        "invoiceType" VARCHAR(50) DEFAULT 'Factura C',
        direction VARCHAR(20) DEFAULT 'income',
        date VARCHAR(10) NOT NULL,
        "clientName" VARCHAR(255) NOT NULL,
        "clientEmail" VARCHAR(255),
        "clientPhone" VARCHAR(100),
        "clientTaxId" VARCHAR(100),
        "paymentMethod" VARCHAR(100) DEFAULT 'Transferencia Bancaria',
        "paymentStatus" VARCHAR(50) DEFAULT 'Pagado',
        currency VARCHAR(10) DEFAULT 'ARS',
        items JSONB NOT NULL,
        subtotal NUMERIC DEFAULT 0,
        discount NUMERIC DEFAULT 0,
        "taxRate" NUMERIC DEFAULT 0,
        "taxAmount" NUMERIC DEFAULT 0,
        total NUMERIC DEFAULT 0,
        notes TEXT,
        "accountingId" VARCHAR(100),
        "createdBy" VARCHAR(100),
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Migraciones automáticas
    try {
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS "resetPasswordToken" VARCHAR(255)');
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS "resetPasswordExpires" BIGINT');
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(50)');
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS "canBookRoom" BOOLEAN DEFAULT FALSE');

      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS "userId" VARCHAR(100)');
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS phone VARCHAR(100)');
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS people INTEGER');
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS duration INTEGER');

      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS type VARCHAR(50) DEFAULT \'Libro\'');
      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS "invoiceId" VARCHAR(100)');
      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS deleted BOOLEAN DEFAULT FALSE');
      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP NULL');
      await pgPool.query('ALTER TABLE invoices ADD COLUMN IF NOT EXISTS direction VARCHAR(20) DEFAULT \'income\'');
      console.log('✅ PostgreSQL schema migrations verified/applied.');
    } catch (migErr) {
      console.error('⚠️ Warning: Error running schema migrations:', migErr.message);
    }

    const adminEmail = 'birraverdefilms@gmail.com';
    const res = await pgPool.query('SELECT * FROM users WHERE email = $1', [adminEmail]);
    if (res.rowCount === 0) {
      const salt = bcrypt.genSaltSync(10);
      const passwordHash = bcrypt.hashSync('AdminBirra2026!', salt);
      await pgPool.query(`
        INSERT INTO users (id, name, email, password, role, "canBookRoom", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, ['admin-superuser', 'Super Usuario Admin', adminEmail, passwordHash, 'admin', true, new Date()]);
      console.log('🔴 Default Admin created in PostgreSQL: birraverdefilms@gmail.com / AdminBirra2026!');
    }
  } catch (err) {
    console.error('❌ Error initializing PostgreSQL database:', err);
  }
};
initDatabase();

// --- PERMISSION HELPERS ---
const hasRoomBookingAccess = (user) => {
  if (!user) return false;
  if (user.role === 'admin' || user.role === 'worker' || user.role === 'contabilidad') return true;
  return Boolean(user.canBookRoom);
};

// --- STORAGE LAYER HELPERS ---

// Users
const dbGetUsers = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM users ORDER BY "createdAt" DESC');
    return res.rows;
  }
  return users;
};

const dbGetUserByEmail = async (email) => {
  const emailLower = email.trim().toLowerCase();
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM users WHERE LOWER(email) = $1', [emailLower]);
    return res.rows[0] || null;
  }
  return users.find(u => u.email.toLowerCase() === emailLower) || null;
};

const dbGetUserById = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM users WHERE id = $1', [id]);
    return res.rows[0] || null;
  }
  return users.find(u => u.id === id) || null;
};

const dbGetUserByToken = async (token) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM users WHERE "resetPasswordToken" = $1 AND "resetPasswordExpires" > $2', [token, Date.now()]);
    return res.rows[0] || null;
  }
  return users.find(u => u.resetPasswordToken === token && u.resetPasswordExpires && u.resetPasswordExpires > Date.now()) || null;
};

const dbCreateUser = async (user) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO users (id, name, email, password, role, "canBookRoom", "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [user.id, user.name, user.email, user.password, user.role, Boolean(user.canBookRoom), user.createdAt || new Date()]
    );
  } else {
    users.push(user);
    saveUsers();
  }
  return user;
};

const dbUpdateUserRole = async (userId, role) => {
  if (isPostgres) {
    await pgPool.query('UPDATE users SET role = $1 WHERE id = $2', [role, userId]);
  } else {
    const user = users.find(u => u.id === userId);
    if (user) {
      user.role = role;
      saveUsers();
    }
  }
};

const dbUpdateUserRoomPermission = async (userId, canBookRoom) => {
  const val = Boolean(canBookRoom);
  if (isPostgres) {
    await pgPool.query('UPDATE users SET "canBookRoom" = $1 WHERE id = $2', [val, userId]);
  } else {
    const user = users.find(u => u.id === userId);
    if (user) {
      user.canBookRoom = val;
      saveUsers();
    }
  }
};

const dbUpdateUserToken = async (userId, token, expires) => {
  if (isPostgres) {
    await pgPool.query('UPDATE users SET "resetPasswordToken" = $1, "resetPasswordExpires" = $2 WHERE id = $3', [token, expires, userId]);
  } else {
    const user = users.find(u => u.id === userId);
    if (user) {
      user.resetPasswordToken = token;
      user.resetPasswordExpires = expires;
      saveUsers();
    }
  }
};

const dbResetUserPassword = async (userId, passwordHash) => {
  if (isPostgres) {
    await pgPool.query('UPDATE users SET password = $1, "resetPasswordToken" = NULL, "resetPasswordExpires" = NULL WHERE id = $2', [passwordHash, userId]);
  } else {
    const user = users.find(u => u.id === userId);
    if (user) {
      user.password = passwordHash;
      delete user.resetPasswordToken;
      delete user.resetPasswordExpires;
      saveUsers();
    }
  }
};

// Bookings
const dbGetBookings = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM bookings');
    return res.rows;
  }
  return bookings;
};

const dbCreateBooking = async (booking) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO bookings (id, "userId", name, email, phone, people, duration, date, time, notes, "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [booking.id, booking.userId, booking.name, booking.email, booking.phone, Number(booking.people), Number(booking.duration), booking.date, booking.time, booking.notes, booking.createdAt || new Date()]
    );
  } else {
    bookings.push(booking);
    saveBookings();
  }
  return booking;
};

const dbDeleteBooking = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('DELETE FROM bookings WHERE id = $1', [id]);
    return res.rowCount > 0;
  }
  const index = bookings.findIndex(b => b.id === id);
  if (index === -1) return false;
  bookings.splice(index, 1);
  saveBookings();
  return true;
};

const dbGetBookingById = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM bookings WHERE id = $1', [id]);
    return res.rows[0] || null;
  }
  return bookings.find(b => b.id === id) || null;
};

const dbUpdateBooking = async (id, booking) => {
  if (isPostgres) {
    await pgPool.query(
      `UPDATE bookings SET name = $1, email = $2, phone = $3, people = $4, duration = $5, date = $6, time = $7, notes = $8 WHERE id = $9`,
      [booking.name, booking.email, booking.phone, Number(booking.people), Number(booking.duration), booking.date, booking.time, booking.notes, id]
    );
  } else {
    const idx = bookings.findIndex(b => b.id === id);
    if (idx !== -1) {
      bookings[idx] = { ...bookings[idx], ...booking };
      saveBookings();
    }
  }
};

// Bands
const dbGetBands = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM bands');
    return res.rows.map(row => ({
      ...row,
      members: typeof row.members === 'string' ? JSON.parse(row.members) : (row.members || [])
    }));
  }
  return bands;
};

const dbGetBandById = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM bands WHERE id = $1', [id]);
    if (res.rows[0]) {
      const row = res.rows[0];
      return {
        ...row,
        members: typeof row.members === 'string' ? JSON.parse(row.members) : (row.members || [])
      };
    }
    return null;
  }
  return bands.find(b => b.id === id) || null;
};

const dbCreateBand = async (band) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO bands (id, name, "driveLink", members) VALUES ($1, $2, $3, $4)`,
      [band.id, band.name, band.driveLink || '', JSON.stringify(band.members || [])]
    );
  } else {
    bands.push(band);
    saveBands();
  }
};

const dbUpdateBand = async (id, band) => {
  if (isPostgres) {
    await pgPool.query(
      `UPDATE bands SET name = $1, "driveLink" = $2, members = $3 WHERE id = $4`,
      [band.name, band.driveLink || '', JSON.stringify(band.members || []), id]
    );
  } else {
    const idx = bands.findIndex(b => b.id === id);
    if (idx !== -1) {
      bands[idx] = { ...bands[idx], ...band };
      saveBands();
    }
  }
};

const dbDeleteBand = async (id) => {
  if (isPostgres) {
    await pgPool.query('DELETE FROM bands WHERE id = $1', [id]);
  } else {
    const idx = bands.findIndex(b => b.id === id);
    if (idx !== -1) {
      bands.splice(idx, 1);
      saveBands();
    }
  }
};

const dbGetUserBand = async (userId) => {
  const allBands = await dbGetBands();
  return allBands.find(b => (b.members || []).includes(userId)) || null;
};

// Room Permission Requests
const dbGetRoomRequests = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM room_requests ORDER BY "createdAt" DESC');
    return res.rows;
  }
  return [...roomRequests].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
};

const dbGetRoomRequestById = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM room_requests WHERE id = $1', [id]);
    return res.rows[0] || null;
  }
  return roomRequests.find(r => r.id === id) || null;
};

const dbGetLatestRoomRequestForUser = async (userId) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM room_requests WHERE "userId" = $1 ORDER BY "createdAt" DESC LIMIT 1', [userId]);
    return res.rows[0] || null;
  }
  const userReqs = roomRequests
    .filter(r => r.userId === userId)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  return userReqs[0] || null;
};

const dbCreateRoomRequest = async (reqObj) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO room_requests (id, "userId", "userName", "userEmail", message, status, "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [reqObj.id, reqObj.userId, reqObj.userName, reqObj.userEmail, reqObj.message || '', reqObj.status || 'pending', reqObj.createdAt || new Date()]
    );
  } else {
    roomRequests.push(reqObj);
    saveRoomRequests();
  }
  return reqObj;
};

const dbUpdateRoomRequestStatus = async (id, status, reviewedBy) => {
  const reviewedAt = new Date();
  if (isPostgres) {
    await pgPool.query(
      `UPDATE room_requests SET status = $1, "reviewedBy" = $2, "reviewedAt" = $3 WHERE id = $4`,
      [status, reviewedBy, reviewedAt, id]
    );
  } else {
    const item = roomRequests.find(r => r.id === id);
    if (item) {
      item.status = status;
      item.reviewedBy = reviewedBy;
      item.reviewedAt = reviewedAt.toISOString();
      saveRoomRequests();
    }
  }
};

// Notifications
const dbGetNotificationsForUser = async (userId) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM notifications WHERE "userId" = $1 ORDER BY "createdAt" DESC', [userId]);
    return res.rows;
  }
  return notifications
    .filter(n => n.userId === userId)
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
};

const dbCreateNotification = async (notif) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO notifications (id, "userId", type, title, message, link, read, "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [notif.id, notif.userId, notif.type || 'info', notif.title, notif.message || '', notif.link || '', false, notif.createdAt || new Date()]
    );
  } else {
    notifications.push({ ...notif, read: false });
    saveNotifications();
  }
  return notif;
};

const dbSetNotificationRead = async (id, userId, read = true) => {
  if (isPostgres) {
    const res = await pgPool.query('UPDATE notifications SET read = $1 WHERE id = $2 AND "userId" = $3', [Boolean(read), id, userId]);
    return res.rowCount > 0;
  }
  const n = notifications.find(item => item.id === id && item.userId === userId);
  if (!n) return false;
  n.read = Boolean(read);
  saveNotifications();
  return true;
};

const dbMarkAllNotificationsRead = async (userId) => {
  if (isPostgres) {
    await pgPool.query('UPDATE notifications SET read = TRUE WHERE "userId" = $1', [userId]);
  } else {
    notifications.forEach(n => {
      if (n.userId === userId) n.read = true;
    });
    saveNotifications();
  }
};

const dbDeleteNotification = async (id, userId) => {
  if (isPostgres) {
    const res = await pgPool.query('DELETE FROM notifications WHERE id = $1 AND "userId" = $2', [id, userId]);
    return res.rowCount > 0;
  }
  const idx = notifications.findIndex(n => n.id === id && n.userId === userId);
  if (idx === -1) return false;
  notifications.splice(idx, 1);
  saveNotifications();
  return true;
};

const dbClearNotifications = async (userId, onlyRead = false) => {
  if (isPostgres) {
    if (onlyRead) {
      await pgPool.query('DELETE FROM notifications WHERE "userId" = $1 AND read = TRUE', [userId]);
    } else {
      await pgPool.query('DELETE FROM notifications WHERE "userId" = $1', [userId]);
    }
  } else {
    notifications = notifications.filter(n => {
      if (n.userId !== userId) return true;
      return onlyRead ? !n.read : false;
    });
    saveNotifications();
  }
};

const notifyUser = async (userId, { type = 'info', title, message, link = '' }) => {
  try {
    await dbCreateNotification({
      id: 'ntf-' + crypto.randomBytes(8).toString('hex'),
      userId,
      type,
      title,
      message,
      link,
      read: false,
      createdAt: new Date()
    });
  } catch (e) {
    console.error('Error creating user notification:', e);
  }
};

const notifyAdmins = async ({ type = 'info', title, message, link = '' }) => {
  try {
    const allUsers = await dbGetUsers();
    const admins = allUsers.filter(u => u.role === 'admin');
    for (const adm of admins) {
      await notifyUser(adm.id, { type, title, message, link });
    }
  } catch (e) {
    console.error('Error creating admin notifications:', e);
  }
};

// Accounting
const dbPurgeExpiredAccountingTrash = async () => {
  try {
    if (isPostgres) {
      await pgPool.query("DELETE FROM accounting WHERE deleted = TRUE AND deleted_at < NOW() - INTERVAL '15 days'");
    } else {
      const fifteenDaysAgo = new Date();
      fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
      const initialLength = accounting.length;
      accounting = accounting.filter(m => !(m.deleted && new Date(m.deleted_at) < fifteenDaysAgo));
      if (accounting.length !== initialLength) saveAccounting();
    }
  } catch (err) {
    console.error('Error purging expired trash:', err);
  }
};

const dbGetAccounting = async () => {
  await dbPurgeExpiredAccountingTrash();
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM accounting WHERE deleted IS NOT TRUE ORDER BY date DESC, "createdAt" DESC');
    return res.rows.map(r => ({ ...r, type: r.type || 'Libro' }));
  }
  return [...accounting]
    .filter(m => !m.deleted)
    .map(m => ({ ...m, type: m.type || 'Libro' }))
    .sort((a, b) => {
      const cmp = b.date.localeCompare(a.date);
      if (cmp !== 0) return cmp;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
};

const dbGetAccountingTrash = async () => {
  await dbPurgeExpiredAccountingTrash();
  if (isPostgres) {
    const res = await pgPool.query(`
      SELECT * FROM accounting
      WHERE deleted = TRUE
        AND deleted_at >= NOW() - INTERVAL '15 days'
      ORDER BY deleted_at DESC
    `);
    return res.rows.map(r => ({ ...r, type: r.type || 'Libro' }));
  }
  const fifteenDaysAgo = new Date();
  fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
  return [...accounting]
    .filter(m => m.deleted && new Date(m.deleted_at) >= fifteenDaysAgo)
    .map(m => ({ ...m, type: m.type || 'Libro' }))
    .sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));
};

const dbCreateAccounting = async (movement) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO accounting (id, item, description, income, expense, date, type, "invoiceId", deleted, "createdAt")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [movement.id, movement.item, movement.description, movement.income || 0, movement.expense || 0, movement.date, movement.type || 'Libro', movement.invoiceId || null, false, movement.createdAt || new Date()]
    );
  } else {
    movement.deleted = false;
    accounting.push(movement);
    saveAccounting();
  }
  return movement;
};

const dbSoftDeleteAccounting = async (id) => {
  if (isPostgres) {
    await pgPool.query('UPDATE accounting SET deleted = TRUE, deleted_at = NOW() WHERE id = $1', [id]);
  } else {
    const item = accounting.find(m => m.id === id);
    if (item) {
      item.deleted = true;
      item.deleted_at = new Date().toISOString();
      saveAccounting();
    }
  }
};

const dbRestoreAccounting = async (id) => {
  if (isPostgres) {
    await pgPool.query('UPDATE accounting SET deleted = FALSE, deleted_at = NULL WHERE id = $1', [id]);
  } else {
    const item = accounting.find(m => m.id === id);
    if (item) {
      item.deleted = false;
      item.deleted_at = null;
      saveAccounting();
    }
  }
};

// Invoices
const parseInvoiceRow = (row) => ({
  ...row,
  direction: row.direction === 'expense' ? 'expense' : 'income',
  items: typeof row.items === 'string' ? JSON.parse(row.items) : (row.items || []),
  subtotal: Number(row.subtotal || 0),
  discount: Number(row.discount || 0),
  taxRate: Number(row.taxRate || 0),
  taxAmount: Number(row.taxAmount || 0),
  total: Number(row.total || 0)
});

const dbGetInvoices = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM invoices ORDER BY date DESC, "createdAt" DESC');
    return res.rows.map(parseInvoiceRow);
  }
  return [...invoices]
    .map(parseInvoiceRow)
    .sort((a, b) => {
      const cmp = (b.date || '').localeCompare(a.date || '');
      if (cmp !== 0) return cmp;
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    });
};

const dbGetInvoiceById = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM invoices WHERE id = $1', [id]);
    return res.rows[0] ? parseInvoiceRow(res.rows[0]) : null;
  }
  const found = invoices.find(inv => inv.id === id);
  return found ? parseInvoiceRow(found) : null;
};

const dbGetNextInvoiceNumber = async () => {
  const all = await dbGetInvoices();
  let maxNum = 0;
  all.forEach(inv => {
    const match = String(inv.invoiceNumber || '').match(/(\d+)$/);
    if (match) {
      const n = parseInt(match[1], 10);
      if (n > maxNum) maxNum = n;
    }
  });
  return `BV-${String(maxNum + 1).padStart(4, '0')}`;
};

const dbCreateInvoice = async (invoice) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO invoices (
        id, "invoiceNumber", "invoiceType", direction, date, "clientName", "clientEmail", "clientPhone", "clientTaxId",
        "paymentMethod", "paymentStatus", currency, items, subtotal, discount, "taxRate", "taxAmount", total,
        notes, "accountingId", "createdBy", "createdAt"
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
      [
        invoice.id,
        invoice.invoiceNumber,
        invoice.invoiceType,
        invoice.direction === 'expense' ? 'expense' : 'income',
        invoice.date,
        invoice.clientName,
        invoice.clientEmail || '',
        invoice.clientPhone || '',
        invoice.clientTaxId || '',
        invoice.paymentMethod || 'Transferencia Bancaria',
        invoice.paymentStatus || 'Pagado',
        invoice.currency || 'ARS',
        JSON.stringify(invoice.items || []),
        Number(invoice.subtotal || 0),
        Number(invoice.discount || 0),
        Number(invoice.taxRate || 0),
        Number(invoice.taxAmount || 0),
        Number(invoice.total || 0),
        invoice.notes || '',
        invoice.accountingId || null,
        invoice.createdBy || null,
        invoice.createdAt || new Date()
      ]
    );
  } else {
    invoices.push(invoice);
    saveInvoices();
  }
  return invoice;
};

const dbDeleteInvoice = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('DELETE FROM invoices WHERE id = $1', [id]);
    return res.rowCount > 0;
  }
  const idx = invoices.findIndex(inv => inv.id === id);
  if (idx === -1) return false;
  invoices.splice(idx, 1);
  saveInvoices();
  return true;
};

// Build professional HTML email for client invoice
const buildInvoiceEmailHtml = (inv, baseUrl = '') => {
  const sym = inv.currency === 'USD' ? 'US$' : '$';
  const fmtMoney = (val) => `${sym}${Number(val || 0).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const itemsRows = (inv.items || []).map(it => `
    <tr>
      <td style="padding: 12px 10px; border-bottom: 1px solid #e5e7eb; color: #111827; font-size: 14px;">${it.description}</td>
      <td style="padding: 12px 10px; border-bottom: 1px solid #e5e7eb; color: #374151; font-size: 14px; text-align: center;">${it.quantity}</td>
      <td style="padding: 12px 10px; border-bottom: 1px solid #e5e7eb; color: #374151; font-size: 14px; text-align: right;">${fmtMoney(it.unitPrice)}</td>
      <td style="padding: 12px 10px; border-bottom: 1px solid #e5e7eb; color: #111827; font-weight: 700; font-size: 14px; text-align: right;">${fmtMoney(it.subtotal)}</td>
    </tr>
  `).join('');

  const statusBg = inv.paymentStatus === 'Pagado' ? '#dcfce7' : '#fef3c7';
  const statusColor = inv.paymentStatus === 'Pagado' ? '#166534' : '#92400e';

  return `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 680px; margin: 0 auto; background: #ffffff; color: #111827; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
    <div style="background: #0a0c0e; padding: 28px 32px; display: flex; justify-content: space-between; align-items: center; border-bottom: 3px solid #00ff41;">
      <div>
        <h1 style="margin: 0; color: #00ff41; letter-spacing: 3px; font-size: 22px;">BIRRAVERDE STUDIO</h1>
        <p style="margin: 4px 0 0 0; color: #9ca3af; font-size: 12px;">Buenos Aires, Argentina • admin@birraverde.com</p>
      </div>
      <div style="text-align: right;">
        <div style="color: #ffffff; font-size: 13px; text-transform: uppercase; letter-spacing: 1px;">${inv.invoiceType || 'Factura'}</div>
        <div style="color: #00ff41; font-size: 20px; font-weight: 800; font-family: monospace;">${inv.invoiceNumber}</div>
      </div>
    </div>

    <div style="padding: 28px 32px;">
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
        <tr>
          <td style="vertical-align: top; width: 55%;">
            <div style="font-size: 11px; text-transform: uppercase; color: #6b7280; letter-spacing: 1px; margin-bottom: 6px;">${inv.direction === 'expense' ? 'Proveedor / Destinatario' : 'Facturado a'}</div>
            <div style="font-size: 16px; font-weight: 700; color: #111827;">${inv.clientName}</div>
            ${inv.clientTaxId ? `<div style="font-size: 13px; color: #4b5563;">CUIT/DNI: ${inv.clientTaxId}</div>` : ''}
            ${inv.clientEmail ? `<div style="font-size: 13px; color: #4b5563;">${inv.clientEmail}</div>` : ''}
            ${inv.clientPhone ? `<div style="font-size: 13px; color: #4b5563;">${inv.clientPhone}</div>` : ''}
          </td>
          <td style="vertical-align: top; text-align: right;">
            <div style="font-size: 11px; text-transform: uppercase; color: #6b7280; letter-spacing: 1px; margin-bottom: 6px;">Detalles</div>
            <div style="font-size: 13px; color: #374151;">Fecha: <strong>${formatDisplayDate(inv.date)}</strong></div>
            <div style="font-size: 13px; color: #374151;">Medio de pago: <strong>${inv.paymentMethod || 'Transferencia Bancaria'}</strong></div>
            <div style="margin-top: 8px;">
              <span style="display: inline-block; background: ${statusBg}; color: ${statusColor}; padding: 4px 12px; border-radius: 100px; font-size: 12px; font-weight: 700; text-transform: uppercase;">${inv.paymentStatus || 'Pagado'}</span>
            </div>
          </td>
        </tr>
      </table>

      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <thead>
          <tr style="background: #f9fafb; border-top: 1px solid #e5e7eb; border-bottom: 2px solid #e5e7eb;">
            <th style="padding: 10px; text-align: left; font-size: 11px; text-transform: uppercase; color: #6b7280;">Descripción</th>
            <th style="padding: 10px; text-align: center; font-size: 11px; text-transform: uppercase; color: #6b7280;">Cant.</th>
            <th style="padding: 10px; text-align: right; font-size: 11px; text-transform: uppercase; color: #6b7280;">P. Unit.</th>
            <th style="padding: 10px; text-align: right; font-size: 11px; text-transform: uppercase; color: #6b7280;">Subtotal</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
        </tbody>
      </table>

      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="width: 55%;"></td>
          <td style="width: 45%;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Subtotal</td>
                <td style="padding: 6px 0; text-align: right; color: #111827; font-size: 14px;">${fmtMoney(inv.subtotal)}</td>
              </tr>
              ${Number(inv.discount || 0) > 0 ? `
              <tr>
                <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">Descuento</td>
                <td style="padding: 6px 0; text-align: right; color: #dc2626; font-size: 14px;">-${fmtMoney(inv.discount)}</td>
              </tr>` : ''}
              ${Number(inv.taxRate || 0) > 0 ? `
              <tr>
                <td style="padding: 6px 0; color: #6b7280; font-size: 14px;">IVA (${inv.taxRate}%)</td>
                <td style="padding: 6px 0; text-align: right; color: #111827; font-size: 14px;">${fmtMoney(inv.taxAmount)}</td>
              </tr>` : ''}
              <tr style="border-top: 2px solid #111827;">
                <td style="padding: 12px 0 0 0; font-weight: 800; font-size: 16px; color: #111827;">TOTAL ${inv.paymentStatus === 'Pagado' ? 'PAGADO' : ''}</td>
                <td style="padding: 12px 0 0 0; text-align: right; font-weight: 800; font-size: 18px; color: #059669;">${fmtMoney(inv.total)}</td>
              </tr>
            </table>
          </td>
        </tr>
      </table>

      ${inv.notes ? `
      <div style="margin-top: 24px; padding: 14px 16px; background: #f9fafb; border-left: 3px solid #00ff41; border-radius: 6px; font-size: 13px; color: #4b5563;">
        <strong style="color: #111827;">Notas:</strong><br/>${inv.notes}
      </div>` : ''}

      ${baseUrl ? `
      <div style="text-align: center; margin-top: 24px;">
        <a href="${baseUrl}/factura/?id=${inv.id}" style="display: inline-block; background: #0a0c0e; color: #00ff41; padding: 11px 24px; border-radius: 8px; text-decoration: none; font-weight: 700; font-size: 13px;">Ver / Descargar Factura</a>
      </div>` : ''}

      <div style="margin-top: 28px; padding-top: 16px; border-top: 1px solid #e5e7eb; text-align: center; font-size: 11px; color: #9ca3af;">
        Gracias por elegir Birraverde Studio • Comprobante emitido el ${formatDisplayDate(inv.date)}
      </div>
    </div>
  </div>`;
};

// --- MIDDLEWARES ---
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Acceso denegado. Inicia sesión para continuar.' });
  }

  jwt.verify(token, JWT_SECRET, async (err, decodedUser) => {
    if (err) {
      return res.status(401).json({ error: 'Token inválido o expirado.', expired: true });
    }
    try {
      const user = await dbGetUserById(decodedUser.id);
      if (!user) {
        return res.status(401).json({ error: 'Usuario no encontrado o sesión expirada.', expired: true });
      }
      req.user = user;
      next();
    } catch (e) {
      console.error(e);
      return res.status(500).json({ error: 'Error interno del servidor.' });
    }
  });
};

const requireRole = (allowedRoles) => {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: 'No tienes permisos para realizar esta acción.' });
    }
    next();
  };
};

app.use((req, res, next) => {
  console.log(`[REQUEST] ${new Date().toISOString()} - ${req.method} ${req.url}`);
  res.on('finish', () => {
    console.log(`[RESPONSE] ${req.method} ${req.url} - Status: ${res.statusCode}`);
  });
  next();
});

app.use((req, res, next) => {
  const isHtml = req.path.endsWith('.html') || (!req.path.includes('.') && !req.path.startsWith('/api/'));
  if (isHtml) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

app.use(express.json());
app.use('/uploads', express.static(join(__dirname, 'uploads')));

// --- SUBDOMINIO AISLADO PARA LANDING DE TRABAJOS (trabajos.birraverde.com) ---
const ALLOWED_STATIC_ASSET_RE = /\.(css|js|mjs|png|jpe?g|gif|svg|ico|webp|woff2?|ttf|eot|map)$/i;

const isTrabajosSubdomain = (req) => {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/:\d+$/, '');
  if (rawHost.startsWith('trabajos.')) return true;
  const extraHosts = String(process.env.TRABAJOS_SUBDOMAINS || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(Boolean);
  return extraHosts.includes(rawHost);
};

const sendTrabajosPresentacion = (res) => {
  const trabajosFile = join(__dirname, 'dist', 'trabajos', 'index.html');
  if (!fs.existsSync(trabajosFile)) {
    return res.status(503).send('Landing en mantenimiento.');
  }
  const html = fs
    .readFileSync(trabajosFile, 'utf8')
    .replace('<head>', '<head><script>window.__BV_PRESENTACION__=true;</script>');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  return res.send(html);
};

app.use((req, res, next) => {
  if (!isTrabajosSubdomain(req)) return next();

  // Evitar contenido duplicado en buscadores para el subdominio comercial aislado
  if (req.path === '/robots.txt') {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    return res.send('User-agent: *\nDisallow: /\n');
  }

  // Permitir únicamente assets estáticos (CSS, JS, imágenes, fuentes) necesarios para la landing
  if (ALLOWED_STATIC_ASSET_RE.test(req.path) || req.path.startsWith('/assets/')) {
    return next();
  }

  // Bloquear acceso a endpoints de la aplicación interna desde el subdominio comercial
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'No disponible en este subdominio.' });
  }

  // Cualquier ruta distinta de la raíz redirige a '/' del subdominio (sin acceso a otros apartados)
  if (req.path !== '/' && req.path !== '/index.html') {
    return res.redirect(302, '/');
  }

  return sendTrabajosPresentacion(res);
});

// Ruta directa de presentación aislada (/trabajos/presentacion y /trabajos/presentación)
app.use((req, res, next) => {
  let decodedPath = req.path;
  try { decodedPath = decodeURIComponent(req.path); } catch {}
  const lowerPath = decodedPath.toLowerCase();
  if (
    lowerPath === '/trabajos/presentacion' ||
    lowerPath === '/trabajos/presentacion/' ||
    lowerPath === '/trabajos/presentación' ||
    lowerPath === '/trabajos/presentación/'
  ) {
    return sendTrabajosPresentacion(res);
  }
  if (req.path === '/portafolio' || req.path === '/portafolio/') {
    return res.redirect(301, '/trabajos/');
  }
  if (req.path === '/index.html') {
    return res.redirect(301, '/' + (Object.keys(req.query).length ? '?' + new URLSearchParams(req.query).toString() : ''));
  }
  if (req.path.endsWith('.html') && !req.path.startsWith('/api/')) {
    const cleanPath = req.path.slice(0, -5);
    return res.redirect(301, cleanPath + (Object.keys(req.query).length ? '?' + new URLSearchParams(req.query).toString() : ''));
  }
  next();
});

app.use(express.static(join(__dirname, 'dist')));

const timeToMinutes = (timeStr) => {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
};

const overlaps = (start1, duration1, start2, duration2) => {
  const s1 = timeToMinutes(start1);
  const e1 = s1 + (Number(duration1) * 60);
  const s2 = timeToMinutes(start2);
  const e2 = s2 + (Number(duration2) * 60);
  return Math.max(s1, s2) < Math.min(e1, e2);
};

// --- HORARIO DEL SERVIDOR (ARGENTINA) ---
app.get('/api/server-time', (req, res) => {
  const now = new Date();
  const dateStr = getArgentinaDateString(now);
  const timeStr = new Intl.DateTimeFormat('en-GB', {
    timeZone: STUDIO_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(now);
  res.json({ date: dateStr, time: timeStr, timezone: STUDIO_TIMEZONE });
});

// --- RUTAS DE RESERVAS DE SALA ---
app.get('/api/bookings', async (req, res) => {
  try {
    const allB = await dbGetBookings();
    const publicBookings = allB.map(b => ({ date: b.date, time: b.time, duration: b.duration }));
    res.json(publicBookings);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor.' });
  }
});

// Reservas del usuario autenticado
app.get('/api/my-bookings', authenticateToken, async (req, res) => {
  try {
    const allB = await dbGetBookings();
    const userEmailLower = (req.user.email || '').toLowerCase();
    const mine = allB.filter(b =>
      b.userId === req.user.id ||
      (b.email && b.email.toLowerCase().includes(userEmailLower))
    );
    mine.sort((a, b) => `${b.date}T${b.time || '00:00'}`.localeCompare(`${a.date}T${a.time || '00:00'}`));
    res.json(mine);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener tus reservas.' });
  }
});

// Reserva obligatoria como usuario con permiso de Creador de Salas
app.post('/api/booking', authenticateToken, async (req, res) => {
  try {
    if (!hasRoomBookingAccess(req.user)) {
      return res.status(403).json({
        error: 'No tienes permiso de Creador de Salas para reservar. Solicita permiso al administrador.',
        requiresRoomPermission: true
      });
    }

    const { name, email, phone, people, duration, date, time, notes } = req.body;

    if (!name || !email || !phone || !duration || !date || !time) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }

    const allB = await dbGetBookings();
    const isOccupied = allB.some(b =>
      b.date === date && overlaps(b.time, b.duration, time, duration)
    );

    if (isOccupied) {
      return res.status(409).json({ error: 'Parte del horario seleccionado ya está ocupado.' });
    }

    const newBooking = {
      id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
      userId: req.user.id,
      name,
      email,
      phone,
      people: Number(people || 1),
      duration: Number(duration),
      date,
      time,
      notes: notes || '',
      createdAt: new Date()
    };

    await dbCreateBooking(newBooking);

    // Notificar a los administradores
    await notifyAdmins({
      type: 'new_booking',
      title: `Nueva Reserva de Sala: ${name}`,
      message: `${req.user.name} reservó el ${formatDisplayDate(date)} a las ${time} (${duration}h).`,
      link: 'tab-all-bookings'
    });

    res.json({ success: true, message: 'Reserva registrada.', booking: newBooking });

    (async () => {
      try {
        const formattedDate = formatLongDateEs(date);

        const createHtml = (userName, detailsHtml) => `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #000; color: #fff; border-radius: 12px; overflow: hidden; border: 1px solid #222;">
            <div style="padding: 30px; text-align: center; border-bottom: 2px solid #00ff41;">
              <h1 style="color: #00ff41; margin: 0; letter-spacing: 4px; font-size: 24px;">BIRRAVERDE</h1>
            </div>
            <div style="padding: 30px;">
              <h2 style="font-weight: 300;">Hola, ${userName}</h2>
              ${detailsHtml}
              <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #222; text-align: center; font-size: 10px; color: #555;">
                Birraverde Studio | Buenos Aires
              </div>
            </div>
          </div>`;

        const userDetails = `
          <p style="color: #ccc;">Tu reserva ha sido confirmada:</p>
          <div style="background: #111; padding: 20px; border-radius: 8px; border: 1px solid #333;">
            <p style="margin: 5px 0;">Fecha: <strong>${formattedDate}</strong></p>
            <p style="margin: 5px 0;">Hora: <strong>${time}</strong></p>
            <p style="margin: 5px 0;">Duración: <strong>${duration} hora(s)</strong></p>
          </div>`;

        const adminDetails = `
          <p style="color: #00ff41;">¡Nueva reserva recibida!</p>
          <div style="background: #111; padding: 20px; border-radius: 8px; border: 1px solid #333;">
            <p style="margin: 5px 0;">Cliente: <strong>${name}</strong></p>
            <p style="margin: 5px 0;">Email: <strong>${email}</strong></p>
            <p style="margin: 5px 0;">Teléfono: <strong>${phone}</strong></p>
            <p style="margin: 5px 0;">Personas: <strong>${people}</strong></p>
            <p style="margin: 5px 0;">Fecha: <strong>${formattedDate}</strong></p>
            <p style="margin: 5px 0;">Hora: <strong>${time}</strong></p>
            <p style="margin: 5px 0;">Notas: ${notes || 'Ninguna'}</p>
          </div>`;

        await sendEmail({
          to: email,
          subject: 'Reserva Confirmada - Birraverde Studio',
          html: createHtml(name, userDetails)
        });

        await sendEmail({
          to: ADMIN_EMAIL,
          subject: `Nueva Reserva: ${name} — ${formattedDate}`,
          html: createHtml('Administrador', adminDetails)
        });

        await createCalendarEvent({
          title: `Reserva Birraverde - ${name}`,
          date,
          time,
          duration: Number(duration),
          description: `Cliente: ${name}\nTel: ${phone}\nPersonas: ${people}\nNotas: ${notes || 'Sin notas'}`,
          guests: email,
          name,
          phone,
          notes: notes || '',
          email
        });
      } catch (err) {
        console.error('Error en proceso de email/calendario:', err);
      }
    })();

  } catch (error) {
    console.error('Error:', error);
    if (!res.headersSent) res.status(500).json({ error: 'Error del servidor.' });
  }
});

// --- RUTAS DE AUTENTICACIÓN ---

app.post('/api/auth/forgot-password', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: 'El correo electrónico es obligatorio.' });
    }

    const emailLower = email.trim().toLowerCase();
    const user = await dbGetUserByEmail(emailLower);

    if (!user) {
      return res.json({ success: true, message: 'Si el correo está registrado, recibirás un enlace de recuperación pronto.' });
    }

    const token = crypto.randomBytes(20).toString('hex');
    const expires = Date.now() + 3600000;
    await dbUpdateUserToken(user.id, token, expires);

    const resetURL = `${req.protocol}://${req.get('host')}/reset-password.html?token=${token}`;

    const emailHtml = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #000; color: #fff; border-radius: 12px; overflow: hidden; border: 1px solid #222;">
        <div style="padding: 30px; text-align: center; border-bottom: 2px solid #00ff41;">
          <h1 style="color: #00ff41; margin: 0; letter-spacing: 4px; font-size: 24px;">BIRRAVERDE</h1>
        </div>
        <div style="padding: 30px;">
          <h2 style="font-weight: 300;">Hola, ${user.name}</h2>
          <p style="color: #ccc; line-height: 1.6;">Has solicitado restablecer tu contraseña para tu cuenta de Birraverde Studio.</p>
          <p style="color: #ccc; line-height: 1.6;">Haz clic en el siguiente botón para elegir una nueva contraseña. Este enlace expira en 1 hora.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${resetURL}" style="background-color: #00ff41; color: #000; padding: 12px 24px; border-radius: 100px; text-decoration: none; font-weight: bold; display: inline-block;">Restablecer Contraseña</a>
          </div>
          <p style="color: #555; font-size: 11px;">Si no solicitaste este cambio, por favor ignora este correo.</p>
          <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid #222; text-align: center; font-size: 10px; color: #555;">
            Birraverde Studio | Buenos Aires
          </div>
        </div>
      </div>`;

    await sendEmail({
      to: user.email,
      subject: 'Recuperar Contraseña - Birraverde Studio',
      html: emailHtml
    });

    res.json({ success: true, message: 'Si el correo está registrado, recibirás un enlace de recuperación pronto.' });
  } catch (e) {
    console.error('Error en recuperar contraseña:', e);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body;
    if (!token || !password) {
      return res.status(400).json({ error: 'Token y contraseña son obligatorios.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
    }

    const user = await dbGetUserByToken(token);
    if (!user) {
      return res.status(400).json({ error: 'El enlace de recuperación es inválido o ha expirado.' });
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(password, salt);
    await dbResetUserPassword(user.id, passwordHash);

    res.json({ success: true, message: 'Contraseña restablecida con éxito.' });
  } catch (e) {
    console.error('Error al restablecer contraseña:', e);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }

    const emailLower = email.trim().toLowerCase();
    const userExists = await dbGetUserByEmail(emailLower);
    if (userExists) {
      return res.status(409).json({ error: 'El correo electrónico ya está registrado.' });
    }

    if (password.length < 6) {
      return res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(password, salt);

    const newUser = {
      id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
      name: name.trim(),
      email: emailLower,
      password: passwordHash,
      role: 'client',
      canBookRoom: false,
      createdAt: new Date()
    };

    await dbCreateUser(newUser);
    res.json({ success: true, message: 'Usuario registrado con éxito.' });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Correo y contraseña obligatorios.' });
    }

    const emailLower = email.trim().toLowerCase();
    const user = await dbGetUserByEmail(emailLower);
    if (!user) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

    const isPasswordValid = bcrypt.compareSync(password, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
    }

    const token = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
    const latestReq = await dbGetLatestRoomRequestForUser(user.id);

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        canBookRoom: hasRoomBookingAccess(user),
        roomRequestStatus: latestReq ? latestReq.status : null
      }
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const userBand = await dbGetUserBand(req.user.id);
    const latestReq = await dbGetLatestRoomRequestForUser(req.user.id);
    const userNotifs = await dbGetNotificationsForUser(req.user.id);
    const unreadNotifications = userNotifs.filter(n => !n.read).length;

    const refreshedToken = jwt.sign(
      { id: req.user.id, email: req.user.email },
      JWT_SECRET,
      { expiresIn: JWT_EXPIRES_IN }
    );

    res.json({
      token: refreshedToken,
      user: {
        id: req.user.id,
        name: req.user.name,
        email: req.user.email,
        role: req.user.role,
        canBookRoom: hasRoomBookingAccess(req.user),
        roomRequestStatus: latestReq ? latestReq.status : null,
        unreadNotifications,
        band: userBand ? { id: userBand.id, name: userBand.name, driveLink: userBand.driveLink } : null
      }
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener sesión de usuario.' });
  }
});

app.post('/api/auth/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Todos los campos son obligatorios.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'La nueva contraseña debe tener al menos 6 caracteres.' });
    }

    const user = await dbGetUserById(req.user.id);
    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const isPasswordValid = bcrypt.compareSync(currentPassword, user.password);
    if (!isPasswordValid) {
      return res.status(400).json({ error: 'La contraseña actual es incorrecta.' });
    }

    const salt = bcrypt.genSaltSync(10);
    const passwordHash = bcrypt.hashSync(newPassword, salt);
    await dbResetUserPassword(user.id, passwordHash);

    res.json({ success: true, message: 'Contraseña actualizada con éxito.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error interno del servidor.' });
  }
});

// --- RUTAS DE SOLICITUDES DE CREADOR DE SALAS ---

app.get('/api/room-requests/me', authenticateToken, async (req, res) => {
  try {
    const latestReq = await dbGetLatestRoomRequestForUser(req.user.id);
    res.json({
      canBookRoom: hasRoomBookingAccess(req.user),
      request: latestReq
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al consultar tu solicitud.' });
  }
});

app.post('/api/room-requests', authenticateToken, async (req, res) => {
  try {
    if (hasRoomBookingAccess(req.user)) {
      return res.status(400).json({ error: 'Ya cuentas con permisos de Creador de Salas.' });
    }

    const latestReq = await dbGetLatestRoomRequestForUser(req.user.id);
    if (latestReq && latestReq.status === 'pending') {
      return res.status(409).json({ error: 'Ya tienes una solicitud pendiente de revisión.' });
    }

    const message = String(req.body?.message || '').trim().slice(0, 500);
    const newReq = {
      id: 'req-' + crypto.randomBytes(8).toString('hex'),
      userId: req.user.id,
      userName: req.user.name,
      userEmail: req.user.email,
      message,
      status: 'pending',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: new Date()
    };

    await dbCreateRoomRequest(newReq);

    // Crear notificación para los administradores
    await notifyAdmins({
      type: 'room_request',
      title: `Solicitud de Creador de Salas`,
      message: `${req.user.name} (${req.user.email}) solicitó permisos para reservar la sala.${message ? ` Nota: "${message}"` : ''}`,
      link: 'tab-room-requests'
    });

    res.status(201).json({
      success: true,
      message: 'Solicitud enviada. El administrador la revisará pronto.',
      request: newReq
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al enviar la solicitud.' });
  }
});

app.get('/api/admin/room-requests', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const allRequests = await dbGetRoomRequests();
    res.json(allRequests);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener solicitudes.' });
  }
});

app.post('/api/admin/room-requests/:id/approve', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const request = await dbGetRoomRequestById(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'Solicitud no encontrada.' });
    }

    await dbUpdateRoomRequestStatus(request.id, 'approved', req.user.id);
    await dbUpdateUserRoomPermission(request.userId, true);

    await notifyUser(request.userId, {
      type: 'room_approved',
      title: '¡Permiso de Creador de Salas aprobado!',
      message: 'El administrador habilitó tu cuenta para reservar la sala de ensayo/estudio.',
      link: '/sala/'
    });

    res.json({ success: true, message: `Permiso aprobado para ${request.userName}.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al aprobar la solicitud.' });
  }
});

app.post('/api/admin/room-requests/:id/reject', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const request = await dbGetRoomRequestById(req.params.id);
    if (!request) {
      return res.status(404).json({ error: 'Solicitud no encontrada.' });
    }

    await dbUpdateRoomRequestStatus(request.id, 'rejected', req.user.id);

    await notifyUser(request.userId, {
      type: 'room_rejected',
      title: 'Solicitud de permiso de sala rechazada',
      message: 'Tu solicitud para reservar sala no fue aprobada en este momento. Puedes volver a solicitarlo o contactar al estudio.',
      link: '/sala/'
    });

    res.json({ success: true, message: `Solicitud rechazada para ${request.userName}.` });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al rechazar la solicitud.' });
  }
});

// --- RUTAS DE NOTIFICACIONES ---

app.get('/api/notifications', authenticateToken, async (req, res) => {
  try {
    const list = await dbGetNotificationsForUser(req.user.id);
    const unreadCount = list.filter(n => !n.read).length;
    res.json({ notifications: list, unreadCount });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener notificaciones.' });
  }
});

app.patch('/api/notifications/read-all', authenticateToken, async (req, res) => {
  try {
    await dbMarkAllNotificationsRead(req.user.id);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al marcar notificaciones.' });
  }
});

app.patch('/api/notifications/:id/read', authenticateToken, async (req, res) => {
  try {
    const readVal = req.body?.read !== undefined ? Boolean(req.body.read) : true;
    const ok = await dbSetNotificationRead(req.params.id, req.user.id, readVal);
    if (!ok) return res.status(404).json({ error: 'Notificación no encontrada.' });
    res.json({ success: true, read: readVal });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar notificación.' });
  }
});

app.delete('/api/notifications/:id', authenticateToken, async (req, res) => {
  try {
    const ok = await dbDeleteNotification(req.params.id, req.user.id);
    if (!ok) return res.status(404).json({ error: 'Notificación no encontrada.' });
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar notificación.' });
  }
});

app.delete('/api/notifications', authenticateToken, async (req, res) => {
  try {
    const onlyRead = req.query.onlyRead === 'true';
    await dbClearNotifications(req.user.id, onlyRead);
    res.json({ success: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al limpiar notificaciones.' });
  }
});

// --- RUTAS DE ADMINISTRACIÓN ---

app.get('/api/admin/bookings', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const allBookings = await dbGetBookings();
    const allBands = await dbGetBands();
    const allUsers = await dbGetUsers();

    const bookingsWithBands = allBookings.map(b => {
      let user = null;
      if (b.userId) {
        user = allUsers.find(u => u.id === b.userId);
      } else if (b.email) {
        user = allUsers.find(u => u.email.toLowerCase() === b.email.toLowerCase());
      }

      let bandName = '';
      if (user) {
        const band = allBands.find(band => (band.members || []).includes(user.id));
        if (band) bandName = band.name;
      }

      return { ...b, bandName };
    });

    res.json(bookingsWithBands);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener reservas.' });
  }
});

app.delete('/api/admin/bookings/:id', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const bookingId = req.params.id;
    const booking = await dbGetBookingById(bookingId);
    if (!booking) {
      return res.status(404).json({ error: 'Reserva no encontrada.' });
    }
    const deleted = await dbDeleteBooking(bookingId);
    if (!deleted) {
      return res.status(404).json({ error: 'Reserva no encontrada.' });
    }
    res.json({ success: true, message: 'Reserva eliminada con éxito.' });

    (async () => {
      try {
        await deleteCalendarEvent({
          title: `Reserva Birraverde - ${booking.name}`,
          date: booking.date,
          time: booking.time,
          duration: Number(booking.duration)
        });
      } catch (calErr) {
        console.error('Error al borrar evento del calendario:', calErr);
      }
    })();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar reserva.' });
  }
});

app.get('/api/admin/bookings/:id', authenticateToken, async (req, res) => {
  try {
    const booking = await dbGetBookingById(req.params.id);
    if (!booking) {
      return res.status(404).json({ error: 'Reserva no encontrada.' });
    }

    if (req.user.role !== 'admin' && req.user.role !== 'worker' && req.user.role !== 'contabilidad' && booking.userId !== req.user.id && !(booking.email && booking.email.toLowerCase().includes(req.user.email.toLowerCase()))) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }

    let user = null;
    if (booking.userId) {
      user = await dbGetUserById(booking.userId);
    } else if (booking.email) {
      user = await dbGetUserByEmail(booking.email);
    }

    let bandName = '';
    if (user) {
      const band = await dbGetUserBand(user.id);
      if (band) bandName = band.name;
    }

    res.json({ ...booking, bandName });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener reserva.' });
  }
});

app.put('/api/admin/bookings/:id', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const { name, email, phone, people, duration, date, time, notes } = req.body;
    if (!name || !email || !phone || !people || !duration || !date || !time) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }
    await dbUpdateBooking(req.params.id, { name, email, phone, people, duration, date, time, notes });
    res.json({ success: true, message: 'Reserva actualizada con éxito.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar reserva.' });
  }
});

app.get('/api/admin/users', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const allUsers = await dbGetUsers();
    const allBands = await dbGetBands();

    const sanitizedUsers = allUsers.map(u => {
      const band = allBands.find(b => (b.members || []).includes(u.id));
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        canBookRoom: hasRoomBookingAccess(u),
        bandName: band ? band.name : ''
      };
    });
    res.json(sanitizedUsers);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener usuarios.' });
  }
});

app.post('/api/admin/users/role', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const { userId, role } = req.body;
    if (!userId || !role) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }

    const allowedRoles = ['client', 'worker', 'admin', 'contabilidad'];
    if (!allowedRoles.includes(role)) {
      return res.status(400).json({ error: 'Rol no permitido.' });
    }

    const user = await dbGetUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    if (user.email === 'birraverdefilms@gmail.com') {
      return res.status(403).json({ error: 'No se puede modificar el rol del Super Usuario.' });
    }

    await dbUpdateUserRole(userId, role);
    res.json({ success: true, message: 'Rol de usuario actualizado con éxito.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar rol.' });
  }
});

app.post('/api/admin/users/room-permission', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const { userId, canBookRoom } = req.body;
    if (!userId || typeof canBookRoom === 'undefined') {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }

    const user = await dbGetUserById(userId);
    if (!user) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const enabled = Boolean(canBookRoom);
    await dbUpdateUserRoomPermission(userId, enabled);

    await notifyUser(userId, {
      type: enabled ? 'room_approved' : 'room_revoked',
      title: enabled ? 'Permiso de Creador de Salas activado' : 'Permiso de Creador de Salas desactivado',
      message: enabled
        ? 'Un administrador te habilitó el rol de Creador de Salas. Ya puedes reservar turnos.'
        : 'Un administrador desactivó tu permiso de Creador de Salas.',
      link: '/sala/'
    });

    res.json({
      success: true,
      message: enabled ? 'Permiso Creador de Salas activado.' : 'Permiso Creador de Salas desactivado.'
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar permiso de sala.' });
  }
});

// --- BANDAS CRUD ENDPOINTS ---

app.get('/api/admin/bands', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const allBands = await dbGetBands();
    const allUsers = await dbGetUsers();

    const bandsWithDetails = allBands.map(b => {
      const resolvedMembers = (b.members || []).map(memberId => {
        const u = allUsers.find(user => user.id === memberId);
        return u ? { id: u.id, name: u.name, email: u.email, phone: u.phone || '' } : null;
      }).filter(Boolean);
      return { ...b, resolvedMembers };
    });

    res.json(bandsWithDetails);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener bandas.' });
  }
});

app.get('/api/admin/bands/:id', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const band = await dbGetBandById(req.params.id);
    if (!band) return res.status(404).json({ error: 'Banda no encontrada.' });
    res.json(band);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener banda.' });
  }
});

app.post('/api/admin/bands', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const { name, members, driveLink } = req.body;
    if (!name) return res.status(400).json({ error: 'El nombre de la banda es obligatorio.' });

    const allBands = await dbGetBands();
    if (allBands.some(b => b.name.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: 'Ya existe una banda con ese nombre.' });
    }

    const newId = 'band-' + crypto.randomBytes(8).toString('hex');
    const band = {
      id: newId,
      name,
      members: members || [],
      driveLink: req.user.role === 'admin' ? (driveLink || '') : '',
      createdAt: new Date()
    };

    await dbCreateBand(band);
    res.status(201).json({ success: true, message: 'Banda creada con éxito.', band });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al crear banda.' });
  }
});

app.put('/api/admin/bands/:id', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const { name, members, driveLink } = req.body;
    if (!name) return res.status(400).json({ error: 'El nombre de la banda es obligatorio.' });

    const band = await dbGetBandById(req.params.id);
    if (!band) return res.status(404).json({ error: 'Banda no encontrada.' });

    const allBands = await dbGetBands();
    if (allBands.some(b => b.id !== req.params.id && b.name.toLowerCase() === name.toLowerCase())) {
      return res.status(400).json({ error: 'Ya existe otra banda con ese nombre.' });
    }

    const updatedBand = {
      name,
      members: members || [],
      driveLink: req.user.role === 'admin' ? (driveLink || '') : (band.driveLink || '')
    };

    await dbUpdateBand(req.params.id, updatedBand);
    res.json({ success: true, message: 'Banda actualizada con éxito.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar banda.' });
  }
});

app.delete('/api/admin/bands/:id', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const band = await dbGetBandById(req.params.id);
    if (!band) return res.status(404).json({ error: 'Banda no encontrada.' });
    await dbDeleteBand(req.params.id);
    res.json({ success: true, message: 'Banda eliminada con éxito.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar banda.' });
  }
});

// --- CONTABILIDAD ENDPOINTS ---

app.get('/api/accounting', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const movements = await dbGetAccounting();
    res.json(movements);
  } catch (err) {
    console.error('Error fetching accounting movements:', err);
    res.status(500).json({ error: 'Error al obtener movimientos contables.' });
  }
});

app.post('/api/accounting', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const { item, description, income, expense, date, type } = req.body;
    const effectiveDate = date || getArgentinaDateString();
    if (!item) {
      return res.status(400).json({ error: 'El concepto es obligatorio.' });
    }

    const movement = {
      id: 'acc-' + crypto.randomBytes(8).toString('hex'),
      item,
      description: description || '',
      income: Number(income || 0),
      expense: Number(expense || 0),
      date: effectiveDate,
      type: type || 'Transferencia',
      invoiceId: null,
      createdAt: new Date()
    };

    await dbCreateAccounting(movement);
    res.status(201).json({ success: true, message: 'Movimiento contable registrado con éxito.', movement });
  } catch (err) {
    console.error('Error creating accounting movement:', err);
    res.status(500).json({ error: 'Error al registrar movimiento contable.' });
  }
});

app.get('/api/accounting/excel', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const { month, year } = req.query;
    if (!month || !year) {
      return res.status(400).json({ error: 'Mes y año son requeridos.' });
    }

    const allMovements = await dbGetAccounting();
    const filtered = allMovements.filter(m => {
      const mYear = m.date.slice(0, 4);
      const mMonth = m.date.slice(5, 7);
      return mYear === year && mMonth === month.padStart(2, '0');
    });

    filtered.sort((a, b) => a.date.localeCompare(b.date));

    const excelData = filtered.map(m => ({
      'Item': m.item,
      'Descripción': m.description || '',
      'Fecha': m.date.split('-').reverse().join('/'),
      'Tipo': m.type || 'Libro',
      'Ingreso': Number(m.income || 0),
      'Egreso': Number(m.expense || 0)
    }));

    const isBankType = (t) => t === 'Transferencia' || t === 'Banco';
    const totalIncome = filtered.reduce((acc, curr) => acc + Number(curr.income || 0), 0);
    const totalExpense = filtered
      .filter(curr => isBankType(curr.type))
      .reduce((acc, curr) => acc + Number(curr.expense || 0), 0);
    const balance = totalIncome - totalExpense;

    excelData.push({ 'Item': '', 'Descripción': '', 'Fecha': '', 'Tipo': '', 'Ingreso': '', 'Egreso': '' });
    excelData.push({ 'Item': 'TOTALES', 'Descripción': 'Ingresos totales / Egresos Banco', 'Fecha': '', 'Tipo': '', 'Ingreso': totalIncome, 'Egreso': totalExpense });
    excelData.push({ 'Item': 'BALANCE NETO', 'Descripción': 'Ingresos - Egresos (Banco)', 'Fecha': '', 'Tipo': '', 'Ingreso': balance, 'Egreso': '' });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Libro Diario');
    const buf = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', `attachment; filename="libro_contable_${month.padStart(2, '0')}_${year}.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buf);
  } catch (err) {
    console.error('Error generating Excel:', err);
    res.status(500).json({ error: 'Error al generar libro Excel.' });
  }
});

app.get('/api/accounting/trash', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const trash = await dbGetAccountingTrash();
    res.json(trash);
  } catch (err) {
    console.error('Error fetching accounting trash:', err);
    res.status(500).json({ error: 'Error al obtener la papelera.' });
  }
});

app.post('/api/accounting/restore/:id', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    await dbRestoreAccounting(req.params.id);
    res.json({ success: true, message: 'Movimiento restaurado con éxito.' });
  } catch (err) {
    console.error('Error restoring accounting movement:', err);
    res.status(500).json({ error: 'Error al restaurar el movimiento contable.' });
  }
});

app.get('/api/accounting/:id', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const { id } = req.params;
    if (isPostgres) {
      const result = await pgPool.query('SELECT * FROM accounting WHERE id = $1', [id]);
      if (result.rowCount === 0) return res.status(404).json({ error: 'Movimiento no encontrado.' });
      const m = result.rows[0];
      return res.json({ ...m, type: m.type || 'Libro' });
    }
    const m = accounting.find(x => x.id === id);
    if (!m) return res.status(404).json({ error: 'Movimiento no encontrado.' });
    return res.json({ ...m, type: m.type || 'Libro' });
  } catch (err) {
    console.error('Error fetching accounting movement:', err);
    res.status(500).json({ error: 'Error al obtener movimiento contable.' });
  }
});

app.delete('/api/accounting/:id', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    await dbSoftDeleteAccounting(req.params.id);
    res.json({ success: true, message: 'Movimiento enviado a la papelera (durará 15 días).' });
  } catch (err) {
    console.error('Error deleting accounting movement:', err);
    res.status(500).json({ error: 'Error al eliminar el movimiento contable.' });
  }
});

// --- FACTURAS REALES PARA CLIENTES ---

app.get('/api/invoices', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const list = await dbGetInvoices();
    res.json(list);
  } catch (err) {
    console.error('Error fetching invoices:', err);
    res.status(500).json({ error: 'Error al obtener facturas.' });
  }
});

app.get('/api/invoices/:id', authenticateToken, async (req, res) => {
  try {
    const invoice = await dbGetInvoiceById(req.params.id);
    if (!invoice) return res.status(404).json({ error: 'Factura no encontrada.' });

    const isStaff = req.user.role === 'admin' || req.user.role === 'contabilidad';
    const isClientOwner = invoice.clientEmail && invoice.clientEmail.toLowerCase() === (req.user.email || '').toLowerCase();
    if (!isStaff && !isClientOwner) {
      return res.status(403).json({ error: 'No tienes permisos para ver esta factura.' });
    }

    res.json(invoice);
  } catch (err) {
    console.error('Error fetching invoice:', err);
    res.status(500).json({ error: 'Error al obtener la factura.' });
  }
});

app.post('/api/invoices', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const {
      invoiceType,
      direction,
      date,
      clientName,
      clientEmail,
      clientPhone,
      clientTaxId,
      paymentMethod,
      paymentStatus,
      currency,
      items,
      discount,
      taxRate,
      notes,
      syncToAccounting,
      sendEmailToClient
    } = req.body;

    const normalizedDirection = direction === 'expense' ? 'expense' : 'income';

    if (!clientName || !String(clientName).trim()) {
      return res.status(400).json({ error: 'El nombre del cliente o proveedor es obligatorio.' });
    }

    const parsedItems = Array.isArray(items)
      ? items
          .map(it => {
            const qty = Math.max(1, Number(it.quantity || 1));
            const price = Math.max(0, Number(it.unitPrice || 0));
            return {
              description: String(it.description || '').trim(),
              quantity: qty,
              unitPrice: price,
              subtotal: Number((qty * price).toFixed(2))
            };
          })
          .filter(it => it.description && it.unitPrice > 0)
      : [];

    if (parsedItems.length === 0) {
      return res.status(400).json({ error: 'Agrega al menos un concepto con precio mayor a 0.' });
    }

    const subtotal = Number(parsedItems.reduce((acc, it) => acc + it.subtotal, 0).toFixed(2));
    const discVal = Math.max(0, Math.min(subtotal, Number(discount || 0)));
    const rateVal = Math.max(0, Number(taxRate || 0));
    const taxableBase = Math.max(0, subtotal - discVal);
    const taxAmount = Number(((taxableBase * rateVal) / 100).toFixed(2));
    const total = Number((taxableBase + taxAmount).toFixed(2));

    const invoiceNumber = await dbGetNextInvoiceNumber();
    const effectiveDate = date || getArgentinaDateString();
    const invoiceId = 'inv-' + crypto.randomBytes(8).toString('hex');

    let accountingId = null;
    if (syncToAccounting !== false) {
      accountingId = 'acc-' + crypto.randomBytes(8).toString('hex');
      const itemsSummary = parsedItems.map(it => `${it.description} (x${it.quantity})`).join(', ');
      await dbCreateAccounting({
        id: accountingId,
        item: `${invoiceNumber} — ${clientName.trim()}`,
        description: `${invoiceType || 'Factura C'} (${normalizedDirection === 'expense' ? 'Egreso' : 'Ingreso'}) • ${paymentMethod || 'Transferencia Bancaria'} • ${itemsSummary}`,
        income: normalizedDirection === 'income' ? total : 0,
        expense: normalizedDirection === 'expense' ? total : 0,
        date: effectiveDate,
        type: 'Factura',
        invoiceId,
        createdAt: new Date()
      });
    }

    const newInvoice = {
      id: invoiceId,
      invoiceNumber,
      invoiceType: invoiceType || 'Factura C',
      direction: normalizedDirection,
      date: effectiveDate,
      clientName: clientName.trim(),
      clientEmail: (clientEmail || '').trim(),
      clientPhone: (clientPhone || '').trim(),
      clientTaxId: (clientTaxId || '').trim(),
      paymentMethod: paymentMethod || 'Transferencia Bancaria',
      paymentStatus: paymentStatus || 'Pagado',
      currency: currency || 'ARS',
      items: parsedItems,
      subtotal,
      discount: discVal,
      taxRate: rateVal,
      taxAmount,
      total,
      notes: (notes || '').trim(),
      accountingId,
      createdBy: req.user.id,
      createdAt: new Date()
    };

    await dbCreateInvoice(newInvoice);

    let emailSent = false;
    if (sendEmailToClient && newInvoice.clientEmail) {
      const baseUrl = `${req.protocol}://${req.get('host')}`;
      await sendEmail({
        to: newInvoice.clientEmail,
        subject: `${newInvoice.invoiceType} ${newInvoice.invoiceNumber} — Birraverde Studio`,
        html: buildInvoiceEmailHtml(newInvoice, baseUrl)
      });
      emailSent = true;
    }

    res.status(201).json({
      success: true,
      message: `Factura ${invoiceNumber} emitida con éxito.${emailSent ? ' Enviada al correo del cliente.' : ''}`,
      invoice: newInvoice
    });
  } catch (err) {
    console.error('Error creating invoice:', err);
    res.status(500).json({ error: 'Error al emitir la factura.' });
  }
});

app.post('/api/invoices/:id/send-email', authenticateToken, requireRole(['admin', 'contabilidad']), async (req, res) => {
  try {
    const invoice = await dbGetInvoiceById(req.params.id);
    if (!invoice) return res.status(404).json({ error: 'Factura no encontrada.' });

    const targetEmail = (req.body?.email || invoice.clientEmail || '').trim();
    if (!targetEmail) {
      return res.status(400).json({ error: 'Esta factura no tiene correo de cliente asignado.' });
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const result = await sendEmail({
      to: targetEmail,
      subject: `${invoice.invoiceType} ${invoice.invoiceNumber} — Birraverde Studio`,
      html: buildInvoiceEmailHtml(invoice, baseUrl)
    });

    if (result?.error) {
      return res.status(500).json({ error: 'No se pudo enviar el correo. Verifica la configuración de Resend.' });
    }

    res.json({
      success: true,
      message: result?.simulated
        ? `Correo preparado para ${targetEmail} (modo local sin API key).`
        : `Factura ${invoice.invoiceNumber} enviada a ${targetEmail}.`
    });
  } catch (err) {
    console.error('Error sending invoice email:', err);
    res.status(500).json({ error: 'Error al enviar la factura por correo.' });
  }
});

app.delete('/api/invoices/:id', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const ok = await dbDeleteInvoice(req.params.id);
    if (!ok) return res.status(404).json({ error: 'Factura no encontrada.' });
    res.json({ success: true, message: 'Factura eliminada con éxito.' });
  } catch (err) {
    console.error('Error deleting invoice:', err);
    res.status(500).json({ error: 'Error al eliminar factura.' });
  }
});

// --- GOOGLE DRIVE UPLOAD BRIDGE ---

app.post('/api/upload-drive', authenticateToken, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No se cargó ningún archivo.' });
    }

    const allBands = await dbGetBands();
    const userBand = allBands.find(b => (b.members || []).includes(req.user.id));

    if (!userBand) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'No perteneces a ninguna banda registrada.' });
    }

    if (!userBand.driveLink) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'Tu banda aún no tiene vinculada una carpeta de Google Drive. Solicita al administrador que configure el enlace.' });
    }

    const match = userBand.driveLink.match(/\/folders\/([a-zA-Z0-9-_]+)/);
    const folderId = match ? match[1] : null;

    if (!folderId) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: 'El enlace de Google Drive de tu banda es inválido. Solicita al administrador que lo corrija.' });
    }

    let fileContentBase64 = fs.readFileSync(req.file.path, 'base64');
    if (fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
    }

    const scriptURL = process.env.GOOGLE_SCRIPT_URL || 'https://script.google.com/macros/s/AKfycbzOiS6qNNUCsUOlFdPWkOhndnIyWMb7izoVvUJScw-U-1QX0irbPnUxhSultjyfZvWu/exec';
    console.log(`[DRIVE UPLOAD] Uploading file ${req.file.originalname} (${req.file.size} bytes) for band ${userBand.name}...`);

    const payload = JSON.stringify({
      token: 'BIRRAVERDE_2024_SECURE',
      action: 'upload',
      folderId,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      fileContent: fileContentBase64
    });
    fileContentBase64 = null;

    const scriptRes = await fetch(scriptURL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: payload
    });

    if (scriptRes.ok) {
      const data = await scriptRes.json();
      if (data.error) {
        return res.status(500).json({ error: `Error en Google Script: ${data.error}` });
      }
      res.json({ success: true, message: 'Archivo subido a Google Drive con éxito.', url: data.url });
    } else {
      const text = await scriptRes.text();
      res.status(500).json({ error: `Error de conexión con Google Script: ${text}` });
    }
  } catch (err) {
    console.error('Error al subir archivo a Drive:', err);
    if (req.file && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
    }
    res.status(500).json({ error: 'Error interno del servidor al subir a Google Drive.' });
  }
});

// Fallback SPA / Multi-page routing
app.use((req, res) => {
  let requestedPath = req.path;
  if (requestedPath.endsWith('/')) {
    requestedPath += 'index.html';
  } else if (!requestedPath.includes('.') && !requestedPath.startsWith('/api/')) {
    const dirIndex = join(__dirname, 'dist', requestedPath, 'index.html');
    if (fs.existsSync(dirIndex)) {
      return res.sendFile(dirIndex);
    }
    requestedPath += '.html';
  }
  const filePath = join(__dirname, 'dist', requestedPath);
  res.sendFile(filePath, (err) => {
    if (err) res.sendFile(join(__dirname, 'dist', 'index.html'));
  });
});

const server = app.listen(PORT, () => {
  console.log(`🟢 Server on port ${PORT}`);
});

server.timeout = 600000;
server.headersTimeout = 610000;
server.requestTimeout = 600000;
server.keepAliveTimeout = 60000;
