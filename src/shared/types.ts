export type PageKey = 'home' | 'versions' | 'settings'
export type GameChannel = 'public' | 'public-beta' | 'history'

export interface GameInstance {
  id: string
  name: string
  version: string
  channel: GameChannel
  /** 实际请求分支；history 仅用于展示，不会作为请求分支 */
  gameBranch?: string
  releaseDate?: string
  gameDir: string
  executablePath: string
  installedAt: string
  lastPlayedAt?: string
  totalPlaySeconds: number
  source: 'imported' | 'archive'
}

export interface RemoteVersion {
  version: string
  channel: GameChannel
  gameBranch?: string
  date: string
  title: string
  description: string
}

export interface LauncherSettings {
  savePath: string
  theme: 'light' | 'dark'
  /** 启动时自动检查启动器自身是否有新版本 */
  checkAppUpdates: boolean
  /** 用户点过「稍后」的版本，自动检查时不再打扰 */
  skippedUpdateVersion: string
  autoCheckUpdates: boolean
  /** 所有版本共用同一存档身份 */
  syncSaves: boolean
  /** 每次进入游戏后执行一次 unlock all */
  unlockAll: boolean
  /** 启动其他版本前，临时把主版本的 mods 复制过来，退出后还原 */
  modSync: boolean
  /** 模组同步使用的主版本实例 */
  modSourceInstanceId: string
}

/** 模组同步进度，随 state 推送给界面绘制实时进度 */
export interface ModSyncProgress {
  instanceId: string
  sourceVersion: string
  targetVersion: string
  phase: 'scanning' | 'copying'
  copiedBytes: number
  totalBytes: number
  copiedFiles: number
  totalFiles: number
}

/** 由远端 launcher-update.json 与当前版本比较后得到的更新提示 */
export interface AppUpdateInfo {
  current: string
  latest: string
  channel: string
  publishedAt?: string
  notes?: string
  notesUrl?: string
  downloadUrl: string
  sizeBytes?: number
  sha256?: string
  /** 当前版本低于 minSupported 或远端声明 force 时不可跳过 */
  force: boolean
}

export interface LauncherState {
  instances: GameInstance[]
  selectedInstanceId: string
  /** 历史所有实例累计的游玩秒数，删除实例后依然保留 */
  libraryPlaySeconds: number
  settings: LauncherSettings
  gameRunning: boolean
  /** 正在同步模组时非空，界面据此显示进度 */
  modSync: ModSyncProgress | null
  /** 启动器自身版本，用于更新弹窗展示 */
  appVersion: string
  /** 检测到启动器新版本时非空 */
  appUpdate: AppUpdateInfo | null
  dataDir: string
}

export interface ActionResult {
  state: LauncherState
  message: string
}

export interface WindowState {
  maximized: boolean
  fullScreen: boolean
}

export interface MaomaApi {
  getState(): Promise<LauncherState>
  fetchVersions(): Promise<RemoteVersion[]>
  importGame(): Promise<ActionResult>
  removeVersion(id: string): Promise<ActionResult>
  selectVersion(id: string): Promise<LauncherState>
  launchGame(): Promise<ActionResult>
  updateSettings(patch: Partial<LauncherSettings>): Promise<ActionResult>
  /** 手动检查启动器更新；自动检查走内部的 autoCheckAppUpdate */
  checkAppUpdate(): Promise<ActionResult>
  /** 用户选择「稍后」，该版本不再自动弹窗 */
  skipAppUpdate(version: string): Promise<LauncherState>
  choosePath(kind: 'save'): Promise<ActionResult>
  openPath(kind: 'game' | 'saves' | 'data'): Promise<void>
  openExternal(url: string): Promise<void>
  minimize(): Promise<void>
  close(): Promise<void>
  onState(listener: (state: LauncherState) => void): () => void
  onWindowState(listener: (state: WindowState) => void): () => void
}
