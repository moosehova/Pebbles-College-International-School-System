import { useEffect, lazy, Suspense } from 'react'
import { Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { SplashScreen } from '@capacitor/splash-screen'
import { AuthProvider, useAuth } from './context/AuthContext'
import { PdfPreviewProvider } from './context/PdfPreviewContext'
import { ConfirmProvider } from './context/ConfirmContext'
import { PermissionsProvider, usePermissions } from './context/PermissionsContext'
import Layout from './components/Shared/Layout'
import UpdateBanner from './components/UpdateBanner'
import ErrorBoundary from './components/Shared/ErrorBoundary'
import PWAInstallPrompt from './components/Shared/PWAInstallPrompt'
// Login/password pages stay eager — they're on the critical path for every
// unauthenticated visit and are tiny. Everything behind a role is lazy-loaded.
import Login from './pages/Login'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import Verify from './pages/Verify'

// After a new Vercel deploy, old JS chunk filenames no longer exist. If a lazy
// import gets a 404/network error, reload once to fetch the updated manifest.
function lazyWithRetry(factory) {
  return lazy(() =>
    factory().catch((err) => {
      const key = 'chunk-reload-' + factory.toString().slice(0, 60)
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1')
        window.location.reload()
        return new Promise(() => {}) // suspend until reload
      }
      throw err // second failure — show error boundary
    })
  )
}

const AdminDashboard = lazyWithRetry(() => import('./pages/Admin/Dashboard'))
const Students = lazyWithRetry(() => import('./pages/Admin/Students'))
const Staff = lazyWithRetry(() => import('./pages/Admin/Staff'))
const IdCards = lazyWithRetry(() => import('./pages/Admin/IdCards'))
const Fees = lazyWithRetry(() => import('./pages/Admin/Fees'))
const Payroll = lazyWithRetry(() => import('./pages/Admin/Payroll'))
const Loans = lazyWithRetry(() => import('./pages/Admin/Loans'))
const Admissions = lazyWithRetry(() => import('./pages/Admin/Admissions'))
const Attendance = lazyWithRetry(() => import('./pages/Admin/Attendance'))
const Grades = lazyWithRetry(() => import('./pages/Admin/Grades'))
const Timetable = lazyWithRetry(() => import('./pages/Admin/Timetable'))
const Notices = lazyWithRetry(() => import('./pages/Admin/Notices'))
const AdminMessages = lazyWithRetry(() => import('./pages/Admin/Messages'))
const WebsiteInbox = lazyWithRetry(() => import('./pages/Admin/WebsiteInbox'))
const Library = lazyWithRetry(() => import('./pages/Admin/Library'))
const Classes = lazyWithRetry(() => import('./pages/Admin/Classes'))
const Promotions = lazyWithRetry(() => import('./pages/Admin/Promotions'))
const Calendar = lazyWithRetry(() => import('./pages/Admin/Calendar'))
const ZraSmartInvoice = lazyWithRetry(() => import('./pages/Admin/ZraSmartInvoice'))
const AuditLog = lazyWithRetry(() => import('./pages/Admin/AuditLog'))
const StaffAttendance = lazyWithRetry(() => import('./pages/Admin/StaffAttendance'))
const TeacherDashboard = lazyWithRetry(() => import('./pages/Teacher/Dashboard'))
const TeacherMyStudents = lazyWithRetry(() => import('./pages/Teacher/MyStudents'))
const TeacherAttendance = lazyWithRetry(() => import('./pages/Teacher/Attendance'))
const TeacherGrades = lazyWithRetry(() => import('./pages/Teacher/Grades'))
const ParentDashboard = lazyWithRetry(() => import('./pages/Parent/Dashboard'))
const ParentGrades = lazyWithRetry(() => import('./pages/Parent/Grades'))
const ParentAttendance = lazyWithRetry(() => import('./pages/Parent/Attendance'))
const ParentFees = lazyWithRetry(() => import('./pages/Parent/Fees'))
const ParentNotices = lazyWithRetry(() => import('./pages/Parent/Notices'))
const StudentDashboard = lazyWithRetry(() => import('./pages/Student/Dashboard'))
const StudentGrades = lazyWithRetry(() => import('./pages/Student/Grades'))
const StudentAttendance = lazyWithRetry(() => import('./pages/Student/Attendance'))
const StudentTimetable = lazyWithRetry(() => import('./pages/Student/Timetable'))
const StudentNotices = lazyWithRetry(() => import('./pages/Student/Notices'))
const Transport = lazyWithRetry(() => import('./pages/Admin/Transport'))
const ParentTransport = lazyWithRetry(() => import('./pages/Parent/Transport'))
const DriverDashboard = lazyWithRetry(() => import('./pages/Driver/Dashboard'))
const StudentProfile = lazyWithRetry(() => import('./pages/Admin/StudentProfile'))
const StaffProfile = lazyWithRetry(() => import('./pages/Admin/StaffProfile'))
const Leave = lazyWithRetry(() => import('./pages/Admin/Leave'))
const TeacherLeave = lazyWithRetry(() => import('./pages/Teacher/Leave'))
const StaffDocuments = lazyWithRetry(() => import('./pages/Admin/StaffDocuments'))
const StaffRecords = lazyWithRetry(() => import('./pages/Admin/StaffRecords'))
const Expenses = lazyWithRetry(() => import('./pages/Admin/Expenses'))
const ChartOfAccounts = lazyWithRetry(() => import('./pages/Admin/ChartOfAccounts'))
const JournalEntries = lazyWithRetry(() => import('./pages/Admin/JournalEntries'))
const IncomeExpenditure = lazyWithRetry(() => import('./pages/Admin/IncomeExpenditure'))
const Reports = lazyWithRetry(() => import('./pages/Admin/Reports'))
const StudentTransport = lazyWithRetry(() => import('./pages/Student/Transport'))
const TeacherHomework = lazyWithRetry(() => import('./pages/Teacher/Homework'))
const StudentHomework = lazyWithRetry(() => import('./pages/Student/Homework'))
const ParentHomework = lazyWithRetry(() => import('./pages/Parent/Homework'))
const ReceptionistDashboard = lazyWithRetry(() => import('./pages/Receptionist/Dashboard'))
const KioskSetup = lazyWithRetry(() => import('./pages/Admin/KioskSetup'))
const KioskPage = lazyWithRetry(() => import('./pages/Kiosk/index'))
const AdminOshc = lazyWithRetry(() => import('./pages/Admin/Oshc'))
const ParentOshc = lazyWithRetry(() => import('./pages/Parent/Oshc'))
const Permissions = lazyWithRetry(() => import('./pages/Admin/Permissions'))
const Roles = lazyWithRetry(() => import('./pages/Admin/Roles'))
const UserManagement = lazyWithRetry(() => import('./pages/Admin/Users'))
const SchoolSettings = lazyWithRetry(() => import('./pages/Admin/SchoolSettings'))
const Maintenance = lazyWithRetry(() => import('./pages/Admin/Maintenance'))
const SystemHealth = lazyWithRetry(() => import('./pages/Admin/SystemHealth'))

