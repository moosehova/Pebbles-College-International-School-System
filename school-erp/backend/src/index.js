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

const seedHolidays   = require('./utils/seedHolidays');
const runMigrations  = require('./utils/runMigrations');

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
  'https://portal.pebbleseducation.com.au',
  'https://crm.pebbleseducation.com.au',
];

// Allow all Vercel preview URLs for this project (e.g. pebbles-college-international-schoo-phi.vercel.app,
// pebbles-college-international-schoo-git-main-user.vercel.app, etc.)
const _vercelPreviewPattern = /^https:\/\/pebbles-college-international-schoo[a-z0-9-]*\.vercel\.app$/;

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
app.use(limiter);

// Parsing & logging
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
if (process.env.NODE_ENV !== 'test') {
  // Admission upload tokens are bearer credentials. Never write them to request logs.
  morgan.token('safe-url', req => {
    const url = req.originalUrl || req.url || '';
    const prefix = '/admission-documents/';
    const start = url.indexOf(prefix);
    if (start < 0) return url;
    const tokenStart = start + prefix.length;
    const slash = url.indexOf('/', tokenStart);
    const query = url.indexOf('?', tokenStart);
    const stops = [slash, query].filter(i => i >= 0);
    const tokenEnd = stops.length ? Math.min(...stops) : url.length;
    const token = url.slice(tokenStart, tokenEnd);
    const isHexToken = token.length === 64 && Array.from(token).every(ch => '0123456789abcdefABCDEF'.includes(ch));
    return isHexToken ? `${url.slice(0, tokenStart)}[redacted]${url.slice(tokenEnd)}` : url;
  });
  app.use(morgan(':method :safe-url :status :res[content-length] - :response-time ms'));
}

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
  runMigrations()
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
  // Serverless cold start: run migrations then seed (non-blocking for Vercel)
  runMigrations().catch(err => console.error('[migrations]', err.message));
  seedHolidays();
}

module.exports = app;
