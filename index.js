const { serve } = require('@hono/node-server');
const { Hono } = require('hono');
const { cors } = require('hono/cors');

require('dotenv').config();
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.GMAIL_USER || 'dummy@gmail.com',
    pass: process.env.GMAIL_PASS || 'dummy-pass'
  }
});

const app = new Hono();

// Enable CORS because Angular is usually on port 4200
app.use('/*', cors({
  origin: '*',
  allowHeaders: ['Content-Type', 'Authorization', 'Accept'],
  allowMethods: ['POST', 'GET', 'OPTIONS', 'DELETE', 'PUT'],
  exposeHeaders: ['Content-Length'],
  maxAge: 600,
  credentials: true,
}));

// In-Memory Data Store Mock
const mockData = {
  user: {},
  queue: {
    estimatedWait: "0 mins",
    peopleAhead: 0,
    status: "idle",
    counselorName: "",
    joinedQueue: false,
    studentEmails: []
  },
  upcomingAppointments: [],
  availableSlots: [
    { time: "08:30 AM", available: true },
    { time: "09:15 AM", available: true },
    { time: "10:00 AM", available: true },
    { time: "10:45 AM", available: true },
    { time: "11:30 AM", available: true },
    { time: "12:15 PM", available: true }
  ],
  stats: {
    totalSessions: 0,
    completed: 0,
    pending: 0,
    walkinQueue: 0
  },
  notifications: []
};

// Login API
app.post('/api/auth/login', async (c) => {
  const body = await c.req.json();
  if (body.email && body.password) {
    return c.json({ success: true, token: "mock-token-abc", userId: mockData.user.id });
  }
  return c.json({ success: false, message: "Invalid credentials" }, 401);
});

const ADMIN_EMAILS = [
  'jorbeta04647@liceo.edu.ph',
  'aencarguez89245@liceo.edu.ph'
];

// Track valid session tokens (token -> userId mapping)
const validTokens = new Set();

// Token validation helper
function getTokenFromHeader(c) {
  const authHeader = c.req.header('Authorization') || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
}

// Verify Token endpoint — used by the login page to check if the stored token is still valid
app.get('/api/auth/verify', (c) => {
  const token = getTokenFromHeader(c);
  if (!token || !validTokens.has(token)) {
    return c.json({ success: false, message: 'Invalid or expired session' }, 401);
  }
  return c.json({ success: true });
});

// Google Login API
app.post('/api/auth/google', async (c) => {
  const payload = await c.req.json();
  
  // Extract and update user
  if (payload.name) mockData.user.fullName = payload.name;
  if (payload.email) {
    mockData.user.email = payload.email;
    
    // Generate a consistent 9-digit ID based on the email (so they don't get a new ID on every login)
    let hash = 0;
    for (let i = 0; i < payload.email.length; i++) {
      hash = Math.imul(31, hash) + payload.email.charCodeAt(i) | 0;
    }
    const consistentId = Math.abs(hash).toString().padStart(9, '1').substring(0, 9);
    // If the email actually starts with 9 digits, use that, else use the consistent hash pseudo-random id
    const numericMatch = payload.email.match(/^(\d{9})/);
    mockData.user.studentId = numericMatch ? numericMatch[1] : consistentId;
  }
  if (payload.picture) mockData.user.avatar = payload.picture;
  if (payload.sub) mockData.user.id = payload.sub;

  const role = ADMIN_EMAILS.includes(payload.email) ? 'admin' : 'student';

  // Generate a unique session token so each login gets a fresh valid token
  const sessionToken = 'google-token-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  validTokens.add(sessionToken);

  return c.json({ success: true, token: sessionToken, userId: mockData.user.id, role });
});

// Profile API
app.get('/api/profile', (c) => {
  return c.json({ success: true, profile: mockData.user });
});

app.put('/api/profile', async (c) => {
  const body = await c.req.json();
  // Update mock data user
  mockData.user = { ...mockData.user, ...body };
  return c.json({ success: true, profile: mockData.user });
});

