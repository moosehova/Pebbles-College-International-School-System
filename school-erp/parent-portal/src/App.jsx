import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import UpdateBanner from './components/UpdateBanner'
import Login from './pages/Login'
import ForgotPassword from './pages/ForgotPassword'
import ResetPassword from './pages/ResetPassword'
import Layout from './components/Layout'
import AdmissionDocuments from './pages/AdmissionDocuments'

// Parent pages
import ParentDashboard from './pages/parent/Dashboard'
import ParentFees from './pages/parent/Fees'
import ParentChildren from './pages/parent/Children'
import ParentTransport from './pages/parent/Transport'
import ParentMessages from './pages/parent/Messages'
import ParentSettings from './pages/parent/Settings'
import ParentCalendar from './pages/parent/Calendar'
import Notices from './pages/Notices'

// Student pages
import StudentDashboard from './pages/student/Dashboard'
import StudentAttendance from './pages/student/Attendance'
import StudentResults from './pages/student/Results'

function ProtectedRoute({ children, allowedPortals }) {
  const { user, loading } = useAuth()
  if (loading) return <div className="loading">Loading...</div>
  if (!user) return <Navigate to="/login" replace />
  if (!allowedPortals.includes(user.base_portal)) return <Navigate to="/login" replace />
  return children
}

function RootRedirect() {
  const { user, loading } = useAuth()
  if (loading) return <div className="loading">Loading...</div>
  if (!user) return <Navigate to="/login" replace />
  if (user.base_portal === 'parent') return <Navigate to="/parent" replace />
  if (user.base_portal === 'student') return <Navigate to="/student" replace />
  return <Navigate to="/login" replace />
}

export default function App() {
  return (
    <>
    <UpdateBanner />
    <Routes>
      <Route path="/admissions/documents" element={<AdmissionDocuments />} />
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/" element={<RootRedirect />} />

      {/* Parent routes */}
      <Route path="/parent" element={
        <ProtectedRoute allowedPortals={['parent']}>
          <Layout role="parent" />
        </ProtectedRoute>
      }>
        <Route index element={<ParentDashboard />} />
        <Route path="children" element={<ParentChildren />} />
        <Route path="transport" element={<ParentTransport />} />
        <Route path="fees" element={<ParentFees />} />
        <Route path="notices" element={<Notices />} />
        <Route path="messages" element={<ParentMessages />} />
        <Route path="settings" element={<ParentSettings />} />
        <Route path="calendar" element={<ParentCalendar />} />
      </Route>

      {/* Student routes */}
      <Route path="/student" element={
        <ProtectedRoute allowedPortals={['student']}>
          <Layout role="student" />
        </ProtectedRoute>
      }>
        <Route index element={<StudentDashboard />} />
        <Route path="attendance" element={<StudentAttendance />} />
        <Route path="results" element={<StudentResults />} />
        <Route path="notices" element={<Notices />} />
      </Route>

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  )
}
