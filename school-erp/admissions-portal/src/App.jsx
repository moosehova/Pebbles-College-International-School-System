import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'
import ProtectedRoute from './components/ProtectedRoute'
import AppLayout      from './components/AppLayout'

import Login              from './pages/Login'
import Register           from './pages/Register'
import VerifyEmail        from './pages/VerifyEmail'
import ResendVerification from './pages/ResendVerification'
import ForgotPassword     from './pages/ForgotPassword'
import ResetPassword      from './pages/ResetPassword'
import Dashboard          from './pages/Dashboard'
import Applications       from './pages/Applications'
import ApplicationDetail  from './pages/ApplicationDetail'

function RootRedirect() {
  const { user, loading } = useAuth()
  if (loading) return null
  return <Navigate to={user ? '/dashboard' : '/login'} replace />
}

export default function App() {
  return (
    <Routes>
      {/* Public auth routes */}
      <Route path="/login"               element={<Login />} />
      <Route path="/register"            element={<Register />} />
      <Route path="/verify-email"        element={<VerifyEmail />} />
      <Route path="/resend-verification" element={<ResendVerification />} />
      <Route path="/forgot-password"     element={<ForgotPassword />} />
      <Route path="/reset-password"      element={<ResetPassword />} />

      {/* Protected app routes — all rendered inside AppLayout (sidebar + nav) */}
      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route path="/dashboard"             element={<Dashboard />} />
        <Route path="/applications"          element={<Applications />} />
        {/* /applications/new: handled in Phase 2.4 wizard — stub routes here */}
        <Route path="/applications/new"      element={<ApplicationDetail />} />
        <Route path="/applications/:id"      element={<ApplicationDetail />} />
        <Route path="/applications/:id/edit" element={<ApplicationDetail />} />
      </Route>

      {/* Root: redirect based on auth state */}
      <Route path="/" element={<RootRedirect />} />

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