// Inner component — needs to live inside BrowserRouter so useLocation works.
// Passes the current pathname as resetKey so the ErrorBoundary clears its
// error state every time the user navigates to a different page.
function AppRoutes() {
  const location = useLocation()
  return (
    <ErrorBoundary resetKey={location.pathname}>
      <Suspense fallback={<div className="loading">Loading...</div>}>
        <AllRoutes />
      </Suspense>
    </ErrorBoundary>
  )
}

function ProtectedRoute({ children, roles }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="loading">Loading...</div>
  if (!user) return <Navigate to="/login" replace />
  // Check both the role slug and base_portal so custom roles (e.g. 'bursar' with
  // base_portal='admin') pass through ProtectedRoute correctly.
  if (roles && !roles.includes(user.role) && !roles.includes(user.base_portal)) {
    return <Navigate to="/" replace />
  }
  return children
}

// Protects a financial route with a fine-grained permission key.
// Renders null while auth or permissions are loading (fail closed — no premature redirect).
function FinanceRoute({ children, perm }) {
  const { user, loading } = useAuth()
  const { canFinance, financialPerms } = usePermissions()
  if (loading) return null
  if (!user) return <Navigate to="/login" replace />
  if (financialPerms === undefined) return null // still loading — wait before deciding
  if (!canFinance(perm)) return <Navigate to="/admin" replace />
  return children
}

const PORTAL_ROUTES = {
  admin: '/admin', super_admin: '/admin', admin_officer: '/admin',
  receptionist: '/receptionist',
  teacher: '/teacher', parent: '/parent', student: '/student',
  driver: '/driver', librarian: '/librarian', finance: '/finance',
}

