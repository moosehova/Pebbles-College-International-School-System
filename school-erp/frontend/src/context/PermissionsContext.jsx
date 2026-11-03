import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api from '../utils/api'
import { useAuth } from './AuthContext'

const PermissionsContext = createContext(null)

// Roles that always have full module-navigation access (canAccess always true)
const FULL_ACCESS_ROLES = ['admin', 'super_admin']

export function PermissionsProvider({ children }) {
  const { user } = useAuth()
  // myPerms: null = full access (admin), object = module map, undefined = loading
  const [myPerms, setMyPerms] = useState(undefined)
  // allPerms: full config for the permissions settings page (admin only)
  const [allPerms, setAllPerms] = useState(null)
  // financialPerms: fine-grained financial permission keys for the current user
  // null = super_admin (full access), {} = load failed (deny all), undefined = loading
  const [financialPerms, setFinancialPerms] = useState(undefined)

  const loadMyPerms = useCallback(async () => {
    if (!user) { setMyPerms(undefined); return }
    if (FULL_ACCESS_ROLES.includes(user.role)) { setMyPerms(null); return }
    try {
      const res = await api.get('/permissions/my')
      setMyPerms(res.data)
    } catch {
      setMyPerms({}) // fail closed — empty object = no module access on error
    }
  }, [user])

  const loadFinancialPerms = useCallback(async () => {
    if (!user) { setFinancialPerms(undefined); return }
    if (user.role === 'super_admin') { setFinancialPerms(null); return } // full access
    try {
      const res = await api.get('/permissions/my/financial')
      setFinancialPerms(res.data) // { 'fees.view': true, 'payroll.view': false, ... }
    } catch {
      setFinancialPerms({}) // fail closed — empty object = no financial access on error
    }
  }, [user])

  useEffect(() => { loadMyPerms() }, [loadMyPerms])
  useEffect(() => { loadFinancialPerms() }, [loadFinancialPerms])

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
    if (myPerms === null) return true // full access (admin/super_admin)
    if (myPerms === undefined) return true // not yet loaded — show optimistically
    return myPerms[module] === true
  }, [myPerms])

  // canFinance: fine-grained financial permission check
  // Returns false while loading (fail closed — financial data stays hidden until confirmed)
  const canFinance = useCallback((key) => {
    if (financialPerms === null) return true // super_admin — full access
    if (financialPerms === undefined) return false // not yet loaded — deny
    return financialPerms[key] === true
  }, [financialPerms])

  const togglePermission = useCallback(async (role, module, enabled) => {
    await api.patch(`/permissions/${role}/${module}`, { enabled })
    setAllPerms(prev => ({
      ...prev,
      [role]: { ...prev?.[role], [module]: enabled }
    }))
  }, [])

  return (
    <PermissionsContext.Provider value={{
      canAccess, canFinance,
      allPerms, loadAllPerms, togglePermission,
      financialPerms, loadFinancialPerms,
    }}>
      {children}
    </PermissionsContext.Provider>
  )
}

export function usePermissions() {
  return useContext(PermissionsContext)
}
