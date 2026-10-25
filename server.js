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

// --- CONFIGURACIÓN DE RESEND ---
const resendClient = process.env.SENDGRID_API_KEY
  ? new Resend(process.env.SENDGRID_API_KEY)
  : null;

const FROM_EMAIL = 'Birraverde Studio <admin@birraverde.com>';
const ADMIN_EMAIL = 'birraverdefilms@gmail.com';

/**
 * Helper centralizado para enviar correos vía Resend.
 * @param {object} opts - { to, subject, html }
 */
const sendEmail = async ({ to, subject, html }) => {
  if (!resendClient) {
    console.warn('[EMAIL] SENDGRID_API_KEY no configurada. El correo NO fue enviado.');
    console.log(`[EMAIL] (simulado) To: ${to} | Subject: ${subject}`);
    return;
  }

  // Normalizar `to`: si es string con comas, convertir a array limpio
  const normalizeRecipients = (input) => {
    if (Array.isArray(input)) {
      return input.flatMap(e => e.split(',').map(s => s.trim())).filter(Boolean);
    }
    return input.split(',').map(s => s.trim()).filter(Boolean);
  };

  const recipients = normalizeRecipients(to);

  try {
    const { data, error } = await resendClient.emails.send({
      from: FROM_EMAIL,
      to: recipients,
      subject,
      html
    });
    if (error) {
      console.error(`[EMAIL] Error Resend al enviar a ${recipients.join(', ')}:`, error);
    } else {
      console.log(`[EMAIL] Correo enviado vía Resend a ${recipients.join(', ')}. ID: ${data?.id}`);
    }
  } catch (err) {
    console.error(`[EMAIL] Excepción al enviar correo vía Resend a ${recipients.join(', ')}:`, err);
  }
};

/**
 * Crea un evento en Google Calendar vía Apps Script.
 * @param {object} payloadData - Datos del evento (compatibles con scripts nuevos y viejos)
 */
const createCalendarEvent = async (payloadData) => {
  const FALLBACK_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbzOiS6qNNUCsUOlFdPWkOhndnIyWMb7izoVvUJScw-U-1QX0irbPnUxhSultjyfZvWu/exec';
  const scriptURL = process.env.GOOGLE_SCRIPT_URL || FALLBACK_SCRIPT_URL;

  console.log(`[CALENDAR] Intentando crear evento: "${payloadData.title || payloadData.name}" el ${payloadData.date} a las ${payloadData.time}`);
  console.log(`[CALENDAR] Usando URL: ${scriptURL.substring(0, 80)}...`);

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
    if (text === 'OK') {
      console.log(`[CALENDAR] ✅ Evento creado correctamente.`);
    } else {
      console.error(`[CALENDAR] ❌ El script devolvió un error:`, text);
    }
  } catch (err) {
    console.error('[CALENDAR] ❌ Excepción al llamar al Apps Script:', err.message);
  }
};

/**
 * Elimina un evento en Google Calendar vía Apps Script.
 * @param {object} payloadData - Datos para identificar y borrar el evento
 */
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
    if (text.startsWith('DELETED') || text === 'OK') {
      console.log(`[CALENDAR] ✅ Evento borrado correctamente.`);
    } else {
      console.error(`[CALENDAR] ❌ El script devolvió un error al borrar:`, text);
    }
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

// Configurar almacenamiento estático para /uploads y el middleware multer
const UPLOADS_DIR = join(__dirname, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + '-' + file.originalname);
  }
});
const upload = multer({ storage: storage });

const DATA_FILE = join(__dirname, 'bookings.json');
let bookings = [];

if (fs.existsSync(DATA_FILE)) {
  try {
    bookings = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {
    console.error('Error reading bookings file:', e);
  }
}

const saveBookings = () => {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(bookings, null, 2));
  } catch (e) {
    console.error('Error saving bookings file:', e);
  }
};

const MEETINGS_FILE = join(__dirname, 'reuniones.json');
let meetings = [];

if (fs.existsSync(MEETINGS_FILE)) {
  try {
    meetings = JSON.parse(fs.readFileSync(MEETINGS_FILE, 'utf8'));
  } catch (e) {
    console.error('Error reading meetings file:', e);
  }
}

const saveMeetings = () => {
  try {
    fs.writeFileSync(MEETINGS_FILE, JSON.stringify(meetings, null, 2));
  } catch (e) {
    console.error('Error saving meetings file:', e);
  }
};

