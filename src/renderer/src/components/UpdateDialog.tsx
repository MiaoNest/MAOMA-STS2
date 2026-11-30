import { Download, Sparkles, X } from 'lucide-react'
import { api } from '../api'
import type { AppUpdateInfo } from '../../../shared/types'
import { Button } from '../ui'

const channelLabel = (channel: string): string =>
  channel === 'beta' || channel === 'public-beta' ? '测试版' : channel === 'stable' ? '正式版' : channel

/** 启动器新版本提示：稍后 / 更新说明 / 前往下载 */
export function UpdateDialog({ update }: { update: AppUpdateInfo }) {
  const dismiss = (): void => {
    void api.skipAppUpdate(update.latest)
  }

  const open = (url?: string): void => {
    if (!url) return
    void api.openExternal(url)
    // 已经引导去下载，同一版本不再自动提醒
    void api.skipAppUpdate(update.latest)
  }

  const published = update.publishedAt ? update.publishedAt.slice(0, 10) : ''

  return (
    <div className="modal-backdrop">
      <div className="modal-card update-card" role="dialog" aria-modal="true" aria-labelledby="app-update-title">
        {!update.force && (
          <button type="button" className="modal-close" onClick={dismiss} aria-label="稍后再说">
            <X size={15} />
          </button>
        )}
        <div className="modal-icon">
          <Sparkles size={20} />
        </div>
        <h2 id="app-update-title">发现新版本 v{update.latest}</h2>
        <p className="update-meta">
          当前 v{update.current}
          {published ? ` · 发布于 ${published}` : ''} · {channelLabel(update.channel)}
        </p>
        <div className="update-notes">{update.notes || '本次更新未提供说明，可前往发布页查看。'}</div>
        {update.force && (
          <div className="update-force">
            当前版本过旧，需要更新后才能继续使用最新功能。
          </div>
        )}
        <div className="update-actions">
          {!update.force && (
            <Button variant="ghost" onClick={dismiss}>
              稍后
            </Button>
          )}
          {update.notesUrl && (
            <Button variant="secondary" onClick={() => open(update.notesUrl)}>
              更新说明
            </Button>
          )}
          <Button variant="primary" onClick={() => open(update.downloadUrl)}>
            <Download size={15} />
            前往下载
          </Button>
        </div>
      </div>
    </div>
  )
}
