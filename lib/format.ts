import { formatDistanceToNow } from "date-fns"

export function formatRelativeDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""

  return formatDistanceToNow(date, { addSuffix: true })
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"

  const units = ["B", "KB", "MB", "GB"]
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  )
  const value = bytes / 1024 ** exponent
  const precision = exponent === 0 || value >= 10 ? 0 : 1

  return `${value.toFixed(precision)} ${units[exponent]}`
}

export function getHost(value: string | null) {
  if (!value) return null

  try {
    return new URL(value).hostname.replace(/^www\./, "")
  } catch {
    return null
  }
}