const USERS_FILE = join(__dirname, 'users.json');
let users = [];

if (fs.existsSync(USERS_FILE)) {
  try {
    users = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  } catch (e) {
    console.error('Error reading users file:', e);
  }
}

const saveUsers = () => {
  try {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
  } catch (e) {
    console.error('Error saving users file:', e);
  }
};

const BANDS_FILE = join(__dirname, 'bands.json');
let bands = [];

if (fs.existsSync(BANDS_FILE)) {
  try {
    bands = JSON.parse(fs.readFileSync(BANDS_FILE, 'utf8'));
  } catch (e) {
    console.error('Error reading bands file:', e);
  }
}

const saveBands = () => {
  try {
    fs.writeFileSync(BANDS_FILE, JSON.stringify(bands, null, 2));
  } catch (e) {
    console.error('Error saving bands file:', e);
  }
};

const ACCOUNTING_FILE = join(__dirname, 'accounting.json');
let accounting = [];

if (fs.existsSync(ACCOUNTING_FILE)) {
  try {
    accounting = JSON.parse(fs.readFileSync(ACCOUNTING_FILE, 'utf8'));
  } catch (e) {
    console.error('Error reading accounting file:', e);
  }
}

const saveAccounting = () => {
  try {
    fs.writeFileSync(ACCOUNTING_FILE, JSON.stringify(accounting, null, 2));
  } catch (e) {
    console.error('Error saving accounting file:', e);
  }
};

// --- CONFIGURACIÓN DE POSTGRESQL ---
const isPostgres = !!process.env.DATABASE_URL;
let pgPool = null;

if (isPostgres) {
  pgPool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
      rejectUnauthorized: false
    }
  });
}

const initDatabase = async () => {
  if (!isPostgres) {
    // Asegurar Super Usuario por defecto en JSON si no se usa Postgres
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
        email VARCHAR(100),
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
      CREATE TABLE IF NOT EXISTS meetings (
        id VARCHAR(100) PRIMARY KEY,
        "hostId" VARCHAR(100),
        "hostName" VARCHAR(100),
        "hostEmail" VARCHAR(100),
        subject VARCHAR(255),
        duration INTEGER,
        date VARCHAR(50),
        time VARCHAR(20),
        notes TEXT,
        "invitedUsers" JSONB,
        files JSONB,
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
        deleted BOOLEAN DEFAULT FALSE,
        deleted_at TIMESTAMP NULL,
        "createdAt" TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Migraciones automáticas (Asegurar que existan nuevas columnas si las tablas ya existían)
    try {
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS "resetPasswordToken" VARCHAR(255)');
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS "resetPasswordExpires" BIGINT');
      await pgPool.query('ALTER TABLE users ADD COLUMN IF NOT EXISTS role VARCHAR(50)');
      
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS "userId" VARCHAR(100)');
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS phone VARCHAR(100)');
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS people INTEGER');
      await pgPool.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS duration INTEGER');
      
      await pgPool.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS "hostId" VARCHAR(100)');
      await pgPool.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS "hostName" VARCHAR(100)');
      await pgPool.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS "hostEmail" VARCHAR(100)');
      await pgPool.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS "invitedUsers" JSONB');
      await pgPool.query('ALTER TABLE meetings ADD COLUMN IF NOT EXISTS files JSONB');
      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS type VARCHAR(50) DEFAULT \'Libro\'');
      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS deleted BOOLEAN DEFAULT FALSE');
      await pgPool.query('ALTER TABLE accounting ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP NULL');
      console.log('✅ PostgreSQL schema migrations verified/applied.');
    } catch (migErr) {
      console.error('⚠️ Warning: Error running schema migrations:', migErr.message);
    }

    console.log('✅ PostgreSQL tables checked/created.');

    const adminEmail = 'birraverdefilms@gmail.com';
    const res = await pgPool.query('SELECT * FROM users WHERE email = $1', [adminEmail]);
    if (res.rowCount === 0) {
      const salt = bcrypt.genSaltSync(10);
      const passwordHash = bcrypt.hashSync('AdminBirra2026!', salt);
      await pgPool.query(`
        INSERT INTO users (id, name, email, password, role, "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6)
      `, ['admin-superuser', 'Super Usuario Admin', adminEmail, passwordHash, 'admin', new Date()]);
      console.log('🔴 Default Admin created in PostgreSQL: birraverdefilms@gmail.com / AdminBirra2026!');
    }
  } catch (err) {
    console.error('❌ Error initializing PostgreSQL database:', err);
  }
};
initDatabase();

