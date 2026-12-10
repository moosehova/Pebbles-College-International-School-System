// Calendar dates can arrive from PostgreSQL as either YYYY-MM-DD or an ISO timestamp.
// Parse the date portion as a local calendar date to avoid invalid appended timestamps
// and UTC timezone shifts in the parent-facing calendar.
export function parseCalendarDate(value) {
  if (!value) return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? null
      : new Date(value.getFullYear(), value.getMonth(), value.getDate())
  }

  const text = String(value).trim()
  const match = text.match(/^(\\d{4})-(\\d{2})-(\\d{2})/)
  if (match) {
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const date = new Date(year, month - 1, day)
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) {
      return date
    }
    return null
  }

  const parsed = new Date(text)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function calendarDateKey(value) {
  const date = parseCalendarDate(value)
  if (!date) return null
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-')
}