// Dashboard API
app.get('/api/dashboard', (c) => {
  return c.json({
    success: true,
    data: {
      profile: mockData.user,
      queue: mockData.queue,
      upcomingAppointments: mockData.upcomingAppointments
    }
  });
});

// Notifications API
app.get('/api/notifications', (c) => {
  const user = mockData.user;
  if (!user || !user.email) return c.json({ success: true, notifications: [] });
  
  const userNotifications = mockData.notifications.filter(n => n.email === user.email);
  return c.json({ success: true, notifications: userNotifications });
});

app.delete('/api/notifications', (c) => {
  const user = mockData.user;
  if (user && user.email) {
    mockData.notifications = mockData.notifications.filter(n => n.email !== user.email);
  }
  return c.json({ success: true });
});

// Join Queue API
app.post('/api/queue/join', (c) => {
  let alreadyJoined = false;
  if (!mockData.queue.joinedQueue) {
    mockData.queue.peopleAhead += 1;
    mockData.queue.joinedQueue = true;
    
    const user = mockData.user;
    if (user && user.email) {
      if (!mockData.queue.studentEmails.includes(user.email)) {
        mockData.queue.studentEmails.push(user.email);
      }
    }
    if (user && user.email) {
      const emailBody = `Hello ${user.fullName || 'Student'},\n\nYou have successfully joined the walk-in queue.\nQueue Number: ${mockData.queue.peopleAhead}\nPeople Ahead of You: ${mockData.queue.peopleAhead - 1}\nEstimated Wait: ${mockData.queue.estimatedWait}\n\nPlease wait for further notifications when it is your turn.`;
      transporter.sendMail({
        from: process.env.GMAIL_USER || 'dummy@gmail.com',
        to: user.email,
        subject: "Guidance Office - Walk-in Queue Joined",
        text: emailBody
      }).catch(err => console.error('Email error:', err.message));
    }
  } else {
    alreadyJoined = true;
  }

  const entry = mockData.queue.joinedQueue ? { queueNumber: mockData.queue.peopleAhead } : null;
  return c.json({ success: true, queue: mockData.queue, entry, alreadyJoined });
});

app.post('/api/queue/withdraw', (c) => {
  if (mockData.queue.joinedQueue) {
    if (mockData.queue.peopleAhead > 0) {
      mockData.queue.peopleAhead -= 1;
    }
    mockData.queue.joinedQueue = false;
    
    const user = mockData.user;
    if (user && user.email) {
      mockData.queue.studentEmails = mockData.queue.studentEmails.filter(e => e !== user.email);
    }
  }
  return c.json({ success: true, queue: mockData.queue });
});

app.get('/api/queue/my-entry', (c) => {
  if (mockData.queue.joinedQueue) {
    return c.json({ success: true, entry: { queueNumber: mockData.queue.peopleAhead } });
  }
  return c.json({ success: true, entry: null });
});

// Counselors API
app.get('/api/counselors', (c) => {
  const allCounselors = [
    { id: '1', name: 'Dr. Julian Orbeta', email: 'jorbeta04647@liceo.edu.ph', role: 'Career Counseling', avatar: 'https://i.pravatar.cc/80?img=11', isOnline: true },
    { id: '2', name: 'Dr. Anna Encarguez', email: 'aencarguez89245@liceo.edu.ph', role: 'Personal Counseling', avatar: 'https://i.pravatar.cc/80?img=5', isOnline: true },
    { id: '3', name: 'Dr. Offline Admin', email: 'offline@liceo.edu.ph', role: 'Academic Guidance', avatar: 'https://i.pravatar.cc/80?img=9', isOnline: false }
  ];

  if (mockData.user && mockData.user.email) {
     const match = allCounselors.find(c => c.email === mockData.user.email);
     if (match) {
         // Deliberately not overwriting match.name so it stays "Dr. Julian Orbeta"
         match.avatar = mockData.user.avatar || match.avatar;
     } else if (ADMIN_EMAILS.includes(mockData.user.email)) {
         allCounselors.push({
             id: mockData.user.id || 'admin-auto',
             name: mockData.user.fullName || 'Admin',
             email: mockData.user.email,
             role: 'Guidance Counselor',
             avatar: mockData.user.avatar || 'https://i.pravatar.cc/80?img=9',
             isOnline: true
         });
     }
  }
  
  // Filter only those who are admin and online
  const availableCounselors = allCounselors.filter(c => ADMIN_EMAILS.includes(c.email) && c.isOnline);
  
  return c.json({ success: true, counselors: availableCounselors });
});

