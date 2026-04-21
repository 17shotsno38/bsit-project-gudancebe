import 'dotenv/config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import nodemailer from 'nodemailer';
import db, { generateId } from './db.js';

const app = new Hono();

// ─── CORS ─────────────────────────────────────────────────────────────────────
app.use('/*', cors({
  origin: '*',
  allowHeaders: ['Content-Type', 'Authorization', 'Accept'],
  allowMethods: ['POST', 'GET', 'OPTIONS', 'DELETE', 'PUT'],
  exposeHeaders: ['Content-Length'],
  maxAge: 600,
  // credentials:true would block '*' origin in browsers — we use Bearer tokens, not cookies
}));

// ─── PERFORMANCE MIDDLEWARE (P-1.1) ──────────────────────────────────────────
// Measures every request's response time, logs it, and exposes it via header.
app.use('/*', async (c, next) => {
  const start = Date.now();
  await next();
  const ms = Date.now() - start;
  c.res.headers.set('X-Response-Time', `${ms}ms`);
  console.log(`[${new Date().toISOString()}] ${c.req.method} ${c.req.path} → ${c.res.status} (${ms}ms)`);
});

// ─── EMAIL TRANSPORTER ────────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER || 'dummy@gmail.com',
    pass: process.env.GMAIL_PASS || 'dummy-pass'
  }
});

// ─── HEALTH CHECK ─────────────────────────────────────────────────────────────
app.get('/api/health', async (c) => {
  try {
    const [rows] = await db.query('SELECT 1 AS ok');
    return c.json({ success: true, db: 'connected', server: 'running' });
  } catch (err) {
    return c.json({ success: false, db: 'disconnected', error: err.message }, 503);
  }
});