// --- STORAGE LAYER HELPERS ---

const dbGetUsers = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM users');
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
      `INSERT INTO users (id, name, email, password, role, "createdAt") 
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [user.id, user.name, user.email, user.password, user.role, user.createdAt || new Date()]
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
  } else {
    const index = bookings.findIndex(b => b.id === id);
    if (index === -1) return false;
    bookings.splice(index, 1);
    saveBookings();
    return true;
  }
};

const dbGetMeetings = async () => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM meetings');
    return res.rows.map(row => ({
      ...row,
      invitedUsers: typeof row.invitedUsers === 'string' ? JSON.parse(row.invitedUsers) : row.invitedUsers,
      files: typeof row.files === 'string' ? JSON.parse(row.files) : row.files
    }));
  }
  return meetings;
};

const dbCreateMeeting = async (meeting) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO meetings (id, "hostId", "hostName", "hostEmail", subject, duration, date, time, notes, "invitedUsers", files, "createdAt") 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        meeting.id, 
        meeting.hostId, 
        meeting.hostName, 
        meeting.hostEmail, 
        meeting.subject, 
        Number(meeting.duration), 
        meeting.date, 
        meeting.time, 
        meeting.notes, 
        JSON.stringify(meeting.invitedUsers), 
        JSON.stringify(meeting.files), 
        meeting.createdAt || new Date()
      ]
    );
  } else {
    meetings.push(meeting);
    saveMeetings();
  }
  return meeting;
};

const dbDeleteMeeting = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('DELETE FROM meetings WHERE id = $1 RETURNING files', [id]);
    return { success: res.rowCount > 0, meeting: res.rows[0] || null };
  } else {
    const index = meetings.findIndex(m => m.id === id);
    if (index === -1) return { success: false, meeting: null };
    const meeting = meetings[index];
    meetings.splice(index, 1);
    saveMeetings();
    return { success: true, meeting };
  }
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

const dbGetMeetingById = async (id) => {
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM meetings WHERE id = $1', [id]);
    if (res.rows[0]) {
      const row = res.rows[0];
      return {
        ...row,
        invitedUsers: typeof row.invitedUsers === 'string' ? JSON.parse(row.invitedUsers) : row.invitedUsers,
        files: typeof row.files === 'string' ? JSON.parse(row.files) : row.files
      };
    }
    return null;
  }
  return meetings.find(m => m.id === id) || null;
};

const dbUpdateMeeting = async (id, meeting) => {
  if (isPostgres) {
    await pgPool.query(
      `UPDATE meetings SET subject = $1, duration = $2, date = $3, time = $4, notes = $5, "invitedUsers" = $6 WHERE id = $7`,
      [meeting.subject, Number(meeting.duration), meeting.date, meeting.time, meeting.notes, JSON.stringify(meeting.invitedUsers), id]
    );
  } else {
    const idx = meetings.findIndex(m => m.id === id);
    if (idx !== -1) {
      meetings[idx] = { ...meetings[idx], ...meeting };
      saveMeetings();
    }
  }
};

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

const dbPurgeExpiredAccountingTrash = async () => {
  try {
    if (isPostgres) {
      await pgPool.query("DELETE FROM accounting WHERE deleted = TRUE AND deleted_at < NOW() - INTERVAL '15 days'");
    } else {
      const fifteenDaysAgo = new Date();
      fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
      const initialLength = accounting.length;
      accounting = accounting.filter(m => !(m.deleted && new Date(m.deleted_at) < fifteenDaysAgo));
      if (accounting.length !== initialLength) {
        saveAccounting();
      }
    }
  } catch (err) {
    console.error('Error purging expired trash:', err);
  }
};

const dbGetAccounting = async () => {
  await dbPurgeExpiredAccountingTrash();
  if (isPostgres) {
    const res = await pgPool.query('SELECT * FROM accounting WHERE deleted IS NOT TRUE ORDER BY date DESC, "createdAt" DESC');
    return res.rows.map(r => ({
      ...r,
      type: r.type || 'Libro'
    }));
  }
  return [...accounting]
    .filter(m => !m.deleted)
    .map(m => ({
      ...m,
      type: m.type || 'Libro'
    })).sort((a, b) => {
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
    return res.rows.map(r => ({
      ...r,
      type: r.type || 'Libro'
    }));
  }
  const fifteenDaysAgo = new Date();
  fifteenDaysAgo.setDate(fifteenDaysAgo.getDate() - 15);
  return [...accounting]
    .filter(m => m.deleted && new Date(m.deleted_at) >= fifteenDaysAgo)
    .map(m => ({
      ...m,
      type: m.type || 'Libro'
    })).sort((a, b) => new Date(b.deleted_at) - new Date(a.deleted_at));
};

const dbCreateAccounting = async (movement) => {
  if (isPostgres) {
    await pgPool.query(
      `INSERT INTO accounting (id, item, description, income, expense, date, type, deleted) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [movement.id, movement.item, movement.description, movement.income || 0, movement.expense || 0, movement.date, movement.type || 'Libro', false]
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
    await pgPool.query(
      'UPDATE accounting SET deleted = TRUE, deleted_at = NOW() WHERE id = $1',
      [id]
    );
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
    await pgPool.query(
      'UPDATE accounting SET deleted = FALSE, deleted_at = NULL WHERE id = $1',
      [id]
    );
  } else {
    const item = accounting.find(m => m.id === id);
    if (item) {
      item.deleted = false;
      item.deleted_at = null;
      saveAccounting();
    }
  }
};

