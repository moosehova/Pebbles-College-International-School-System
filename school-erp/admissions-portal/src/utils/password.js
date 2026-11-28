// Shared password helpers for the set-password step.
export const MIN_PASSWORD = 8
export const MAX_PASSWORD = 72   // bcrypt only uses the first 72 bytes

export function passwordStrength(pw) {
  if (!pw) return 0
  let score = 0
  if (pw.length >= 8)  score++
  if (pw.length >= 12) score++
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++
  if (/[0-9]/.test(pw)) score++
  if (/[^A-Za-z0-9]/.test(pw)) score++
  if (score <= 2) return 1
  if (score <= 3) return 2
  return 3
}

export const STRENGTH_LABEL = { 0: '', 1: 'Weak', 2: 'Fair', 3: 'Strong' }
export const STRENGTH_CLASS = { 1: 'filled-weak', 2: 'filled-fair', 3: 'filled-strong' }

export function validatePasswordPair(password, confirm) {
  const errs = {}
  if (!password) errs.password = 'Password is required.'
  else if (password.length < MIN_PASSWORD) errs.password = `Password must be at least ${MIN_PASSWORD} characters.`
  else if (password.length > MAX_PASSWORD) errs.password = `Password must be ${MAX_PASSWORD} characters or fewer.`
  if (password && confirm !== password) errs.confirm = 'Passwords do not match.'
  return errs
}
