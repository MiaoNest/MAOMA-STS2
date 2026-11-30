import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { GameInstance } from '../../../shared/types'

const channelLabel = (channel: string): string =>
  channel === 'public-beta' ? '测试版' : channel === 'history' ? '历史版本' : '正式版'
const channelClass = (channel: string): string =>
  channel === 'public-beta' ? 'channel-beta' : channel === 'history' ? 'channel-history' : 'channel-public'

const displayVersion = (value: string): string => `v${value.replace(/^v/i, '')}`

/** 启动版本切换：自定义下拉面板，替代原生 select */
export function VersionPicker({
  instances,
  currentId,
  disabled,
  onSelect
}: {
  instances: GameInstance[]
  currentId: string
  disabled?: boolean
  onSelect: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const current = instances.find((item) => item.id === currentId)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  if (!current) return null

  return (
    <div className="version-picker" ref={rootRef}>
      <button
        type="button"
        className={`vp-trigger ${channelClass(current.channel)} ${open ? 'open' : ''}`}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={disabled ? '游戏运行中，无法切换版本' : '切换启动版本'}
      >
        <span className="vp-dot" />
        <span className="vp-current">{displayVersion(current.version)}</span>
        <span className="vp-channel">{channelLabel(current.channel)}</span>
        <ChevronDown size={14} className="vp-caret" />
      </button>
      {open && (
        <div className="vp-panel" role="listbox" aria-label="已安装版本">
          <div className="vp-caption">选择启动版本</div>
          {instances.map((item) => {
            const active = item.id === currentId
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                className={`vp-item ${channelClass(item.channel)} ${active ? 'active' : ''}`}
                onClick={() => {
                  setOpen(false)
                  if (!active) onSelect(item.id)
                }}
              >
                <span className="vp-item-main">
                  <span className="vp-item-version">{displayVersion(item.version)}</span>
                  <span className="vp-item-meta">
                    {channelLabel(item.channel)} · 游玩 {(item.totalPlaySeconds / 3600).toFixed(1)} 小时
                  </span>
                </span>
                {active && <Check size={15} />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
