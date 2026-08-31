import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api from '../utils/api'
import { useAuth } from './AuthContext'

const PermissionsContext = createContext(null)

// Roles that always have full access — permissions system doesn't restrict them
const FULL_ACCESS_ROLES = ['admin', 'super_admin']

export function PermissionsProvider({ children }) {
  const { user } = useAuth()
  // myPerms: null = full access (admin), object = module map for this role
  const [myPerms, setMyPerms] = useState(undefined) // undefined = not yet loaded
  // allPerms: full config for the permissions settings page (admin only)
  const [allPerms, setAllPerms] = useState(null)

  const loadMyPerms = useCallback(async () => {
    if (!user) { setMyPerms(undefined); return }
    if (FULL_ACCESS_ROLES.includes(user.role)) { setMyPerms(null); return }
    try {
      const res = await api.get('/permissions/my')
      setMyPerms(res.data) // null means full access
    } catch {
      setMyPerms(null) // fail open
    }
  }, [user])

  useEffect(() => { loadMyPerms() }, [loadMyPerms])

  const loadAllPerms = useCallback(async () => {
    try {
      const res = await api.get('/permissions')
      setAllPerms(res.data)
    } catch { setAllPerms({}) }
  }, [])

  // canAccess: used by Layout to decide whether to show a nav item
  // module=null means always visible
  const canAccess = useCallback((module) => {
    if (!module) return true
    if (myPerms === null) return true // full access (admin/super_admin or fail-open)
    if (myPerms === undefined) return true // not loaded yet — show optimistically
    return myPerms[module] === true
  }, [myPerms])

  const togglePermission = useCallback(async (role, module, enabled) => {
    await api.patch(`/permissions/${role}/${module}`, { enabled })
    setAllPerms(prev => ({
      ...prev,
      [role]: { ...prev?.[role], [module]: enabled }
    }))
  }, [])

  return (
    <PermissionsContext.Provider value={{ canAccess, allPerms, loadAllPerms, togglePermission }}>
      {children}
    </PermissionsContext.Provider>
  )
}

export function usePermissions() {
  return useContext(PermissionsContext)
}
