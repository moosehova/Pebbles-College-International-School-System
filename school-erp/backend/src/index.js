require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const studentRoutes = require('./routes/students');
const staffRoutes = require('./routes/staff');
const classRoutes = require('./routes/classes');
const attendanceRoutes = require('./routes/attendance');
const gradesRoutes = require('./routes/grades');
const feesRoutes = require('./routes/fees');
const payrollRoutes = require('./routes/payroll');
const loansRoutes = require('./routes/loans');
const admissionsRoutes = require('./routes/admissions');
const admissionsParentRoutes = require('./routes/admissions-parent');
const admissionsReconciliationRoutes = require('./routes/admissions-reconciliation');
const noticesRoutes = require('./routes/notices');
const dashboardRoutes = require('./routes/dashboard');
const timetableRoutes = require('./routes/timetable');
const libraryRoutes = require('./routes/library');
const uploadRoutes = require('./routes/uploads');
const paymentRoutes = require('./routes/payments');
const staffAttendanceRoutes = require('./routes/staffAttendance');
const transportRoutes = require('./routes/transport');
const hrRoutes = require('./routes/hr');
const accountsRoutes = require('./routes/accounts');
const calendarRoutes = require('./routes/calendar');
const zraRoutes = require('./routes/zra');
const auditRoutes = require('./routes/audit');
const reportsRoutes = require('./routes/reports');
const homeworkRoutes = require('./routes/homework');
const kioskRoutes = require('./routes/kiosk');
const oshcRoutes = require('./routes/oshc');
const permissionsRoutes = require('./routes/permissions');
const rolesRoutes = require('./routes/roles');
const usersRoutes = require('./routes/users');
const settingsRoutes = require('./routes/settings');
const maintenanceRoutes = require('./routes/maintenance');
const publicRoutes = require('./routes/public');
const healthRoutes = require('./routes/health');
const portalRoutes = require('./routes/portal');
const chatRoutes = require('./routes/chat');

const seedHolidays      = require('./utils/seedHolidays');
const startMigrations   = require('./utils/runMigrations');

const app = express();

// Render (and most PaaS hosts) sit behind a reverse proxy — trust its
// X-Forwarded-* headers so secure cookies and rate-limiter IPs work correctly.
app.set('trust proxy', 1);

// Security
app.use(helmet());
// Support multiple allowed origins via comma-separated FRONTEND_URL
// e.g. "https://crm.pebbleseducation.com.au,https://pebbles-college.vercel.app"
const _allowedOrigins = [
  ...(process.env.FRONTEND_URL || 'http://localhost:5173').split(',').map(s => s.trim()).filter(Boolean),
  'https://pebbleseducation.com.au',
  'https://www.pebbleseducation.com.au',
  'https://admissions.pebbleseducation.com.au',
  'https://portal.pebbleseducation.com.au',
  'https://crm.pebbleseducation.com.au',
  // Local dev ports
  'http://localhost:5174',
  'http://localhost:5175',
];

// Allow all Vercel preview URLs for this project (e.g. pebbles-college-international-schoo-phi.vercel.app,
// pebbles-college-international-schoo-git-main-user.vercel.app, etc.)
const _vercelPreviewPattern = /^https:\/\/pebbles-college-international-schoo[a-z0-9-]*\.vercel\.app$/;

// The Admissions Portal is a separate Vercel project. Its origins are approved
// EXACTLY, from configuration — never by hostname pattern, because anyone can
// create a Vercel project with a similar name.
//   ADMISSIONS_URL               stable Admissions Portal URL (its origin is used)
//   ADMISSIONS_PREVIEW_ORIGINS   optional, comma-separated exact origins for
//                                specific preview deployments, only where needed
function _toOrigin(value) {
  try {
    const u = new URL(String(value).trim());
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
    return u.origin;
  } catch { return null; }
}
for (const raw of [process.env.ADMISSIONS_URL, ...(process.env.ADMISSIONS_PREVIEW_ORIGINS || '').split(',')]) {
  const origin = raw && _toOrigin(raw);
  if (origin && !_allowedOrigins.includes(origin)) _allowedOrigins.push(origin);
}

app.use(cors({
  origin: (origin, cb) => {
    // Allow server-to-server requests (no origin), any explicitly listed origin,
    // or any Vercel preview deployment URL for this project.
    if (!origin || _allowedOrigins.includes(origin) || _vercelPreviewPattern.test(origin)) {
      return cb(null, true);
    }
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
}));

// Rate limiting
const limiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 200 });
// Strict limit on real credential endpoints; demo-login has no secrets to brute-force
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: 'Too many login attempts' });

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/register-parent', authLimiter);
app.use('/api/auth/verify-email', authLimiter);
app.use('/api/auth/complete-registration', authLimiter);
app.use('/api/auth/check-verification-token', authLimiter);
app.use('/api/auth/resend-verification', authLimiter);
app.use(limiter);

// Parsing & logging
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev'));

// Lets the frontend ask for PDFs as base64 JSON, so PDF-handling browser
// extensions can't swallow the response body. See the middleware for details.
app.use(require('./middleware/pdfBase64'));

// Health check
app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date() }));

// Uploaded files (photos, etc.)
app.use('/uploads', (req, res, next) => {
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  next();
}, express.static(path.join(__dirname, '..', 'uploads')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/classes', classRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/grades', gradesRoutes);
app.use('/api/fees', feesRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/loans', loansRoutes);
app.use('/api/admissions/my', admissionsParentRoutes); // parent-facing — must be before the staff route
app.use('/api/admissions/reconciliation', admissionsReconciliationRoutes); // must be before /:id staff route
app.use('/api/admissions', admissionsRoutes);
app.use('/api/notices', noticesRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/timetable', timetableRoutes);
app.use('/api/library', libraryRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/staff-attendance', staffAttendanceRoutes);
app.use('/api/transport', transportRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/accounts', accountsRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/zra', zraRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/homework', homeworkRoutes);
app.use('/api/kiosk', kioskRoutes);
app.use('/api/oshc', oshcRoutes);
app.use('/api/permissions', permissionsRoutes);
app.use('/api/roles', rolesRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/health', healthRoutes);
app.use('/api/portal', portalRoutes);
app.use('/api/chat', chatRoutes);

// Public website endpoints — open CORS, no auth
app.options('/api/public/*', (req, res) => res.header('Access-Control-Allow-Origin', '*').header('Access-Control-Allow-Headers', 'Content-Type').sendStatus(200));
app.use('/api/public', (req, res, next) => { res.header('Access-Control-Allow-Origin', '*'); next(); }, publicRoutes);

// 404
app.use((req, res) => res.status(404).json({ error: 'Route not found' }));

// Error handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

const PORT = process.env.PORT || 5000;
if (require.main === module) {
  startMigrations()
    .then(() => {
      app.listen(PORT, () => {
        console.log(`School ERP API running on port ${PORT}`);
        seedHolidays();
      });
    })
    .catch(err => {
      console.error('[startup] Migration failed — aborting:', err.message);
      process.exit(1);
    });
} else {
  // Serverless / test: start migrations non-blocking; test helpers can await
  // the singleton promise via startMigrations() to ensure completion.
  startMigrations().catch(err => console.error('[migrations]', err.message));
  seedHolidays();
}

module.exports = app;