function HomeRedirect() {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" />
  return <Navigate to={PORTAL_ROUTES[user.base_portal || user.role] || '/admin'} />
}

function AdminOfficerRedirect() {
  const { rest } = useParams()
  return <Navigate to={`/admin/${rest}`} replace />
}

function AllRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/kiosk" element={<KioskPage />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify/:token" element={<Verify />} />
      <Route path="/" element={<HomeRedirect />} />

      {/* Admin & College Manager */}
      <Route path="/admin" element={<ProtectedRoute roles={['admin','super_admin','admin_officer']}><Layout /></ProtectedRoute>}>
        <Route index element={<AdminDashboard />} />
        <Route path="students" element={<Students />} />
        <Route path="students/:id" element={<StudentProfile />} />
        <Route path="staff" element={<Staff />} />
        <Route path="id-cards" element={<IdCards />} />
        <Route path="staff/:id" element={<StaffProfile />} />
        <Route path="fees"               element={<FinanceRoute perm="fees.view"><Fees /></FinanceRoute>} />
        <Route path="payroll"            element={<FinanceRoute perm="payroll.view"><Payroll /></FinanceRoute>} />
        <Route path="loans"              element={<FinanceRoute perm="staff_loans.manage"><Loans /></FinanceRoute>} />
        <Route path="admissions" element={<Admissions />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="grades" element={<Grades />} />
        <Route path="timetable" element={<Timetable />} />
        <Route path="notices" element={<Notices />} />
        <Route path="messages" element={<AdminMessages />} />
        <Route path="website-inbox" element={<WebsiteInbox />} />
        <Route path="library" element={<Library />} />
        <Route path="classes" element={<Classes />} />
        <Route path="promotions" element={<Promotions />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="staff-attendance" element={<StaffAttendance />} />
        <Route path="transport" element={<Transport />} />
        <Route path="leave" element={<Leave />} />
        <Route path="staff-documents" element={<StaffDocuments />} />
        <Route path="staff-records" element={<StaffRecords />} />
        <Route path="expenses"           element={<FinanceRoute perm="reports.financial"><Expenses /></FinanceRoute>} />
        <Route path="chart-of-accounts"  element={<FinanceRoute perm="reports.financial"><ChartOfAccounts /></FinanceRoute>} />
        <Route path="journal-entries"    element={<FinanceRoute perm="reports.financial"><JournalEntries /></FinanceRoute>} />
        <Route path="income-expenditure" element={<FinanceRoute perm="reports.financial"><IncomeExpenditure /></FinanceRoute>} />
        <Route path="zra-smart-invoice"  element={<FinanceRoute perm="reports.financial"><ZraSmartInvoice /></FinanceRoute>} />
        <Route path="kiosk-setup" element={<KioskSetup />} />
        <Route path="oshc" element={<AdminOshc />} />
        <Route path="audit-log" element={<AuditLog />} />
        <Route path="reports" element={<Reports />} />
        <Route path="homework" element={<TeacherHomework />} />
        <Route path="settings/permissions" element={<Permissions />} />
        <Route path="settings/roles" element={<Roles />} />
        <Route path="settings/school" element={<SchoolSettings />} />
        <Route path="maintenance" element={<Maintenance />} />
        <Route path="system-health" element={<SystemHealth />} />
        <Route path="users" element={<UserManagement />} />
      </Route>

      {/* Redirect legacy admin-officer URLs to /admin preserving the subpath */}
      <Route path="/admin-officer/:rest" element={<AdminOfficerRedirect />} />
      <Route path="/admin-officer" element={<Navigate to="/admin" replace />} />

      {/* Teacher */}
      <Route path="/teacher" element={<ProtectedRoute roles={['teacher','admin']}><Layout /></ProtectedRoute>}>
        <Route index element={<TeacherDashboard />} />
        <Route path="my-students" element={<TeacherMyStudents />} />
        <Route path="attendance" element={<TeacherAttendance />} />
        <Route path="grades" element={<TeacherGrades />} />
        <Route path="leave" element={<TeacherLeave />} />
        <Route path="calendar" element={<Calendar />} />
        <Route path="homework" element={<TeacherHomework />} />
      </Route>

      {/* Parent */}
      <Route path="/parent" element={<ProtectedRoute roles={['parent','admin']}><Layout /></ProtectedRoute>}>
        <Route index element={<ParentDashboard />} />
        <Route path="grades" element={<ParentGrades />} />
        <Route path="attendance" element={<ParentAttendance />} />
        <Route path="fees" element={<ParentFees />} />
        <Route path="notices" element={<ParentNotices />} />
        <Route path="transport" element={<ParentTransport />} />
        <Route path="homework" element={<ParentHomework />} />
        <Route path="oshc" element={<ParentOshc />} />
      </Route>

      {/* Librarian */}
      <Route path="/librarian" element={<ProtectedRoute roles={['librarian','admin','super_admin']}><Layout /></ProtectedRoute>}>
        <Route index element={<Library />} />
        <Route path="library" element={<Library />} />
        <Route path="students" element={<Students />} />
        <Route path="students/:id" element={<StudentProfile />} />
      </Route>

      {/* Finance */}
      <Route path="/finance" element={<ProtectedRoute roles={['finance']}><Layout /></ProtectedRoute>}>
        <Route index element={<Navigate to="/finance/fees" replace />} />
        <Route path="fees" element={<Fees />} />
        <Route path="payroll" element={<Payroll />} />
        <Route path="loans" element={<Loans />} />
        <Route path="expenses" element={<Expenses />} />
        <Route path="chart-of-accounts" element={<ChartOfAccounts />} />
        <Route path="journal-entries" element={<JournalEntries />} />
        <Route path="income-expenditure" element={<IncomeExpenditure />} />
        <Route path="zra-smart-invoice" element={<ZraSmartInvoice />} />
        <Route path="reports" element={<Reports />} />
      </Route>

      {/* Receptionist */}
      <Route path="/receptionist" element={<ProtectedRoute roles={['receptionist','admin']}><Layout /></ProtectedRoute>}>
        <Route index element={<ReceptionistDashboard />} />
        <Route path="admissions" element={<Admissions />} />
        <Route path="students" element={<Students />} />
        <Route path="students/:id" element={<StudentProfile />} />
        <Route path="notices" element={<Notices />} />
        <Route path="website-inbox" element={<WebsiteInbox />} />
      </Route>

      {/* Driver */}
      <Route path="/driver" element={<ProtectedRoute roles={['driver']}><Layout /></ProtectedRoute>}>
        <Route index element={<DriverDashboard />} />
      </Route>

      {/* Student */}
      <Route path="/student" element={<ProtectedRoute roles={['student','admin']}><Layout /></ProtectedRoute>}>
        <Route index element={<StudentDashboard />} />
        <Route path="grades" element={<StudentGrades />} />
        <Route path="attendance" element={<StudentAttendance />} />
        <Route path="timetable" element={<StudentTimetable />} />
        <Route path="notices" element={<StudentNotices />} />
        <Route path="transport" element={<StudentTransport />} />
        <Route path="homework" element={<StudentHomework />} />
      </Route>

      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
  )
}