// Middlewares de autenticación y autorización
const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Acceso denegado. Token no proporcionado.' });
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

// Disable caching for HTML files to prevent outdated deployments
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

// Clean URLs middleware: redirect .html pages to extensionless paths
app.use((req, res, next) => {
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

app.get('/api/bookings', async (req, res) => {
  try {
    const allB = await dbGetBookings();
    const allM = await dbGetMeetings();
    const publicBookings = allB.map(b => ({ date: b.date, time: b.time, duration: b.duration }));
    const internalMeetings = allM.map(m => ({ date: m.date, time: m.time, duration: m.duration }));
    res.json([...publicBookings, ...internalMeetings]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error del servidor.' });
  }
});

app.post('/api/booking', async (req, res) => {
  try {
    const { name, email, phone, people, duration, date, time, notes } = req.body;
    
    if (!name || !email || !phone || !duration || !date || !time) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }

    const allB = await dbGetBookings();
    const allM = await dbGetMeetings();

    const isOccupied = allB.some(b => 
      b.date === date && overlaps(b.time, b.duration, time, duration)
    ) || allM.some(m => 
      m.date === date && overlaps(m.time, m.duration, time, duration)
    );

    if (isOccupied) {
      return res.status(409).json({ error: 'Parte del horario seleccionado ya está ocupado.' });
    }

    // Opcionalmente asociar userId si hay token
    let userId = null;
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        userId = decoded.id;
      } catch (e) {
        // Ignorar token no válido
      }
    }

    const newBooking = {
      id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
      userId,
      name,
      email,
      phone,
      people,
      duration,
      date,
      time,
      notes,
      createdAt: new Date()
    };

    await dbCreateBooking(newBooking);

    res.json({ success: true, message: 'Reserva registrada.' });

    (async () => {
      try {
        const [year, month, day] = date.split('-');
        const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
        const formattedDate = `${parseInt(day)} de ${months[parseInt(month) - 1]} ${year}`;

        // DISEÑO BASE PARA AMBOS CORREOS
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
            <p style="margin: 5px 0;">Duracion: <strong>${duration} hora(s)</strong></p>
          </div>`;

        const adminDetails = `
          <p style="color: #00ff41;">¡Nueva reserva recibida!</p>
          <div style="background: #111; padding: 20px; border-radius: 8px; border: 1px solid #333;">
            <p style="margin: 5px 0;">Cliente: <strong>${name}</strong></p>
            <p style="margin: 5px 0;">Email: <strong>${email}</strong></p>
            <p style="margin: 5px 0;">Telefono: <strong>${phone}</strong></p>
            <p style="margin: 5px 0;">Personas: <strong>${people}</strong></p>
            <p style="margin: 5px 0;">Fecha: <strong>${formattedDate}</strong></p>
            <p style="margin: 5px 0;">Hora: <strong>${time}</strong></p>
            <p style="margin: 5px 0;">Notas: ${notes || 'Ninguna'}</p>
          </div>`;

        // Correo al cliente
        await sendEmail({
          to: email,
          subject: 'Reserva Confirmada - Birraverde Studio',
          html: createHtml(name, userDetails)
        });

        // Correo de notificación al administrador
        await sendEmail({
          to: ADMIN_EMAIL,
          subject: `Nueva Reserva: ${name} — ${formattedDate}`,
          html: createHtml('Administrador', adminDetails)
        });

        // Crear evento en Google Calendar
        await createCalendarEvent({
          title: `Reserva Birraverde - ${name}`,
          date,
          time,
          duration: Number(duration),
          description: `Cliente: ${name}\nTel: ${phone}\nPersonas: ${people}\nNotas: ${notes || 'Sin notas'}`,
          guests: email,
          // Compatibilidad con script viejo:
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
    
    // Por seguridad, no indicamos si el correo existe o no, pero solo lo enviamos si existe
    if (!user) {
      return res.json({ success: true, message: 'Si el correo está registrado, recibirás un enlace de recuperación pronto.' });
    }

    // Generar token seguro
    const token = crypto.randomBytes(20).toString('hex');
    const expires = Date.now() + 3600000; // 1 hora
    await dbUpdateUserToken(user.id, token, expires);

    // Enlace de restablecimiento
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

    // Correo de recuperación al usuario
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

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role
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
    // Renovar token para extender la sesión por otros 30 días de forma continua (sliding session)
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
        if (band) {
          bandName = band.name;
        }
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

    // Borrar de Google Calendar asíncronamente
    (async () => {
      try {
        await deleteCalendarEvent({
          title: `Reserva Birraverde - ${booking.name}`,
          date: booking.date,
          time: booking.time,
          duration: Number(booking.duration)
        });
      } catch (calErr) {
        console.error('Error al intentar borrar el evento de la reserva del calendario:', calErr);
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
    
    // Proteger acceso: Solo admins, workers, contabilidad o el cliente dueño de la reserva
    if (req.user.role !== 'admin' && req.user.role !== 'worker' && req.user.role !== 'contabilidad' && booking.userId !== req.user.id && booking.email !== req.user.email) {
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
      if (band) {
        bandName = band.name;
      }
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

// --- RUTAS DE REUNIONES INTERNAS ---

app.get('/api/internal/users', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const allUsers = await dbGetUsers();
    const internalUsers = allUsers
      .filter(u => u.role === 'admin' || u.role === 'worker' || u.role === 'contabilidad')
      .map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role }));
    res.json(internalUsers);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener personal.' });
  }
});

app.post('/api/reunion-interna', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), upload.array('files'), async (req, res) => {
  try {
    const { subject, duration, date, time, notes } = req.body;
    let invitedUsersRaw = req.body.invitedUsers;

    if (!subject || !duration || !date || !time) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }

    let invitedUsers = [];
    if (invitedUsersRaw) {
      try {
        invitedUsers = typeof invitedUsersRaw === 'string' ? JSON.parse(invitedUsersRaw) : invitedUsersRaw;
      } catch (e) {
        invitedUsers = [];
      }
    }

    const allB = await dbGetBookings();
    const allM = await dbGetMeetings();

    const isOccupied = allB.some(b => 
      b.date === date && overlaps(b.time, b.duration, time, duration)
    ) || allM.some(m => 
      m.date === date && overlaps(m.time, m.duration, time, duration)
    );

    if (isOccupied) {
      return res.status(409).json({ error: 'Parte del horario seleccionado ya está ocupado.' });
    }

    const uploadedFiles = (req.files || []).map(f => ({
      filename: f.filename,
      originalname: f.originalname,
      path: `/uploads/${f.filename}`
    }));

    const newMeeting = {
      id: Date.now().toString() + Math.random().toString(36).substring(2, 5),
      hostId: req.user.id,
      hostName: req.user.name,
      hostEmail: req.user.email,
      subject,
      duration,
      date,
      time,
      notes: notes || '',
      invitedUsers,
      files: uploadedFiles,
      createdAt: new Date()
    };

    await dbCreateMeeting(newMeeting);

    res.json({ success: true, message: 'Reunión interna agendada con éxito.' });

    // Envío de correos asíncronos en segundo plano
    (async () => {
      try {
        const [year, month, day] = date.split('-');
        const months = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
        const formattedDate = `${parseInt(day)} de ${months[parseInt(month) - 1]} ${year}`;

        const baseUrl = `${req.protocol}://${req.get('host')}`;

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

        let filesHtml = '';
        if (uploadedFiles.length > 0) {
          filesHtml = `
            <div style="margin-top: 20px; border-top: 1px dashed #333; padding-top: 15px;">
              <p style="margin: 0 0 10px 0; color: #00ff41; font-weight: bold; font-size: 14px;">📂 Archivos Adjuntos para la Reunión:</p>`;
          uploadedFiles.forEach(f => {
            filesHtml += `
              <div style="margin-bottom: 8px;">
                <a href="${baseUrl}/uploads/${f.filename}" target="_blank" style="display: inline-block; background-color: #00ff41; color: #000000; padding: 10px 18px; border-radius: 6px; text-decoration: none; font-weight: bold; font-size: 12px; border: 1px solid #00ff41;">
                  📥 Descargar: ${f.originalname}
                </a>
              </div>`;
          });
          filesHtml += `</div>`;
        }

        const invitedNamesList = invitedUsers.map(u => `<strong>${u.name}</strong> (${u.email})`).join(', ') || 'Ninguno';

        const hostDetails = `
          <p style="color: #ccc;">Has convocado una nueva reunión interna:</p>
          <div style="background: #111; padding: 20px; border-radius: 8px; border: 1px solid #333;">
            <p style="margin: 5px 0;">Asunto: <strong>${subject}</strong></p>
            <p style="margin: 5px 0;">Fecha: <strong>${formattedDate}</strong></p>
            <p style="margin: 5px 0;">Hora: <strong>${time}</strong></p>
            <p style="margin: 5px 0;">Duración: <strong>${duration} hora(s)</strong></p>
            <p style="margin: 5px 0;">Invitados: ${invitedNamesList}</p>
            <p style="margin: 5px 0;">Notas: ${notes || 'Ninguna'}</p>
            ${filesHtml}
          </div>`;

        // 1. Enviar correo al Host/Convocante
        await sendEmail({
          to: req.user.email,
          subject: `Reunión Interna Convocada: ${subject}`,
          html: createHtml(req.user.name, hostDetails)
        });

        // 2. Enviar correo a cada invitado
        for (const guest of invitedUsers) {
          const guestDetails = `
            <p style="color: #ccc;">Has sido invitado a una reunión interna convocada por <strong>${req.user.name}</strong>:</p>
            <div style="background: #111; padding: 20px; border-radius: 8px; border: 1px solid #333;">
              <p style="margin: 5px 0;">Asunto: <strong>${subject}</strong></p>
              <p style="margin: 5px 0;">Fecha: <strong>${formattedDate}</strong></p>
              <p style="margin: 5px 0;">Hora: <strong>${time}</strong></p>
              <p style="margin: 5px 0;">Duración: <strong>${duration} hora(s)</strong></p>
              <p style="margin: 5px 0;">Convocante: <strong>${req.user.name}</strong> (${req.user.email})</p>
              <p style="margin: 5px 0;">Notas del convocante: ${notes || 'Ninguna'}</p>
              ${filesHtml}
            </div>`;

          await sendEmail({
            to: guest.email,
            subject: `Invitación a Reunión Interna: ${subject}`,
            html: createHtml(guest.name, guestDetails)
          });
        }

        // Crear evento en Google Calendar para la reunión interna
        const allGuests = [req.user.email, ...invitedUsers.map(u => u.email)].join(',');
        await createCalendarEvent({
          title: `Reunión Interna: ${subject}`,
          date,
          time,
          duration: Number(duration),
          description: `Convocante: ${req.user.name}\nInvitados: ${invitedNamesList}\nNotas: ${notes || 'Sin notas'}`,
          guests: allGuests,
          // Compatibilidad con script viejo:
          name: req.user.name,
          phone: 'Interno',
          notes: notes || '',
          email: allGuests
        });
      } catch (err) {
        console.error('Error enviando correos/calendario de reunión interna:', err);
      }
    })();

  } catch (error) {
    console.error('Error al agendar reunión interna:', error);
    if (!res.headersSent) res.status(500).json({ error: 'Error del servidor.' });
  }
});