// ─── AUTH VERIFY ──────────────────────────────────────────────────────────────
app.get('/api/auth/verify', async (c) => {
  try {
    const userId = resolveUserId(c);
    if (!userId) return c.json({ success: false, message: 'Unauthorized' }, 401);
    const [rows] = await db.query('SELECT id, email FROM `User` WHERE id = ?', [userId]);
    if (!rows[0]) return c.json({ success: false, message: 'User not found' }, 401);
    return c.json({ success: true, userId });
  } catch (err) {
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── HELPER: resolve userId ───────────────────────────────────────────────────
// Tokens are stored client-side as "mock-token-<userId>" or "google-token-<userId>".
// The frontend must send: Authorization: Bearer <token>
function resolveUserId(c) {
  const auth = c.req.header('Authorization') || '';
  const token = auth.replace('Bearer ', '').trim();
  if (token.startsWith('google-token-')) return token.replace('google-token-', '');
  if (token.startsWith('mock-token-'))   return token.replace('mock-token-', '');
  // Fallback: return null so the caller can decide what to do
  return null;
}

// Mock Available Slots (can be made DB-driven later)
const availableSlots = [
  { time: '08:30 AM', available: true },
  { time: '09:15 AM', available: true },
  { time: '10:00 AM', available: true },
  { time: '10:45 AM', available: true },
  { time: '11:30 AM', available: false },
  { time: '12:15 PM', available: true }
];

// ─── AUTH ──────────────────────────────────────────────────────────────────────
app.post('/api/auth/login', async (c) => {
  try {
    const body = await c.req.json();
    if (!body.email || !body.password) {
      return c.json({ success: false, message: 'Email and password are required' }, 400);
    }
    const [rows] = await db.query('SELECT * FROM `User` WHERE email = ?', [body.email]);
    const user = rows[0];
    if (user && user.password === body.password) {
      return c.json({ success: true, token: `mock-token-${user.id}`, userId: user.id });
    }
    return c.json({ success: false, message: 'Invalid credentials' }, 401);
  } catch (err) {
    console.error('Login error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

const ADMIN_EMAILS = [
  'jorbeta04647@liceo.edu.ph',
  'aencarguez89245@liceo.edu.ph'
];

app.post('/api/auth/google', async (c) => {
  try {
    const { email, name, picture } = await c.req.json();
    if (!email) return c.json({ success: false, message: 'No email in Google payload' }, 400);

    const [rows] = await db.query('SELECT * FROM `User` WHERE email = ?', [email]);
    let user = rows[0];

    // Determine role based on the exact admin emails
    const role = ADMIN_EMAILS.includes(email) ? 'admin' : 'student';

    if (!user) {
      const id = generateId();
      // Generate exactly 9-digit random number to use as an ID
      const numericMatch = email ? email.match(/^(\d{9})/) : null;
      const random9Digit = Math.floor(100000000 + Math.random() * 900000000).toString();
      const studentId = numericMatch ? numericMatch[1] : random9Digit;
      await db.query(
        'INSERT INTO `User` (id, fullName, email, studentId, avatar, password) VALUES (?, ?, ?, ?, ?, ?)',
        [id, name || email, email, studentId, picture || null, 'google-oauth']
      );
      await db.query('INSERT INTO `Preference` (id, userId) VALUES (?, ?)', [generateId(), id]);
      const [newRows] = await db.query('SELECT * FROM `User` WHERE id = ?', [id]);
      user = newRows[0];
    } else if (picture && user.avatar !== picture) {
      await db.query('UPDATE `User` SET avatar = ? WHERE id = ?', [picture, user.id]);
      user.avatar = picture;
    }

    return c.json({ success: true, token: `google-token-${user.id}`, userId: user.id, role });
  } catch (err) {
    console.error('Google auth error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── PROFILE ───────────────────────────────────────────────────────────────────
app.get('/api/profile', async (c) => {
  try {
    const userId = resolveUserId(c);
    if (!userId) return c.json({ success: false, message: 'Unauthorized' }, 401);

    const [rows] = await db.query('SELECT * FROM `User` WHERE id = ?', [userId]);
    const user = rows[0];
    if (!user) return c.json({ success: false, message: 'User not found' }, 404);

    const [prefRows] = await db.query('SELECT * FROM `Preference` WHERE userId = ?', [user.id]);
    const preferences = prefRows[0] || {};

    let counselor = null;
    if (user.counselorId) {
      const [cRows] = await db.query('SELECT * FROM `Counselor` WHERE id = ?', [user.counselorId]);
      counselor = cRows[0] || null;
    }

    return c.json({
      success: true,
      profile: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || '',
        studentId: user.studentId,
        avatar: user.avatar || '',
        academicProgram: user.academicProgram || '',
        yearLevel: user.yearLevel || '',
        preferences: {
          appointmentReminders: Boolean(preferences.appointmentReminders),
          emailNotifications:   Boolean(preferences.emailNotifications),
          calendarSync:         Boolean(preferences.calendarSync)
        },
        counselor: counselor
          ? { id: counselor.id, name: counselor.name, avatar: counselor.avatar }
          : null
      }
    });
  } catch (err) {
    console.error('GET /api/profile error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

app.put('/api/profile', async (c) => {
  try {
    let userId = resolveUserId(c);
    if (!userId) return c.json({ success: false, message: 'Unauthorized' }, 401);

    const body = await c.req.json();
    await db.query(
      'UPDATE `User` SET fullName=?, email=?, phone=?, academicProgram=?, yearLevel=? WHERE id=?',
      [body.fullName, body.email, body.phone, body.academicProgram, body.yearLevel, userId]
    );

    if (body.preferences) {
      await db.query(
        `INSERT INTO \`Preference\` (id, userId, appointmentReminders, emailNotifications, calendarSync)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           appointmentReminders=VALUES(appointmentReminders),
           emailNotifications=VALUES(emailNotifications),
           calendarSync=VALUES(calendarSync)`,
        [generateId(), userId,
         body.preferences.appointmentReminders,
         body.preferences.emailNotifications,
         body.preferences.calendarSync]
      );
    }

    const [userRows] = await db.query('SELECT * FROM `User` WHERE id=?', [userId]);
    const user = userRows[0];

    const [prefRows] = await db.query('SELECT * FROM `Preference` WHERE userId = ?', [user.id]);
    const preferences = prefRows[0] || {};

    let counselor = null;
    if (user.counselorId) {
      const [cRows] = await db.query('SELECT * FROM `Counselor` WHERE id = ?', [user.counselorId]);
      counselor = cRows[0] || null;
    }

    return c.json({
      success: true,
      profile: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        phone: user.phone || '',
        studentId: user.studentId,
        avatar: user.avatar || '',
        academicProgram: user.academicProgram || '',
        yearLevel: user.yearLevel || '',
        preferences: {
          appointmentReminders: Boolean(preferences.appointmentReminders),
          emailNotifications:   Boolean(preferences.emailNotifications),
          calendarSync:         Boolean(preferences.calendarSync)
        },
        counselor: counselor
          ? { id: counselor.id, name: counselor.name, avatar: counselor.avatar }
          : null
      }
    });
  } catch (err) {
    console.error('PUT /api/profile error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── STUDENT DASHBOARD ─────────────────────────────────────────────────────────
app.get('/api/dashboard', async (c) => {
  try {
    const userId = resolveUserId(c);
    if (!userId) return c.json({ success: false, message: 'Unauthorized' }, 401);

    const [uRows] = await db.query('SELECT * FROM `User` WHERE id = ?', [userId]);
    const user = uRows[0];
    if (!user) return c.json({ success: false, message: 'User not found' }, 404);

    const [queueRows] = await db.query(`
      SELECT q.*, c.name AS counselorName
      FROM Queue q
      LEFT JOIN Counselor c ON q.counselorId = c.id
      LIMIT 1
    `);

    // Only fetch the current user's pending/serving appointments for the upcoming section
    const [appointments] = userId
      ? await db.query(`
          SELECT a.*, c.name AS counselorName, c.avatar
          FROM Appointment a
          LEFT JOIN Counselor c ON a.counselorId = c.id
          WHERE a.userId = ? AND a.status IN ('pending', 'serving')
          ORDER BY a.datetime ASC
        `, [userId])
      : await db.query(`
          SELECT a.*, c.name AS counselorName, c.avatar
          FROM Appointment a
          LEFT JOIN Counselor c ON a.counselorId = c.id
          WHERE a.status IN ('pending', 'serving')
          ORDER BY a.datetime ASC
        `);

    const queue = queueRows[0];
    const formattedQueue = queue ? {
      estimatedWait: queue.estimatedWait,
      peopleAhead:   queue.peopleAhead,
      status:        queue.status,
      counselorName: queue.counselorName,
      joinedQueue:   Boolean(queue.joinedQueue)
    } : null;

    return c.json({ success: true, data: { profile: user, queue: formattedQueue, upcomingAppointments: appointments } });
  } catch (err) {
    console.error('GET /api/dashboard error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── ADMIN DASHBOARD ───────────────────────────────────────────────────────────
app.get('/api/admin/dashboard', async (c) => {
  try {
    const [queueRows] = await db.query(`
      SELECT q.*, c.name AS counselorName
      FROM Queue q
      LEFT JOIN Counselor c ON q.counselorId = c.id
      LIMIT 1
    `);

    // Fetch all appointments with counselor + linked student info
    const [appointments] = await db.query(`
      SELECT a.*, c.name AS counselorName, c.avatar AS counselorAvatar,
             u.fullName AS studentName, u.avatar AS studentAvatar, u.email AS studentEmail
      FROM Appointment a
      LEFT JOIN Counselor c ON a.counselorId = c.id
      LEFT JOIN \`User\` u ON a.userId = u.id
      ORDER BY a.datetime ASC
    `);

    // Real status counts from DB
    const [statusCounts] = await db.query(
      'SELECT status, COUNT(*) AS count FROM `Appointment` GROUP BY status'
    );
    const counts = { pending: 0, serving: 0, completed: 0, cancelled: 0 };
    statusCounts.forEach(row => { counts[row.status] = Number(row.count); });

    const queue = queueRows[0];
    const walkinQ = queue ? queue.peopleAhead : 0;

    return c.json({
      success: true,
      stats: {
        totalSessions: counts.pending + counts.serving + walkinQ,
        completed:     counts.completed,
        pending:       counts.pending,
        serving:       counts.serving,
        cancelled:     counts.cancelled,
        walkinQueue:   walkinQ
      },
      queue: queue ? {
        estimatedWait: queue.estimatedWait,
        peopleAhead:   queue.peopleAhead,
        status:        queue.status,
        counselorName: queue.counselorName,
        joinedQueue:   Boolean(queue.joinedQueue),
        id:            queue.id
      } : { estimatedWait: '0 mins', peopleAhead: 0, status: 'idle', counselorName: '', joinedQueue: false },
      upcomingAppointments: appointments.map(a => ({
        id:            a.id,
        status:        a.status || 'pending',
        tag:           a.tag,
        detail:        a.detail,
        datetime:      a.datetime,
        counselorName: a.counselorName,
        avatar:        a.counselorAvatar,
        studentName:   a.studentName  || 'Student',
        studentAvatar: a.studentAvatar || 'https://i.pravatar.cc/80?img=12',
        studentEmail:  a.studentEmail  || ''
      }))
    });
  } catch (err) {
    console.error('GET /api/admin/dashboard error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

app.get('/api/admin/reports', async (c) => {
  try {
    const [dailyRows] = await db.query(`
      SELECT DATE_FORMAT(datetime, '%b %d') as date, COUNT(*) as count
      FROM Appointment
      GROUP BY DATE_FORMAT(datetime, '%b %d'), DATE(datetime)
      ORDER BY DATE(datetime) ASC
      LIMIT 14
    `);

    const [monthlyRows] = await db.query(`
      SELECT DATE_FORMAT(datetime, '%b') as month, COUNT(*) as count
      FROM Appointment
      GROUP BY DATE_FORMAT(datetime, '%b'), MONTH(datetime)
      ORDER BY MONTH(datetime) ASC
    `);

    return c.json({ success: true, daily: dailyRows, monthly: monthlyRows });
  } catch (err) {
    console.error('GET /api/admin/reports error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── QUEUE ─────────────────────────────────────────────────────────────────────

// GET /api/queue/my-entry — returns the current user's active walk-in entry
app.get('/api/queue/my-entry', async (c) => {
  try {
    const userId = resolveUserId(c);
    if (!userId) return c.json({ success: false, entry: null });

    const [rows] = await db.query(
      `SELECT * FROM WalkInEntry WHERE userId = ? AND status IN ('waiting','serving') ORDER BY joinedAt DESC LIMIT 1`,
      [userId]
    );
    return c.json({ success: true, entry: rows[0] || null });
  } catch (err) {
    console.error('GET /api/queue/my-entry error:', err);
    return c.json({ success: false, entry: null });
  }
});

app.post('/api/queue/join', async (c) => {
  try {
    // Resolve the requesting user
    let userId = resolveUserId(c);
    let user;
    if (userId) {
      const [uRows] = await db.query('SELECT * FROM `User` WHERE id = ?', [userId]);
      user = uRows[0];
    }
    if (!user) {
      const [uRows] = await db.query('SELECT * FROM `User` LIMIT 1');
      user = uRows[0];
      if (user) userId = user.id;
    }

    // Prevent duplicate active entries for the same user
    if (userId) {
      const [existing] = await db.query(
        `SELECT * FROM WalkInEntry WHERE userId = ? AND status IN ('waiting','serving') LIMIT 1`,
        [userId]
      );
      if (existing[0]) {
        return c.json({
          success: true,
          alreadyJoined: true,
          entry: {
            queueNumber: existing[0].queueNumber,
            status:      existing[0].status,
            joinedAt:    existing[0].joinedAt
          }
        });
      }
    }

    // Determine next queue number (max across ALL active entries)
    const [maxRows] = await db.query(
      `SELECT COALESCE(MAX(queueNumber), 0) AS maxNum FROM WalkInEntry WHERE status IN ('waiting','serving')`
    );
    const nextQueueNumber = (maxRows[0]?.maxNum || 0) + 1;

    // Insert a WalkInEntry for this user
    const entryId = generateId();
    await db.query(
      `INSERT INTO WalkInEntry (id, userId, queueNumber, status, joinedAt) VALUES (?, ?, ?, 'waiting', NOW())`,
      [entryId, userId || null, nextQueueNumber]
    );

    // Also update the shared Queue row for the admin dashboard stats
    const [queueRows] = await db.query('SELECT * FROM `Queue` LIMIT 1');
    const currentQueue = queueRows[0];
    if (currentQueue) {
      // estimatedWait: 8 mins per person
      const newWait = `${nextQueueNumber * 8} mins`;
      await db.query(
        'UPDATE `Queue` SET peopleAhead = ?, estimatedWait = ?, joinedQueue = 1 WHERE id = ?',
        [nextQueueNumber, newWait, currentQueue.id]
      );
    }

    // Send email notification
    if (user && user.email && process.env.GMAIL_USER) {
      const emailBody = `Hello ${user.fullName || 'Student'},\n\nYou have successfully joined the walk-in queue.\nYour Queue Number: #${nextQueueNumber}\nPeople Ahead of You: ${nextQueueNumber - 1}\nEstimated Wait: ~${(nextQueueNumber - 1) * 8 || 0} mins\n\nPlease wait for further notifications when it is your turn.`;
      transporter.sendMail({
        from: process.env.GMAIL_USER,
        to: user.email,
        subject: `Guidance Office – Walk-in Queue #${nextQueueNumber}`,
        text: emailBody
      }).catch(err => console.error('Email error:', err.message));
    }

    return c.json({
      success: true,
      entry: {
        queueNumber: nextQueueNumber,
        status:      'waiting',
        joinedAt:    new Date().toISOString()
      },
      queue: currentQueue ? {
        estimatedWait: `${nextQueueNumber * 8} mins`,
        peopleAhead:   nextQueueNumber,
        status:        currentQueue.status,
        joinedQueue:   true
      } : null
    });
  } catch (err) {
    console.error('POST /api/queue/join error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

app.post('/api/queue/withdraw', async (c) => {
  try {
    let userId = resolveUserId(c);
    let user;
    if (userId) {
      const [uRows] = await db.query('SELECT * FROM `User` WHERE id = ?', [userId]);
      user = uRows[0];
    }
    if (!user) {
      const [uRows] = await db.query('SELECT * FROM `User` LIMIT 1');
      user = uRows[0];
      if (user) userId = user.id;
    }

    if (userId) {
      // Mark the user's active entry as withdrawn
      await db.query(
        `UPDATE WalkInEntry SET status = 'withdrawn' WHERE userId = ? AND status IN ('waiting','serving')`,
        [userId]
      );
    }

    // Recalculate peopleAhead from remaining active entries
    const [activeRows] = await db.query(
      `SELECT COUNT(*) AS cnt FROM WalkInEntry WHERE status IN ('waiting','serving')`
    );
    const remaining = activeRows[0]?.cnt || 0;
    const newWait = remaining > 0 ? `${remaining * 8} mins` : '0 mins';

    const [queueRows] = await db.query('SELECT * FROM `Queue` LIMIT 1');
    const currentQueue = queueRows[0];
    if (currentQueue) {
      await db.query(
        'UPDATE `Queue` SET peopleAhead = ?, estimatedWait = ?, joinedQueue = ? WHERE id = ?',
        [remaining, newWait, remaining > 0 ? 1 : 0, currentQueue.id]
      );
    }

    return c.json({
      success: true,
      queue: {
        estimatedWait: newWait,
        peopleAhead:   remaining,
        status:        currentQueue?.status || 'active',
        joinedQueue:   false
      }
    });
  } catch(err) {
    console.error('POST /api/queue/withdraw error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── APPOINTMENTS ──────────────────────────────────────────────────────────────
app.get('/api/appointments/available', (c) => {
  const date = c.req.query('date');
  return c.json({ success: true, date, slots: availableSlots });
});

app.post('/api/appointments', async (c) => {
  try {
    const body = await c.req.json();
    const { counselorName, time, date } = body;

    const [counselors] = await db.query(
      'SELECT * FROM `Counselor` WHERE name LIKE ?',
      [`%${counselorName || 'Sioney Lina'}%`]
    );
    let counselor = counselors[0];
    if (!counselor) {
      const [all] = await db.query('SELECT * FROM `Counselor` LIMIT 1');
      counselor = all[0];
    }
    if (!counselor) return c.json({ success: false, message: 'No counselor found' }, 404);

    const id            = generateId();
    const datetime      = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const detail        = `Guidance Office • ${date || 'Selected Date'} at ${time}`;
    const tag           = 'ACADEMIC PREP';
    const bookingUserId = resolveUserId(c);

    await db.query(
      'INSERT INTO `Appointment` (id, tag, detail, datetime, counselorId, userId, status) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, tag, detail, datetime, counselor.id, bookingUserId, 'pending']
    );

    // Send email notification for appointment booking
    let userId = bookingUserId;
    let user;
    if (userId) {
      const [uRows] = await db.query('SELECT * FROM `User` WHERE id = ?', [userId]);
      user = uRows[0];
    }
    if (!user) {
      const [uRows] = await db.query('SELECT * FROM `User` LIMIT 1');
      user = uRows[0];
    }
    
    const shortId = id.split('-')[0].toUpperCase();
    
    if (user && user.email && process.env.GMAIL_USER) {
      const htmlBody = `
        <div style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
          <h2 style="color: #2c3e50;">Booking Confirmed!</h2>
          <p>Hello <b>${user.fullName || 'Student'}</b>,</p>
          <p>You have successfully booked an appointment. Here are your details:</p>
          <div style="background-color: white; padding: 15px; border-radius: 5px; border-left: 5px solid #e74c3c; margin: 15px 0;">
            <p style="margin: 5px 0;"><strong>Details:</strong> ${detail}</p>
            <p style="margin: 5px 0;"><strong>Counselor:</strong> ${counselor.name}</p>
            <hr style="border: none; border-top: 1px solid #eee; margin: 15px 0;">
            <h3 style="margin: 5px 0; color: #e74c3c;">Your Queue Number: ${shortId}</h3>
          </div>
          <p>Please present this number at the Guidance Office at your scheduled time.</p>
        </div>
      `;
      transporter.sendMail({
        from: process.env.GMAIL_USER,
        to: user.email,
        subject: "Guidance Office - Appointment Confirmed (Queue: " + shortId + ")",
        html: htmlBody
      }).catch(err => console.error('Email error:', err.message));
    }

    return c.json({
      success: true,
      appointment: { id, counselorName: counselor.name, avatar: counselor.avatar, tag, detail, datetime: new Date().toISOString() }
    });
  } catch (err) {
    console.error('POST /api/appointments error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

app.delete('/api/appointments/:id', async (c) => {
  try {
    const id = c.req.param('id');
    await db.query('DELETE FROM `Appointment` WHERE id = ?', [id]);
    return c.json({ success: true, message: 'Appointment deleted' });
  } catch (err) {
    console.error('DELETE /api/appointments/:id error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── UPDATE APPOINTMENT STATUS (Admin) — must come BEFORE /:id ────────────────
app.put('/api/appointments/:id/status', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { status } = body;
    const validStatuses = ['pending', 'serving', 'completed', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return c.json({ success: false, message: 'Invalid status value' }, 400);
    }

    const [appRows] = await db.query(`
      SELECT a.*, u.email AS studentEmail, u.fullName AS studentName
      FROM Appointment a
      LEFT JOIN \`User\` u ON a.userId = u.id
      WHERE a.id = ?
    `, [id]);
    const appt = appRows[0];
    if (!appt) return c.json({ success: false, message: 'Appointment not found' }, 404);

    await db.query('UPDATE `Appointment` SET status = ? WHERE id = ?', [status, id]);

    if (appt.studentEmail && process.env.GMAIL_USER) {
      let subject = '', text = '';
      if (status === 'serving') {
        subject = "Guidance Office – It's your turn!";
        text = `Hello ${appt.studentName || 'Student'},\n\nYou are now being served. Please proceed to the Guidance Office.\n\nAppointment: ${appt.detail}`;
      } else if (status === 'completed') {
        subject = 'Guidance Office – Session Completed';
        text = `Hello ${appt.studentName || 'Student'},\n\nYour guidance session has been completed. Thank you!\n\nAppointment: ${appt.detail}`;
      } else if (status === 'cancelled') {
        subject = 'Guidance Office – Appointment Cancelled';
        text = `Hello ${appt.studentName || 'Student'},\n\nYour appointment has been cancelled.\n\nAppointment: ${appt.detail}`;
      }
      if (subject) {
        transporter.sendMail({ from: process.env.GMAIL_USER, to: appt.studentEmail, subject, text })
          .catch(err => console.error('Email error:', err.message));
      }
    }

    return c.json({ success: true });
  } catch (err) {
    console.error('PUT /api/appointments/:id/status error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── RESCHEDULE APPOINTMENT ────────────────────────────────────────────────────
app.put('/api/appointments/:id', async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();
    const { time, date } = body;

    const datetime = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const detail   = `Guidance Office • ${date || 'Selected Date'} at ${time}`;

    await db.query(
      'UPDATE `Appointment` SET detail = ?, datetime = ? WHERE id = ?',
      [detail, datetime, id]
    );

    return c.json({ success: true, message: 'Appointment rescheduled' });
  } catch (err) {
    console.error('PUT /api/appointments/:id error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});


// ─── CALL STUDENT (Admin) ──────────────────────────────────────────────────────
app.post('/api/appointments/call', async (c) => {
  try {
    const body = await c.req.json();
    const { sessionId } = body;
    let message = "It is now your turn for your appointment!";
    let studentEmail = '';

    if (sessionId) {
      // Set appointment status to 'serving' — preserves history
      const [appRows] = await db.query(`
        SELECT a.*, u.email AS studentEmail, u.fullName AS studentName
        FROM Appointment a
        LEFT JOIN \`User\` u ON a.userId = u.id
        WHERE a.id = ?
      `, [sessionId]);
      const appt = appRows[0];
      if (appt) {
        await db.query('UPDATE `Appointment` SET status = ? WHERE id = ?', ['serving', sessionId]);
        studentEmail = appt.studentEmail || '';
        message = `Hello ${appt.studentName || 'Student'}! It is your turn for: ${appt.detail}. Please proceed to the Guidance Office.`;
      }
    } else {
      // ── Walk-in queue call ──────────────────────────────────────────────────
      // 1. Find the lowest-numbered 'waiting' entry — this is who gets called
      const [nextEntries] = await db.query(`
        SELECT w.*, u.email AS studentEmail, u.fullName AS studentName
        FROM WalkInEntry w
        LEFT JOIN \`User\` u ON w.userId = u.id
        WHERE w.status = 'waiting'
        ORDER BY w.queueNumber ASC
        LIMIT 1
      `);
      const calledEntry = nextEntries[0];

      if (calledEntry) {
        // Mark the called student as 'serving'
        await db.query(
          `UPDATE WalkInEntry SET status = 'serving' WHERE id = ?`,
          [calledEntry.id]
        );
        studentEmail = calledEntry.studentEmail || '';
        message = `Hello ${calledEntry.studentName || 'Student'}! Queue #${calledEntry.queueNumber} — It is your turn. Please proceed to the Guidance Office.`;

        // Recalculate remaining queue stats
        const [activeRows] = await db.query(
          `SELECT COUNT(*) AS cnt FROM WalkInEntry WHERE status IN ('waiting','serving')`
        );
        const remaining = activeRows[0]?.cnt || 0;
        const newWait   = remaining > 0 ? `${remaining * 8} mins` : '0 mins';
        const [queueRows] = await db.query('SELECT * FROM `Queue` LIMIT 1');
        const q = queueRows[0];
        if (q) {
          await db.query(
            'UPDATE `Queue` SET peopleAhead = ?, estimatedWait = ?, joinedQueue = ? WHERE id = ?',
            [remaining, newWait, remaining > 0 ? 1 : 0, q.id]
          );
        }

        // ── F-4.2: Advance "you're next" notification ──────────────────────
        // After calling #N, the student with queueNumber = calledEntry.queueNumber + 1
        // is now next — send them an advance warning email.
        const [nextUpEntries] = await db.query(`
          SELECT w.*, u.email AS nextEmail, u.fullName AS nextName
          FROM WalkInEntry w
          LEFT JOIN \`User\` u ON w.userId = u.id
          WHERE w.status = 'waiting'
          ORDER BY w.queueNumber ASC
          LIMIT 1
        `);
        const nextUp = nextUpEntries[0];
        if (nextUp && nextUp.nextEmail && process.env.GMAIL_USER) {
          transporter.sendMail({
            from:    process.env.GMAIL_USER,
            to:      nextUp.nextEmail,
            subject: `Guidance Office – You're Next! (Queue #${nextUp.queueNumber})`,
            text:    `Hello ${nextUp.nextName || 'Student'},\n\nJust a heads-up — you are next in the walk-in queue!\nYour Queue Number: #${nextUp.queueNumber}\n\nPlease be ready and stay near the Guidance Office. You will be called very soon.\n\n– Guidance Office`
          }).catch(err => console.error('"You\'re next" email error:', err.message));
        }
      }
    }

    if (studentEmail && process.env.GMAIL_USER) {
      transporter.sendMail({
        from:    process.env.GMAIL_USER,
        to:      studentEmail,
        subject: "Guidance Office – It's your turn!",
        text:    message
      }).catch(err => console.error('Email error:', err.message));
    }

    return c.json({ success: true, message });
  } catch (err) {
    console.error('POST /api/appointments/call error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

// ─── START ─────────────────────────────────────────────────────────────────────
serve(app, (info) => {
  console.log(`🚀 Hono API running → http://localhost:${info.port}`);
  console.log(`   Health check   → http://localhost:${info.port}/api/health`);
});