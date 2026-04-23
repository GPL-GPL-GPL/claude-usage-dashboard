// Small formatting helpers used across the renderer.

export function formatUSD(n: number, digits = 2): string {
  if (!isFinite(n)) return '$0.00'
  return '$' + n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

export function formatUSDCompact(n: number): string {
  if (!isFinite(n)) return '$0'
  if (Math.abs(n) >= 1000) {
    return '$' + (n / 1000).toFixed(1) + 'k'
  }
  return formatUSD(n)
}

export function formatUSDMicro(n: number): string {
  if (!isFinite(n) || n === 0) return '$0'
  if (Math.abs(n) < 0.01) return '$' + n.toExponential(1)
  if (Math.abs(n) < 1) return '$' + n.toFixed(3)
  return formatUSD(n)
}

export function formatInt(n: number): string {
  if (!isFinite(n)) return '0'
  return Math.round(n).toLocaleString()
}

export function formatTokens(n: number): string {
  const v = n || 0
  if (v >= 1e9) return (v / 1e9).toFixed(2) + 'B'
  if (v >= 1e6) return (v / 1e6).toFixed(2) + 'M'
  if (v >= 1e3) return (v / 1e3).toFixed(1) + 'k'
  return String(v)
}

export function formatPercent(n: number, digits = 0): string {
  if (!isFinite(n)) return '0%'
  return n.toFixed(digits) + '%'
}

// Accepts a fraction (0..1). Renders like "82%" or "4.3%".
export function formatFraction(n: number, digits = 0): string {
  if (!isFinite(n)) return '0%'
  return (n * 100).toFixed(digits) + '%'
}

// Signed fractional delta, e.g. +15% or −23%. Uses an en-dash for
// negatives so the minus sign doesn't get confused with a hyphen in the
// middle of a label.
export function formatDelta(n: number, digits = 0): string {
  if (!isFinite(n) || n === 0) return '0%'
  const sign = n > 0 ? '+' : '−'
  return sign + Math.abs(n * 100).toFixed(digits) + '%'
}

export function formatRatio(n: number, digits = 1): string {
  if (!isFinite(n)) return '—'
  return n.toFixed(digits) + '×'
}

export function formatDuration(sec: number): string {
  if (!isFinite(sec) || sec <= 0) return '—'
  if (sec < 60) return Math.round(sec) + 's'
  if (sec < 3600) return Math.round(sec / 60) + 'm'
  const h = Math.floor(sec / 3600)
  const m = Math.round((sec - h * 3600) / 60)
  if (h < 24) return m > 0 ? `${h}h ${m}m` : `${h}h`
  const d = Math.floor(h / 24)
  const rh = h - d * 24
  return rh > 0 ? `${d}d ${rh}h` : `${d}d`
}

export function shortProjectName(full: string): string {
  if (!full) return 'unknown'
  const parts = full.split(/[\\/]/).filter(Boolean)
  if (parts.length <= 2) return full
  return parts.slice(-2).join('\\')
}

export function shortModelName(full: string): string {
  if (!full) return 'unknown'
  // Strip date/version suffixes like "claude-opus-4-5-20250929" -> "opus-4-5"
  const m = full.match(/(opus|sonnet|haiku)-(\d+)(?:-(\d+))?/i)
  if (m) return m[0].toLowerCase()
  return full
}

export function formatRelative(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  const now = Date.now()
  const diff = now - d.getTime()
  const mins = Math.round(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return d.toLocaleDateString()
}

export function formatHour(h: number): string {
  if (h === 0) return '12a'
  if (h < 12) return `${h}a`
  if (h === 12) return '12p'
  return `${h - 12}p`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export function formatWeekday(w: number): string {
  return WEEKDAYS[w] ?? '?'
}