// Appointments API
app.get('/api/appointments/available', (c) => {
  const date = c.req.query('date'); // Mock handling
  return c.json({ success: true, date, slots: mockData.availableSlots });
});

app.post('/api/appointments', async (c) => {
  const body = await c.req.json();
  const { counselorName, time, date, avatar } = body;
  
  const idValue = Date.now();
  const queueNumber = idValue.toString().slice(-4);

  const newAppointment = {
    id: idValue,
    queueNumber: queueNumber,
    status: 'pending',
    studentName: mockData.user?.fullName || 'Student User',
    studentEmail: mockData.user?.email || null,
    studentAvatar: mockData.user?.avatar || 'https://i.pravatar.cc/80?img=12',
    counselorName: counselorName || "Dr. Sioney Lina",
    avatar: avatar || "https://i.pravatar.cc/80?img=9",
    tag: "ACADEMIC PREP",
    detail: `Guidance Office • ${date || 'Selected Date'} at ${time}`,
    datetime: new Date().toISOString()
  };
  
  mockData.upcomingAppointments.push(newAppointment);

  const user = mockData.user;
  if (user && user.email) {
    const htmlBody = `
      <div style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
        <h2 style="color: #2c3e50;">Booking Confirmed!</h2>
        <p>Hello <b>${user.fullName || 'Student'}</b>,</p>
        <p>You have successfully booked an appointment. Here are your details:</p>
        <div style="background-color: white; padding: 15px; border-radius: 5px; border-left: 5px solid #e74c3c; margin: 15px 0;">
          <p style="margin: 5px 0;"><strong>Details:</strong> ${newAppointment.detail}</p>
          <p style="margin: 5px 0;"><strong>Counselor:</strong> ${newAppointment.counselorName}</p>
          <hr style="border: none; border-top: 1px solid #eee; margin: 15px 0;">
          <h3 style="margin: 5px 0; color: #e74c3c;">Your Queue Number: ${queueNumber}</h3>
        </div>
        <p>Please present this number at the Guidance Office at your scheduled time.</p>
      </div>
    `;
    
    transporter.sendMail({
      from: process.env.GMAIL_USER || 'dummy@gmail.com',
      to: user.email,
      subject: "Guidance Office - Appointment Confirmed (Queue: " + queueNumber + ")",
      html: htmlBody
    }).catch(err => console.error('Email error:', err.message));
  }

  return c.json({ success: true, appointment: newAppointment });
});

app.delete('/api/appointments/:id', (c) => {
  const id = parseInt(c.req.param('id'), 10);
  mockData.upcomingAppointments = mockData.upcomingAppointments.filter(app => app.id !== id);
  return c.json({ success: true, message: "Appointment deleted" });
});

// ── Update Appointment Status (Admin) ── must be before /:id ──────────────────
app.put('/api/appointments/:id/status', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const body = await c.req.json();
    const { status } = body;
    const validStatuses = ['pending', 'serving', 'completed', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return c.json({ success: false, message: 'Invalid status value' }, 400);
    }
    const appt = mockData.upcomingAppointments.find(a => a.id === id);
    if (!appt) return c.json({ success: false, message: 'Appointment not found' }, 404);
    appt.status = status;

    // Send email notification when status changes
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

// ── Reschedule Appointment ────────────────────────────────────────────────────
app.put('/api/appointments/:id', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const body = await c.req.json();
    const { time, date } = body;
    const appt = mockData.upcomingAppointments.find(a => a.id === id);
    if (!appt) return c.json({ success: false, message: 'Appointment not found' }, 404);
    appt.detail = `Guidance Office • ${date || 'Selected Date'} at ${time}`;
    appt.datetime = new Date().toISOString();
    return c.json({ success: true, message: 'Appointment rescheduled' });
  } catch (err) {
    console.error('PUT /api/appointments/:id error:', err);
    return c.json({ success: false, message: 'Server error' }, 500);
  }
});

