import { type ButtonHTMLAttributes, type ReactNode, useEffect, useState } from 'react'

/* ---------------- Button ---------------- */
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  block?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading,
  block,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonProps) {
  const cls = [
    'btn',
    `btn-${variant}`,
    size === 'sm' ? 'btn-sm' : size === 'lg' ? 'btn-lg' : '',
    block ? 'btn-block' : '',
    className
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <button className={cls} disabled={disabled || loading} {...rest}>
      {loading && <Spinner />}
      {children}
    </button>
  )
}

/* ---------------- IconButton ---------------- */
export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean
}
export function IconButton({ active, className = '', children, ...rest }: IconButtonProps) {
  return (
    <button className={`icon-btn ${active ? 'active' : ''} ${className}`} {...rest}>
      {children}
    </button>
  )
}

/* ---------------- Badge ---------------- */
export function Badge({
  children,
  tone = 'neutral'
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'
}) {
  return <span className={`badge ${tone === 'neutral' ? '' : `badge-${tone}`}`}>{children}</span>
}

/* ---------------- Progress ---------------- */
export function Progress({ value, total }: { value: number; total?: number }) {
  const pct = total && total > 0 ? Math.min(100, (value / total) * 100) : value
  const indeterminate = pct == null || Number.isNaN(pct)
  return (
    <div className="progress">
      <div
        className={`progress-bar ${indeterminate ? 'indeterminate' : ''}`}
        style={indeterminate ? undefined : { width: `${pct}%` }}
      />
    </div>
  )
}

/* ---------------- Spinner ---------------- */
export function Spinner({ size = 16 }: { size?: number }) {
  return <div className="spinner" style={{ width: size, height: size }} />
}

/* ---------------- Empty ---------------- */
export function Empty({ icon, title, hint }: { icon?: ReactNode; title: string; hint?: string }) {
  return (
    <div className="empty">
      {icon && <div style={{ opacity: 0.5 }}>{icon}</div>}
      <div className="empty-title">{title}</div>
      {hint && <div className="muted" style={{ fontSize: 12 }}>{hint}</div>}
    </div>
  )
}

/* ---------------- Toast ---------------- */
interface Toast {
  id: number
  msg: string
}
const listeners = new Set<(list: Toast[]) => void>()
let toasts: Toast[] = []
let seq = 0

export function toast(msg: string): void {
  const id = ++seq
  toasts = [...toasts, { id, msg }]
  emit()
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emit()
  }, 2600)
}
function emit(): void {
  listeners.forEach((l) => l([...toasts]))
}
export function ToastHost() {
  const [list, setList] = useState<Toast[]>([])
  useEffect(() => {
    listeners.add(setList)
    return () => {
      listeners.delete(setList)
    }
  }, [])
  return (
    <div className="toast-host">
      {list.map((t) => (
        <div key={t.id} className="toast">
          {t.msg}
        </div>
      ))}
    </div>
  )
}

/* ---------------- Switch ---------------- */
export function Switch({ on, onChange, disabled = false, label, title }: {
  on: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  label?: string
  title?: string
}) {
  return <button type="button" className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} aria-pressed={on} aria-label={label} title={title} disabled={disabled} />
}

/* ---------------- Helpers ---------------- */
export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

export function formatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return String(n)
}

export function timeAgo(iso?: string): string {
  if (!iso) return '—'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return iso.slice(0, 10)
  const diff = Date.now() - then
  const day = 86_400_000
  if (diff < day) return '今天'
  if (diff < day * 30) return `${Math.floor(diff / day)} 天前`
  if (diff < day * 365) return `${Math.floor(diff / (day * 30))} 个月前`
  return `${Math.floor(diff / (day * 365))} 年前`
}
