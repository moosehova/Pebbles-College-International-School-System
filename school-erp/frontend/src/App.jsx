import { useEffect } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { SplashScreen } from '@capacitor/splash-screen'
import { AuthProvider, useAuth } from './context/AuthContext'
import { PdfPreviewProvider } from './context/PdfPreviewContext'
import { ConfirmProvider } from './context/ConfirmContext'
import Layout from './components/Shared/Layout'
import Login from './pages/Login'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import AdminDashboard from './pages/Admin/Dashboard'
import Students from './pages/Admin/Students'
import Staff from './pages/Admin/Staff'
import Fees from './pages/Admin/Fees'
import Payroll from './pages/Admin/Payroll'
import Admissions from './pages/Admin/Admissions'
import Attendance from './pages/Admin/Attendance'
import Grades from './pages/Admin/Grades'
import Timetable from './pages/Admin/Timetable'
import Notices from './pages/Admin/Notices'
import Library from './pages/Admin/Library'
import Classes from './pages/Admin/Classes'
import Promotions from './pages/Admin/Promotions'
import Calendar from './pages/Admin/Calendar'
import ZraSmartInvoice from './pages/Admin/ZraSmartInvoice'
import StaffAttendance from './pages/Admin/StaffAttendance'
import TeacherDashboard from './pages/Teacher/Dashboard'
import TeacherMyStudents from './pages/Teacher/MyStudents'
import TeacherAttendance from './pages/Teacher/Attendance'
import TeacherGrades from './pages/Teacher/Grades'
import ParentDashboard from './pages/Parent/Dashboard'
import ParentGrades from './pages/Parent/Grades'
import ParentAttendance from './pages/Parent/Attendance'
import ParentFees from './pages/Parent/Fees'
import ParentNotices from './pages/Parent/Notices'
import StudentDashboard from './pages/Student/Dashboard'
import StudentGrades from './pages/Student/Grades'
import StudentAttendance from './pages/Student/Attendance'
import StudentTimetable from './pages/Student/Timetable'
import StudentNotices from './pages/Student/Notices'
import Transport from './pages/Admin/Transport'
import ParentTransport from './pages/Parent/Transport'
import DriverDashboard from './pages/Driver/Dashboard'
import StudentProfile from './pages/Admin/StudentProfile'
import StaffProfile from './pages/Admin/StaffProfile'
import Leave from './pages/Admin/Leave'
import TeacherLeave from './pages/Teacher/Leave'
import StaffDocuments from './pages/Admin/StaffDocuments'
import StaffRecords from './pages/Admin/StaffRecords'
import Expenses from './pages/Admin/Expenses'
import ChartOfAccounts from './pages/Admin/ChartOfAccounts'
import JournalEntries from './pages/Admin/JournalEntries'
import IncomeExpenditure from './pages/Admin/IncomeExpenditure'

function ProtectedRoute({ children, roles }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="loading">Loading...</div>
  if (!user) return <Navigate to="/login" replace />
  if (roles && !roles.includes(user.role)) return <Navigate to="/" replace />
  return children
}

function HomeRedirect() {
  const { user } = useAuth()
  if (!user) return <Navigate to="/login" />
  const routes = { admin: '/admin', super_admin: '/admin', teacher: '/teacher', parent: '/parent', student: '/student', driver: '/driver', receptionist: '/receptionist', librarian: '/librarian' }
  return <Navigate to={routes[user.role] || '/login'} />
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
      <ConfirmProvider>
      <PdfPreviewProvider>
      <Toaster position="top-right" toastOptions={{ duration: 3000 }} />
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/" element={<HomeRedirect />} />

        {/* Admin */}
        <Route path="/admin" element={<ProtectedRoute roles={['admin','super_admin']}><Layout /></ProtectedRoute>}>
          <Route index element={<AdminDashboard />} />
          <Route path="students" element={<Students />} />
          <Route path="students/:id" element={<StudentProfile />} />
          <Route path="staff" element={<Staff />} />
          <Route path="staff/:id" element={<StaffProfile />} />
          <Route path="fees" element={<Fees />} />
          <Route path="payroll" element={<Payroll />} />
          <Route path="admissions" element={<Admissions />} />
          <Route path="attendance" element={<Attendance />} />
          <Route path="grades" element={<Grades />} />
          <Route path="timetable" element={<Timetable />} />
          <Route path="notices" element={<Notices />} />
          <Route path="library" element={<Library />} />
          <Route path="classes" element={<Classes />} />
          <Route path="promotions" element={<Promotions />} />
          <Route path="calendar" element={<Calendar />} />
          <Route path="staff-attendance" element={<StaffAttendance />} />
          <Route path="transport" element={<Transport />} />
          <Route path="leave" element={<Leave />} />
          <Route path="staff-documents" element={<StaffDocuments />} />
          <Route path="staff-records" element={<StaffRecords />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="chart-of-accounts" element={<ChartOfAccounts />} />
          <Route path="journal-entries" element={<JournalEntries />} />
          <Route path="income-expenditure" element={<IncomeExpenditure />} />
          <Route path="zra-smart-invoice" element={<ZraSmartInvoice />} />
        </Route>

        {/* Teacher */}
        <Route path="/teacher" element={<ProtectedRoute roles={['teacher','admin']}><Layout /></ProtectedRoute>}>
          <Route index element={<TeacherDashboard />} />
          <Route path="my-students" element={<TeacherMyStudents />} />
          <Route path="attendance" element={<TeacherAttendance />} />
          <Route path="grades" element={<TeacherGrades />} />
          <Route path="leave" element={<TeacherLeave />} />
          <Route path="calendar" element={<Calendar />} />
        </Route>

        {/* Parent */}
        <Route path="/parent" element={<ProtectedRoute roles={['parent','admin']}><Layout /></ProtectedRoute>}>
          <Route index element={<ParentDashboard />} />
          <Route path="grades" element={<ParentGrades />} />
          <Route path="attendance" element={<ParentAttendance />} />
          <Route path="fees" element={<ParentFees />} />
          <Route path="notices" element={<ParentNotices />} />
          <Route path="transport" element={<ParentTransport />} />
        </Route>

        {/* Receptionist */}
        <Route path="/receptionist" element={<ProtectedRoute roles={['receptionist','admin','super_admin']}><Layout /></ProtectedRoute>}>
          <Route index element={<Admissions />} />
          <Route path="admissions" element={<Admissions />} />
          <Route path="notices" element={<Notices />} />
          <Route path="students" element={<Students />} />
          <Route path="students/:id" element={<StudentProfile />} />
        </Route>

        {/* Librarian */}
        <Route path="/librarian" element={<ProtectedRoute roles={['librarian','admin','super_admin']}><Layout /></ProtectedRoute>}>
          <Route index element={<Library />} />
          <Route path="library" element={<Library />} />
          <Route path="students" element={<Students />} />
          <Route path="students/:id" element={<StudentProfile />} />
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
        </Route>

        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
      </PdfPreviewProvider>
      </ConfirmProvider>
    </AuthProvider>
  )
}
