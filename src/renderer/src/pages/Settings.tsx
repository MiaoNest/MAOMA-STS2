import { FolderOpen, Github, Info, Moon, Palette, Sun } from 'lucide-react'
import { api } from '../api'
import type { LauncherSettings } from '../../../shared/types'
import type { PageProps } from '../page'
import { Button, Switch, toast } from '../ui'
import brandIcon from '../../assets/brand-cat.png'

function PathRow({
  label,
  path,
  onChoose,
  onOpen,
}: {
  label: string
  path: string
  onChoose: () => void
  onOpen?: () => void
}) {
  return (
    <div className="card">
      <div className="row between">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{label}</div>
          <div
            className="muted"
            style={{ fontSize: 12, marginTop: 3, wordBreak: 'break-all' }}
          >
            {path || '未设置'}
          </div>
        </div>
        <div className="row gap-sm">
          {onOpen && (
            <Button size="sm" variant="ghost" onClick={onOpen}>
              <FolderOpen size={14} />
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onChoose}>
            选择
          </Button>
        </div>
      </div>
    </div>
  )
}

export default function SettingsPage({ state }: PageProps) {
  const s: LauncherSettings = state.settings
  const update = async (patch: Partial<LauncherSettings>) => {
    try {
      const result = await api.updateSettings(patch)
      toast(result.message)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    }
  }

  const checkUpdate = async (): Promise<void> => {
    try {
      toast((await api.checkAppUpdate()).message)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    }
  }

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">设置</h1>
          <p className="page-sub">外观、路径与其他偏好。</p>
        </div>
      </div>

      <div className="section-title">外观</div>
      <div className="card">
        <div className="row between" style={{ marginBottom: 14 }}>
          <div className="row gap-md">
            <Palette size={16} style={{ color: 'var(--accent)' }} />
            <div>
              <div style={{ fontWeight: 600 }}>主题</div>
              <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                深色 / 浅色，立即生效
              </div>
            </div>
          </div>
          <div className="segmented">
            <button
              className={`seg-btn ${s.theme === 'dark' ? 'active' : ''}`}
              onClick={() => update({ theme: 'dark' })}
            >
              <Moon size={14} /> 深色
            </button>
            <button
              className={`seg-btn ${s.theme === 'light' ? 'active' : ''}`}
              onClick={() => update({ theme: 'light' })}
            >
              <Sun size={14} /> 浅色
            </button>
          </div>
        </div>
        <div className="row between" style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14, marginTop: 14 }}>
          <div>
            <div style={{ fontWeight: 600 }}>启动时自动检查更新</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              打开启动器时拉取最新版本列表
            </div>
          </div>
          <Switch on={s.autoCheckUpdates} onChange={(v) => update({ autoCheckUpdates: v })} />
        </div>
      </div>

      <div className="section-title">游戏</div>
      <div className="card">
        <div className="row between gap-md">
          <div>
            <div style={{ fontWeight: 600 }}>存档同步</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              所有版本共用同一存档；启动前自动快照，保留最近 12 份
            </div>
          </div>
          <Switch on={s.syncSaves} onChange={(value) => update({ syncSaves: value })} />
        </div>
        <div className="row between gap-md" style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
          <div>
            <div style={{ fontWeight: 600 }}>全解锁（unlock all）</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              每次进入游戏后自动执行一次原生控制台命令；默认关闭
            </div>
          </div>
          <Switch on={s.unlockAll} onChange={(value) => update({ unlockAll: value })} />
        </div>
        <div className="row between gap-md" style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
          <div>
            <div style={{ fontWeight: 600 }}>模组同步</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              启动其他版本前，把主版本的 mods 临时复制过来，退出后还原；默认关闭
            </div>
          </div>
          <Switch
            on={s.modSync}
            disabled={!s.modSourceInstanceId}
            onChange={(value) => update({ modSync: value })}
          />
        </div>
        <div className="row between gap-md" style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
          <div>
            <div style={{ fontWeight: 600 }}>主版本</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              {state.instances.length > 0 ? '其他版本启动时使用该实例的 mods' : '还没有已安装实例，无法选择主版本'}
            </div>
          </div>
          <select
            className="input"
            style={{ width: 190, flex: '0 0 auto' }}
            value={s.modSourceInstanceId}
            disabled={state.instances.length === 0}
            onChange={(event) => { void update({ modSourceInstanceId: event.target.value }) }}
          >
            <option value="">未选择</option>
            {state.instances.map((instance) => (
              <option key={instance.id} value={instance.id}>
                v{instance.version.replace(/^v/i, '')}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="section-title">路径</div>
      <div className="stack">
        <PathRow
          label="存档目录"
          path={s.savePath}
          onChoose={async () => toast((await api.choosePath('save')).message)}
          onOpen={() => api.openPath('saves')}
        />
      </div>

      <div className="section-title">数据</div>
      <div className="card">
        <div className="row between">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>启动器数据目录</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, wordBreak: 'break-all' }}>
              {state.dataDir}
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => api.openPath('data')}>
            <FolderOpen size={14} /> 打开
          </Button>
        </div>
      </div>

      <div className="section-title">更新</div>
      <div className="card">
        <div className="row between gap-md">
          <div>
            <div style={{ fontWeight: 600 }}>自动检查启动器更新</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              启动后静默检查，发现新版本时弹窗提示；当前 v{state.appVersion}
            </div>
          </div>
          <Switch on={s.checkAppUpdates} onChange={(value) => update({ checkAppUpdates: value })} />
        </div>
        <div className="row between gap-md" style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
          <div>
            <div style={{ fontWeight: 600 }}>手动检查</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 3, lineHeight: 1.5 }}>
              立即向远端 launcher-update.json 查询最新版本
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => { void checkUpdate() }}>
            检查更新
          </Button>
        </div>
      </div>

      <div className="section-title">关于</div>
      <div className="card">
        <div className="row gap-md">
          <img
            src={brandIcon}
            alt="MAOMA"
            style={{ width: 40, height: 40, borderRadius: 10, objectFit: 'cover' }}
          />
          <div>
            <div style={{ fontWeight: 700 }}>MAOMA-STS2</div>
            <div className="muted" style={{ fontSize: 12 }}>
              《杀戮尖塔 2》PC 启动器 · 开源 · v{state.appVersion}
            </div>
          </div>
        </div>
        <div className="row gap-sm" style={{ marginTop: 14 }}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => api.openExternal('https://github.com/MiaoNest/MAOMA-STS2')}
          >
            <Github size={14} /> 项目仓库
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => api.openExternal('https://github.com/MiaoNest/maozhan-local-updates')}
          >
            <Info size={14} /> 数据源
          </Button>
        </div>
        <div className="muted" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.6 }}>
          本启动器为社区开源项目，仅供学习交流，请支持正版游戏。
        </div>
      </div>
    </div>
  )
}