app.get('/api/admin/meetings', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const allMeetings = await dbGetMeetings();
    const allBands = await dbGetBands();
    
    const meetingsWithBands = allMeetings.map(m => {
      let hostBandName = '';
      const hostBand = allBands.find(band => (band.members || []).includes(m.hostId));
      if (hostBand) {
        hostBandName = hostBand.name;
      }
      
      const invitedWithBands = (m.invitedUsers || []).map(invited => {
        let guestBandName = '';
        const guestBand = allBands.find(band => (band.members || []).includes(invited.id));
        if (guestBand) {
          guestBandName = guestBand.name;
        }
        return { ...invited, bandName: guestBandName };
      });
      
      return { 
        ...m, 
        hostBandName, 
        invitedUsers: invitedWithBands 
      };
    });
    
    res.json(meetingsWithBands);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener reuniones.' });
  }
});

app.delete('/api/admin/meetings/:id', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const meetingId = req.params.id;
    const { success, meeting } = await dbDeleteMeeting(meetingId);
    
    if (!success || !meeting) {
      return res.status(404).json({ error: 'Reunión no encontrada.' });
    }

    // Eliminar archivos del disco
    if (meeting.files && meeting.files.length > 0) {
      meeting.files.forEach(f => {
        const filePath = join(UPLOADS_DIR, f.filename);
        if (fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch (err) {
            console.error(`Error deleting file ${filePath}:`, err);
          }
        }
      });
    }

    res.json({ success: true, message: 'Reunión interna eliminada con éxito.' });

    // Borrar de Google Calendar asíncronamente
    (async () => {
      try {
        await deleteCalendarEvent({
          title: `Reunión Interna: ${meeting.subject}`,
          date: meeting.date,
          time: meeting.time,
          duration: Number(meeting.duration)
        });
      } catch (calErr) {
        console.error('Error al intentar borrar el evento de la reunión del calendario:', calErr);
      }
    })();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al eliminar reunión.' });
  }
});

