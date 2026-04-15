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
  user: {
    id: "uuid-1234",
    fullName: "Steph Gingrich",
    email: "steph@cit.edu",
    phone: "09123456789",
    studentId: "12345678",
    academicProgram: "BSIT",
    yearLevel: "2",
    preferences: {
      appointmentReminders: true,
      emailNotifications: false,
      calendarSync: true
    },
    counselor: {
      name: "Mrs. Sarah Miller",
      id: "c-1",
      avatar: "https://i.pravatar.cc/80?img=1"
    }
  },
  queue: {
    estimatedWait: "24 minutes",
    peopleAhead: 3,
    status: "active",
    counselorName: "DR. SIONEY LINA",
    joinedQueue: false
  },
  upcomingAppointments: [
    {
      id: 1,
      counselorName: "Dr. Lynn",
      avatar: "https://i.pravatar.cc/80?img=5",
      tag: "COUNSELING",
      detail: "Guidance Office • Today, 2:00 PM",
      datetime: new Date().toISOString()
    },
    {
      id: 2,
      counselorName: "Dr. Sioney R. Lina",
      avatar: "https://i.pravatar.cc/80?img=9",
      tag: "ACADEMIC PREP",
      detail: "Virtual (Zoom) • Friday, 10:30 AM",
      datetime: new Date(Date.now() + 86400000).toISOString()
    }
  ],
  availableSlots: [
    { time: "08:30 AM", available: true },
    { time: "09:15 AM", available: true },
    { time: "10:00 AM", available: true },
    { time: "10:45 AM", available: true },
    { time: "11:30 AM", available: false },
    { time: "12:15 PM", available: true }
  ],
  stats: {
    totalSessions: 8,
    completed: 5,
    pending: 3,
    walkinQueue: 3
  }
};

// Login API
app.post('/api/auth/login', async (c) => {
  const body = await c.req.json();
  if (body.email && body.password) {
    return c.json({ success: true, token: "mock-token-abc", userId: mockData.user.id });
  }
  return c.json({ success: false, message: "Invalid credentials" }, 401);
});

// Google Login API
app.post('/api/auth/google', async (c) => {
  const payload = await c.req.json();
  
  // Extract and update user
  if (payload.name) mockData.user.fullName = payload.name;
  if (payload.email) mockData.user.email = payload.email;
  if (payload.picture) mockData.user.avatar = payload.picture;
  if (payload.sub) mockData.user.id = payload.sub;

  return c.json({ success: true, token: "google-mock-token", userId: mockData.user.id });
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

// Join Queue API
app.post('/api/queue/join', (c) => {
  if (!mockData.queue.joinedQueue) {
    mockData.queue.peopleAhead += 1;
    mockData.queue.joinedQueue = true;
  }
  return c.json({ success: true, queue: mockData.queue });
});

// Appointments API
app.get('/api/appointments/available', (c) => {
  const date = c.req.query('date'); // Mock handling
  return c.json({ success: true, date, slots: mockData.availableSlots });
});

app.post('/api/appointments', async (c) => {
  const body = await c.req.json();
  const { counselorName, time, date } = body;
  
  const newAppointment = {
    id: Date.now(),
    counselorName: counselorName || "Dr. Sioney Lina",
    avatar: "https://i.pravatar.cc/80?img=9",
    tag: "ACADEMIC PREP",
    detail: `Guidance Office • ${date || 'Selected Date'} at ${time}`,
    datetime: new Date().toISOString()
  };
  
  mockData.upcomingAppointments.push(newAppointment);
  return c.json({ success: true, appointment: newAppointment });
});

app.delete('/api/appointments/:id', (c) => {
  const id = parseInt(c.req.param('id'), 10);
  mockData.upcomingAppointments = mockData.upcomingAppointments.filter(app => app.id !== id);
  return c.json({ success: true, message: "Appointment deleted" });
});

app.get('/api/admin/dashboard', (c) => {
  return c.json({
    success: true,
    stats: mockData.stats,
    queue: mockData.queue,
    upcomingAppointments: mockData.upcomingAppointments
  });
});

app.post('/api/appointments/call', async (c) => {
  const body = await c.req.json();
  const { sessionId } = body;
  
  let studentEmail = mockData.user.email;
  let message = "It is now your turn for your appointment!";

  if (sessionId) {
    const idx = mockData.upcomingAppointments.findIndex(app => app.id === sessionId);
    if (idx !== -1) {
      const appt = mockData.upcomingAppointments[idx];
      mockData.stats.completed += 1;
      mockData.stats.pending = Math.max(0, mockData.stats.pending - 1);
      message = `Hello! It is your turn for your session: ${appt.detail}.`;
      mockData.upcomingAppointments.splice(idx, 1);
    }
  } else {
    // Calling from walk-in queue
    if (mockData.queue.peopleAhead > 0) {
      mockData.queue.peopleAhead -= 1;
      mockData.stats.completed += 1;
      mockData.stats.walkinQueue = mockData.queue.peopleAhead;
      message = "You have been called from the walk-in queue. Please proceed to the Guidance Office.";
      if (mockData.queue.peopleAhead === 0) {
        mockData.queue.joinedQueue = false;
        mockData.queue.estimatedWait = "0 mins";
      } else {
        mockData.queue.estimatedWait = (mockData.queue.peopleAhead * 8) + " mins";
      }
    }
  }

  // Send Email
  try {
    await transporter.sendMail({
      from: process.env.GMAIL_USER || 'dummy@gmail.com',
      to: studentEmail,
      subject: "Guidance Office - It's your turn!",
      text: message
    });
    console.log(`Email successfully sent to ${studentEmail}`);
  } catch (err) {
    console.error("Failed to send email:", err.message);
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