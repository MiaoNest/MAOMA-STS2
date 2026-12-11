import { useEffect, useState } from 'react'
import { Download, FileDown, FolderOpen, Play, RefreshCw, Trash2 } from 'lucide-react'
import { api } from '../api'
import type { GameInstance, RemoteVersion } from '../../../shared/types'
import type { PageProps } from '../page'
import { Pager } from '../components/Pager'
import { VersionPicker } from '../components/VersionPicker'
import { Badge, Button, Empty, Spinner, toast } from '../ui'

const channelLabel = (channel: string): string =>
  channel === 'public-beta' ? '测试版' : channel === 'history' ? '历史版本' : '正式版'
const channelTone = (channel: string): 'success' | 'accent' | 'neutral' =>
  channel === 'public-beta' ? 'accent' : channel === 'history' ? 'neutral' : 'success'

/** 远端数据里版本号有的带 v/V 前缀，统一成单个小写 v，避免出现两个 V */
const displayVersion = (value: string): string => `v${value.replace(/^v/i, '')}`
const versionKey = (value: string): string => value.replace(/^v/i, '').toLowerCase()

/** 版本号按数字段比较，用来判断同渠道里哪一版最新 */
const compareVersion = (a: string, b: string): number => {
  const pa = a.replace(/^v/i, '').split(/[.-]/).map((part) => Number(part) || 0)
  const pb = b.replace(/^v/i, '').split(/[.-]/).map((part) => Number(part) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

const GROUPS: { key: string; label: string; tone: 'accent' | 'success' | 'neutral' }[] = [
  { key: 'public', label: '正式版', tone: 'success' },
  { key: 'public-beta', label: '测试版', tone: 'accent' },
  { key: 'history', label: '历史版本', tone: 'neutral' }
]

const HISTORY_PAGE_SIZE = 8

export default function HomePage({ state, go }: PageProps) {
  const instance = state.instances.find((entry) => entry.id === state.selectedInstanceId)
  const [versions, setVersions] = useState<RemoteVersion[] | null>(null)
  const [reloading, setReloading] = useState(false)
  const [historyPage, setHistoryPage] = useState(1)

  useEffect(() => {
    api.fetchVersions().then(setVersions).catch(() => setVersions([]))
  }, [])

  const reload = async (): Promise<void> => {
    setReloading(true)
    try {
      setVersions(await api.fetchVersions())
      setHistoryPage(1)
      toast('版本列表已刷新')
    } finally {
      setReloading(false)
    }
  }

  const selectInstance = async (id: string): Promise<void> => {
    await api.selectVersion(id)
    toast('启动版本已切换')
  }

  const launch = async (): Promise<void> => {
    try {
      const result = await api.launchGame()
      toast(result.message)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast(message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''))
    }
  }

  /** 列表里的「启动」先切到该实例，再走统一的启动流程（含模组同步） */
  const launchInstance = async (id: string): Promise<void> => {
    if (id !== state.selectedInstanceId) await api.selectVersion(id)
    await launch()
  }

  const installedOf = (version: string): GameInstance | undefined => {
    const key = versionKey(version)
    return state.instances.find((entry) => versionKey(entry.version) === key)
  }

  // 每个渠道只有最新一版归入「正式版 / 测试版」，更早的同渠道版本并入历史版本
  const newestByChannel = new Map<string, string>()
  for (const item of versions ?? []) {
    const best = newestByChannel.get(item.channel)
    if (!best || compareVersion(item.version, best) > 0) newestByChannel.set(item.channel, item.version)
  }
  const groupOf = (item: RemoteVersion): string =>
    item.channel === 'history' || newestByChannel.get(item.channel) === item.version ? item.channel : 'history'

  return (
    <div className="page">
      {instance ? (
        <div className="hero">
          <div className="hero-heading">
            <div>
              <h1>{instance.name}</h1>
              <p>已安装 · 累计游玩 {(state.libraryPlaySeconds / 3600).toFixed(1)} 小时</p>
            </div>
            <div className="hero-version-row">
              <VersionPicker
                instances={state.instances}
                currentId={instance.id}
                disabled={state.gameRunning}
                onSelect={(id) => { void selectInstance(id) }}
              />
            </div>
          </div>
          <div className="hero-actions">
            <Button variant="primary" size="lg" onClick={launch} disabled={state.gameRunning || Boolean(state.modSync)}>
              <Play size={16} />
              {state.modSync ? '同步模组中' : state.gameRunning ? '游戏运行中' : '启动游戏'}
            </Button>
            <Button size="lg" onClick={() => api.openPath('game')}>
              <FolderOpen size={16} />
              打开目录
            </Button>
          </div>
        </div>
      ) : (
        <div className="card" style={{ marginBottom: 18 }}>
          <div className="row between gap-md">
            <div className="row gap-md">
              <div className="quick-icon"><Download size={18} /></div>
              <div>
                <div style={{ fontWeight: 600 }}>还没有安装游戏</div>
                <div className="muted quick-desc">点击「导入游戏」选择本地 exe 或 zip 安装包</div>
              </div>
            </div>
            <Button size="sm" onClick={() => go('versions')}>
              浏览版本
            </Button>
          </div>
        </div>
      )}

      {state.instances.length > 0 && <div className="section-title">已安装实例</div>}
      {state.instances.length > 0 && (
        <div className="instance-list">
          {state.instances.map((inst) => {
            const selected = inst.id === state.selectedInstanceId
            return (
              <div key={inst.id} className={`list-row instance-row ${selected ? 'selected' : ''}`}>
                <button
                  type="button"
                  className="instance-radio"
                  aria-pressed={selected}
                  aria-label={selected ? '当前启动版本' : '设为启动版本'}
                  title={selected ? '当前启动版本' : '设为启动版本'}
                  onClick={() => { if (!selected) void selectInstance(inst.id) }}
                >
                  {selected && <span className="instance-radio-dot" />}
                </button>
                <div
                  className="flex-1 instance-info"
                  onClick={() => { if (!selected) void selectInstance(inst.id) }}
                >
                  <div className="row gap-sm">
                    <strong className="instance-version">{displayVersion(inst.version)}</strong>
                    <Badge tone={channelTone(inst.channel)}>{channelLabel(inst.channel)}</Badge>
                    {selected ? (
                      <Badge tone="accent">当前启动</Badge>
                    ) : (
                      <span className="instance-hint">点击设为启动版本</span>
                    )}
                  </div>
                  <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                    游玩 {(inst.totalPlaySeconds / 3600).toFixed(1)} 小时
                  </div>
                </div>
                <div className="row gap-sm">
                  <Button size="sm" variant="ghost" onClick={() => { void launchInstance(inst.id) }} disabled={Boolean(state.modSync)}>
                    <Play size={14} /> 启动
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => api.openPath('game')}>
                    <FolderOpen size={14} />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => toast((await api.removeVersion(inst.id)).message)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <div className={`versions-head row between gap-md${state.instances.length > 0 ? ' has-divider' : ''}`}>
        <div className="section-title" style={{ margin: 0 }}>游戏版本</div>
        <div className="row gap-sm">
          <Button size="sm" variant="ghost" onClick={reload} disabled={reloading}>
            {reloading ? <Spinner size={14} /> : <RefreshCw size={14} />} 刷新
          </Button>
          <Button size="sm" variant="primary" onClick={async () => toast((await api.importGame()).message)}>
            <FileDown size={14} /> 导入游戏
          </Button>
        </div>
      </div>

      {versions !== null && versions.length > 0 && versions.length < 3 && (
        <div className="ws-detail-note" style={{ marginTop: 0, marginBottom: 14 }}>
          当前只拿到 {versions.length} 个版本，可能是远端的版本表或发布日期表其中一路超时。点击「刷新」重试即可补齐。
        </div>
      )}

      {versions === null ? (
        <div aria-busy="true" aria-label="正在加载版本列表">
          {[0, 1, 2].map((group) => (
            <div key={group} style={{ marginBottom: 22 }}>
              <div className="sk-line" style={{ width: 68, height: 12, marginBottom: 12 }} />
              <div className="ws-list">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="ws-item ws-skel-row">
                    <div className="sk-block" style={{ width: 34, height: 34, borderRadius: 10 }} />
                    <div className="flex-1">
                      <div className="sk-line" style={{ width: '34%' }} />
                      <div className="sk-line" style={{ width: '58%', marginTop: 7 }} />
                    </div>
                    <div className="sk-block" style={{ width: 62, height: 28, borderRadius: 8 }} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : versions.length === 0 ? (
        <Empty title="没有获取到版本列表" hint="请检查网络后点击刷新" />
      ) : (
        GROUPS.map((group) => {
          const all = versions.filter((item) => groupOf(item) === group.key)
          if (all.length === 0) return null
          const totalPages = Math.max(1, Math.ceil(all.length / HISTORY_PAGE_SIZE))
          const page = Math.min(historyPage, totalPages)
          const list = group.key === 'history'
            ? all.slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE)
            : all
          return (
            <div key={group.key} style={{ marginBottom: 22 }}>
              <div className="section-title">{group.label}</div>
              <div className="ws-list">
                {list.map((item) => {
                  const installed = installedOf(item.version)
                  return (
                    <div
                      key={`${item.channel}-${item.version}`}
                      className="ws-item"
                      style={{ cursor: 'default', alignItems: 'center' }}
                    >
                      <div className="flex-1" style={{ minWidth: 0 }}>
                        <div className="row gap-sm" style={{ marginBottom: 3, flexWrap: 'wrap', rowGap: 4 }}>
                          <strong style={{ fontSize: 14.5 }}>杀戮尖塔2 {displayVersion(item.version)}</strong>
                          <Badge tone={group.tone}>{group.label}</Badge>
                          {item.date && <Badge>{item.date}</Badge>}
                          {installed && <Badge tone="success">已安装</Badge>}
                        </div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {item.description || '官方发布版本'}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
              {group.key === 'history' && (
                <Pager page={page} totalPages={totalPages} onChange={setHistoryPage} />
              )}
            </div>
          )
        })
      )}

      <div className="muted" style={{ fontSize: 11, marginTop: 16, textAlign: 'center' }}>
        数据来源 MiaoNest/maozhan-local-updates
        <button
          className="link"
          style={{ marginLeft: 8 }}
          onClick={() => api.openExternal('https://github.com/MiaoNest/maozhan-local-updates')}
        >
          查看仓库
        </button>
      </div>

    </div>
  )
}