const SPLASH_MIN_VISIBLE_MS = 500

export default function App() {
  // Remove the inline HTML splash (index.html) that covers the screen while the
  // JS bundle loads, and hide the native Capacitor splash on Android builds —
  // only once the real app tree has painted, so there's no blank-white flash.
  // On a fast load the splash's own logo animation can otherwise finish (or not
  // even start rendering) before this runs, so it's enforced to stay up for at
  // least SPLASH_MIN_VISIBLE_MS and always play its fade-out on the way out.
  useEffect(() => {
    const elapsed = Date.now() - (window.__splashStart || Date.now())
    const remaining = Math.max(0, SPLASH_MIN_VISIBLE_MS - elapsed)
    const timer = setTimeout(() => {
      const splash = document.getElementById('app-splash')
      if (splash) {
        splash.classList.add('leaving')
        splash.addEventListener('animationend', () => splash.remove(), { once: true })
      }
      SplashScreen.hide().catch(() => { /* no-op on web */ })
    }, remaining)
    return () => clearTimeout(timer)
  }, [])

  return (
    <AuthProvider>
      <PermissionsProvider>
      <ConfirmProvider>
      <PdfPreviewProvider>
      <Toaster position="top-right" toastOptions={{ duration: 3000 }} />
      <UpdateBanner />
      <PWAInstallPrompt />
      <AppRoutes />
      </PdfPreviewProvider>
      </ConfirmProvider>
      </PermissionsProvider>
    </AuthProvider>
  )
}