app.get('/api/admin/meetings/:id', authenticateToken, async (req, res) => {
  try {
    const meeting = await dbGetMeetingById(req.params.id);
    if (!meeting) {
      return res.status(404).json({ error: 'Reunión no encontrada.' });
    }
    
    // Proteger acceso: Solo admins, workers, convocante, o invitados
    const isGuest = meeting.invitedUsers && meeting.invitedUsers.some(u => u.email === req.user.email);
    const isHost = meeting.hostEmail === req.user.email || meeting.hostId === req.user.id;
    
    if (req.user.role !== 'admin' && req.user.role !== 'worker' && req.user.role !== 'contabilidad' && !isHost && !isGuest) {
      return res.status(403).json({ error: 'Acceso denegado.' });
    }
    
    const allBands = await dbGetBands();
    let hostBandName = '';
    const hostBand = allBands.find(band => (band.members || []).includes(meeting.hostId));
    if (hostBand) {
      hostBandName = hostBand.name;
    }
    
    const invitedWithBands = (meeting.invitedUsers || []).map(invited => {
      let guestBandName = '';
      const guestBand = allBands.find(band => (band.members || []).includes(invited.id));
      if (guestBand) {
        guestBandName = guestBand.name;
      }
      return { ...invited, bandName: guestBandName };
    });
    
    res.json({
      ...meeting,
      hostBandName,
      invitedUsers: invitedWithBands
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener reunión.' });
  }
});

app.put('/api/admin/meetings/:id', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const { subject, duration, date, time, notes, invitedUsers } = req.body;
    if (!subject || !duration || !date || !time) {
      return res.status(400).json({ error: 'Faltan campos obligatorios.' });
    }
    await dbUpdateMeeting(req.params.id, { subject, duration, date, time, notes, invitedUsers });
    res.json({ success: true, message: 'Reunión actualizada con éxito.' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al actualizar reunión.' });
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
    if (!band) {
      return res.status(404).json({ error: 'Banda no encontrada.' });
    }
    res.json(band);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Error al obtener banda.' });
  }
});

app.post('/api/admin/bands', authenticateToken, requireRole(['admin', 'worker', 'contabilidad']), async (req, res) => {
  try {
    const { name, members, driveLink } = req.body;
    if (!name) {
      return res.status(400).json({ error: 'El nombre de la banda es obligatorio.' });
    }
    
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
    if (!name) {
      return res.status(400).json({ error: 'El nombre de la banda es obligatorio.' });
    }
    
    const band = await dbGetBandById(req.params.id);
    if (!band) {
      return res.status(404).json({ error: 'Banda no encontrada.' });
    }
    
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
    if (!band) {
      return res.status(404).json({ error: 'Banda no encontrada.' });
    }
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
    if (!item || !date) {
      return res.status(400).json({ error: 'El item y la fecha son obligatorios.' });
    }
    
    const movement = {
      id: 'acc-' + crypto.randomBytes(8).toString('hex'),
      item,
      description: description || '',
      income: Number(income || 0),
      expense: Number(expense || 0),
      date, // YYYY-MM-DD
      type: type || 'Libro',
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
    // Filter movements by month and year
    const filtered = allMovements.filter(m => {
      const mYear = m.date.slice(0, 4);
      const mMonth = m.date.slice(5, 7);
      return mYear === year && mMonth === month.padStart(2, '0');
    });
    
    // Sort chronological ascending (oldest first)
    filtered.sort((a, b) => a.date.localeCompare(b.date));
    
    // Format the data for Excel sheet
    const excelData = filtered.map(m => ({
      'Item': m.item,
      'Descripción': m.description || '',
      'Fecha': m.date.split('-').reverse().join('/'), // DD/MM/YYYY
      'Tipo': m.type || 'Libro',
      'Ingreso': Number(m.income || 0),
      'Egreso': Number(m.expense || 0)
    }));
    
    // Add summary calculations
    const totalIncome = filtered.reduce((acc, curr) => acc + Number(curr.income || 0), 0);
    const totalExpense = filtered.reduce((acc, curr) => acc + Number(curr.expense || 0), 0);
    const balance = totalIncome - totalExpense;
    
    // Separator row
    excelData.push({ 'Item': '', 'Descripción': '', 'Fecha': '', 'Tipo': '', 'Ingreso': '', 'Egreso': '' });
    
    excelData.push({
      'Item': 'TOTALES',
      'Descripción': 'Total acumulado',
      'Fecha': '',
      'Tipo': '',
      'Ingreso': totalIncome,
      'Egreso': totalExpense
    });
    
    excelData.push({
      'Item': 'BALANCE NETO',
      'Descripción': 'Ingresos - Egresos',
      'Fecha': '',
      'Tipo': '',
      'Ingreso': balance,
      'Egreso': ''
    });

    const worksheet = XLSX.utils.json_to_sheet(excelData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Libro Diario');
    
    // Write buffer using xlsx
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
    const { id } = req.params;
    await dbRestoreAccounting(id);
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
    } else {
      const m = accounting.find(x => x.id === id);
      if (!m) return res.status(404).json({ error: 'Movimiento no encontrado.' });
      return res.json({ ...m, type: m.type || 'Libro' });
    }
  } catch (err) {
    console.error('Error fetching accounting movement:', err);
    res.status(500).json({ error: 'Error al obtener movimiento contable.' });
  }
});

app.delete('/api/accounting/:id', authenticateToken, requireRole(['admin']), async (req, res) => {
  try {
    const { id } = req.params;
    await dbSoftDeleteAccounting(id);
    res.json({ success: true, message: 'Movimiento enviado a la papelera (durará 15 días).' });
  } catch (err) {
    console.error('Error deleting accounting movement:', err);
    res.status(500).json({ error: 'Error al eliminar el movimiento contable.' });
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
    
    // Read directly to base64 encoding to avoid buffer duplication
    let fileContentBase64 = fs.readFileSync(req.file.path, 'base64');
    
    // Delete local temp file immediately before the slow fetch call to Google Apps Script
    // to free disk storage space early
    if (fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
    }
    
    const scriptURL = process.env.GOOGLE_SCRIPT_URL || 'https://script.google.com/macros/s/AKfycbzOiS6qNNUCsUOlFdPWkOhndnIyWMb7izoVvUJScw-U-1QX0irbPnUxhSultjyfZvWu/exec';
    
    console.log(`[DRIVE UPLOAD] Uploading file ${req.file.originalname} (${req.file.size} bytes) for band ${userBand.name}...`);
    
    // Construct request payload and dereference large strings as early as possible
    const payload = JSON.stringify({
      token: "BIRRAVERDE_2024_SECURE",
      action: "upload",
      folderId: folderId,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      fileContent: fileContentBase64
    });
    fileContentBase64 = null; // Help GC reclaim memory
    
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

app.use((req, res) => {
  let requestedPath = req.path;
  if (requestedPath.endsWith('/')) {
    requestedPath += 'index.html';
  } else if (!requestedPath.includes('.') && !requestedPath.startsWith('/api/')) {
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

// Configure server timeouts for large upload handling (up to 10 minutes)
server.timeout = 600000;
server.headersTimeout = 610000;
server.requestTimeout = 600000;
server.keepAliveTimeout = 60000;