app.get('/api/admin/dashboard', (c) => {
  // Compute live status counts from in-memory appointments
  const counts = { pending: 0, serving: 0, completed: 0, cancelled: 0 };
  mockData.upcomingAppointments.forEach(a => {
    const s = a.status || 'pending';
    if (counts[s] !== undefined) counts[s]++;
  });
  return c.json({
    success: true,
    stats: {
      totalSessions: counts.pending + counts.serving + mockData.queue.peopleAhead,
      completed:   counts.completed,
      pending:     counts.pending,
      serving:     counts.serving,
      cancelled:   counts.cancelled,
      walkinQueue: mockData.queue.peopleAhead
    },
    queue: mockData.queue,
    upcomingAppointments: mockData.upcomingAppointments
  });
});

app.post('/api/appointments/call', async (c) => {
  const body = await c.req.json();
  const { sessionId } = body;
  
  let studentEmail = null;
  let message = "It is now your turn for your appointment!";

  if (sessionId) {
    const idx = mockData.upcomingAppointments.findIndex(app => app.id === sessionId);
    if (idx !== -1) {
      const appt = mockData.upcomingAppointments[idx];
      mockData.stats.completed += 1;
      mockData.stats.pending = Math.max(0, mockData.stats.pending - 1);
      message = `Hello ${appt.studentName || 'Student'}! It is your turn for your session (${appt.detail}). Please proceed to the Guidance Office.`;
      studentEmail = appt.studentEmail;
      mockData.upcomingAppointments.splice(idx, 1);
    }
  } else {
    // Calling from walk-in queue
    if (mockData.queue.peopleAhead > 0) {
      mockData.queue.peopleAhead -= 1;
      mockData.stats.completed += 1;
      mockData.stats.walkinQueue = mockData.queue.peopleAhead;
      message = "You have been called from the walk-in queue. Please proceed to the Guidance Office.";
      
      if (mockData.queue.studentEmails && mockData.queue.studentEmails.length > 0) {
        studentEmail = mockData.queue.studentEmails.shift();
      }

      if (mockData.queue.peopleAhead === 0) {
        mockData.queue.joinedQueue = false;
        mockData.queue.estimatedWait = "0 mins";
      } else {
        mockData.queue.estimatedWait = (mockData.queue.peopleAhead * 8) + " mins";
      }
    }
  }

  // Send Email & App Notification
  if (studentEmail) {
    mockData.notifications.push({
      email: studentEmail,
      message: message,
      timestamp: new Date().toISOString()
    });

    try {
      const htmlBody = `
        <div style="font-family: Arial, sans-serif; background-color: #f9f9f9; padding: 20px; border-radius: 8px;">
          <h2 style="color: #2c3e50;">It's your turn!</h2>
          <p>${message}</p>
          <div style="background-color: white; padding: 15px; border-radius: 5px; border-left: 5px solid #27ae60; margin: 15px 0;">
            <h3 style="margin: 5px 0; color: #27ae60;">Go to the Guidance Office now.</h3>
          </div>
        </div>
      `;

      await transporter.sendMail({
        from: process.env.GMAIL_USER || 'dummy@gmail.com',
        to: studentEmail,
        subject: "Guidance Office - It's your turn!",
        html: htmlBody
      });
      console.log(`Email successfully sent to ${studentEmail}`);
    } catch (err) {
      console.error("Failed to send email:", err.message);
    }
  } else {
    console.log("No student email attached for this call.");
  }

  return c.json({ 
    success: true, 
    stats: mockData.stats, 
    queue: mockData.queue, 
    upcomingAppointments: mockData.upcomingAppointments 
  });
});

serve(app, (info) => {
  console.log(`Server running on http://localhost:${info.port}`);
});