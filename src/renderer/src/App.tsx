import { useEffect, useState } from 'react'
import { Home, Minus, Package, Settings, X } from 'lucide-react'
import { api } from './api'
import type { LauncherState, ModSyncProgress, PageKey, WindowState } from '../../shared/types'
import { formatBytes, Spinner, ToastHost } from './ui'
import brandIcon from '../assets/brand-cat.png'
import HomePage from './pages/Home'
import VersionsPage from './pages/Versions'
import SettingsPage from './pages/Settings'
import { UpdateDialog } from './components/UpdateDialog'
import type { PageProps } from './page'

const NAV: { key: PageKey; label: string; icon: typeof Home }[] = [
  { key: 'home', label: '首页', icon: Home },
  { key: 'versions', label: '版本', icon: Package },
  { key: 'settings', label: '设置', icon: Settings },
]

const versionLabel = (value: string): string => `v${value.replace(/^v/i, '')}`

function ModSyncOverlay({ sync }: { sync: ModSyncProgress }) {
  const percent = sync.totalBytes > 0 ? Math.min(100, (sync.copiedBytes / sync.totalBytes) * 100) : 0
  return (
    <div className="modal-backdrop">
      <div className="modal-card mod-sync-card" role="status" aria-live="polite">
        <div className="mod-sync-title">正在同步模组</div>
        <p className="mod-sync-sub">
          主版本 {versionLabel(sync.sourceVersion)} → 当前 {versionLabel(sync.targetVersion)}
        </p>
        <div className={`mod-sync-track ${sync.phase === 'scanning' ? 'pending' : ''}`}>
          <div className="mod-sync-fill" style={{ width: `${sync.phase === 'scanning' ? 100 : percent}%` }} />
        </div>
        <div className="mod-sync-meta">
          {sync.phase === 'scanning'
            ? '正在统计模组文件…'
            : `${formatBytes(sync.copiedBytes)} / ${formatBytes(sync.totalBytes)} · ${sync.copiedFiles}/${sync.totalFiles} 个文件`}
        </div>
      </div>
    </div>
  )
}

export default function App() {
  const [state, setState] = useState<LauncherState | null>(null)
  const [page, setPage] = useState<PageKey>('home')
  const [windowState, setWindowState] = useState<WindowState>({ maximized: false, fullScreen: false })

  useEffect(() => {
    let alive = true
    api.getState().then((s) => {
      if (alive) setState(s)
    })
    const off = api.onState((s) => {
      if (alive) setState(s)
    })
    const offWindow = api.onWindowState((next) => {
      if (alive) setWindowState(next)
    })
    return () => {
      alive = false
      off()
      offWindow()
    }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = state?.settings.theme ?? 'dark'
  }, [state?.settings.theme])

  if (!state) {
    return (
      <div className="app center">
        <Spinner size={28} />
      </div>
    )
  }

  const props: PageProps = { state, go: setPage }
  const pages = {
    home: HomePage,
    versions: VersionsPage,
    settings: SettingsPage,
  }
  const Page = pages[page]
  const chrome = windowState.maximized || windowState.fullScreen

  return (
    <div className={`app ${chrome ? 'is-chrome-full' : ''}`}>
      <div className="titlebar">
        <div className="titlebar-title">
          <img className="titlebar-brand" src={brandIcon} alt="MAOMA" />
          <span>MAOMA-STS2</span>
        </div>
        <div className="window-controls">
          <button className="win-btn" onClick={() => api.minimize()} aria-label="最小化">
            <Minus size={14} />
          </button>
          <button className="win-btn close" onClick={() => api.close()} aria-label="关闭">
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="body">
        <nav className="sidebar">
          {NAV.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                data-nav={item.key}
                className={`nav-item ${page === item.key ? 'active' : ''}`}
                onClick={() => setPage(item.key)}
                title={item.label}
              >
                <Icon size={20} />
              </button>
            )
          })}
          <div className="nav-spacer" />
        </nav>

        <main className="content">
          <div className="page-transition" key={page}>
            <Page {...props} />
          </div>
        </main>
      </div>

      <ToastHost />
      {state.appUpdate && <UpdateDialog update={state.appUpdate} />}
      {state.modSync && <ModSyncOverlay sync={state.modSync} />}
    </div>
  )
}
