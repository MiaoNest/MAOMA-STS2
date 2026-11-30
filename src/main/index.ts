import { app, BrowserWindow, dialog, ipcMain, screen, shell, type IpcMainInvokeEvent } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  cp,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat
} from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, relative, resolve, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractZip } from './zip'
import { extractRar } from './rar'
import type {
  ActionResult,
  AppUpdateInfo,
  GameChannel,
  GameInstance,
  LauncherSettings,
  LauncherState,
  MaomaApi,
  ModSyncProgress,
  RemoteVersion
} from '../shared/types'
import {
  APP_UPDATE_MIRROR_URL,
  APP_UPDATE_URL,
  FALLBACK_VERSIONS,
  STS2_DATES_URL,
  STS2_VERSION_URL,
  VERSIONS_URL,
  assertPathInside,
  defaultSaveCandidates,
  defaultSettings,
  inferGameRelease,
  isPathInside,
  isRecord,
  normalizeGameBranch,
  numberValue,
  parseAppUpdate,
  parseMaozhanVersions,
  parseRemoteVersions,
  safeId,
  stringValue,
  uniqueGameInstances
} from './core'
import { DEFAULT_SYNC_STEAM_ID, isSteamId, readAccountSteamId, writeAccountSteamId } from './save-sync'
import { UNLOCK_CONSOLE_SCRIPT } from './unlock-console'

const RENDERER_INDEX = join(__dirname, '../renderer/index.html')
const STATE_EVENT = 'maoma:state'

interface RunningGame {
  child: ChildProcess
  startedAt: number
  instanceId: string
}

interface UnlockSummary {
  path: string
  modified: number
  totalUnlocks: number
  epochs: number
  unlockedEpochs: number
  cards: number
  relics: number
  potions: number
}

interface RequestOptions {
  method?: string
  body?: string
  headers?: Record<string, string>
  timeoutMs?: number
  signal?: AbortSignal
}

function now(): string {
  return new Date().toISOString()
}

/** 版本号统一成可比较的形式：去掉前缀 v、忽略大小写 */
function versionKey(value: string): string {
  return value.trim().replace(/^v/i, '').toLowerCase()
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function atomicWrite(filePath: string, content: string): Promise<void> {
  const directory = dirname(filePath)
  await mkdir(directory, { recursive: true })
  const temporary = join(directory, `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`)
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(temporary, 'wx', 0o600)
    await handle.writeFile(content, 'utf8')
    await handle.sync()
    await handle.close()
    handle = undefined
    await rename(temporary, filePath)
  } finally {
    await handle?.close().catch(() => undefined)
    await rm(temporary, { force: true }).catch(() => undefined)
  }
}

async function readJsonFile(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'))
  } catch {
    return undefined
  }
}

function createLinkedSignal(timeoutMs: number, outer?: AbortSignal): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController()
  const abort = (): void => controller.abort(outer?.reason)
  const timer = setTimeout(() => controller.abort(new Error('请求超时')), timeoutMs)
  if (outer?.aborted) abort()
  outer?.addEventListener('abort', abort, { once: true })
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer)
      outer?.removeEventListener('abort', abort)
    }
  }
}

async function requestText(url: string, options: RequestOptions = {}): Promise<string> {
  const linked = createLinkedSignal(options.timeoutMs ?? 15_000, options.signal)
  try {
    const response = await fetch(url, {
      method: options.method,
      body: options.body,
      headers: options.headers,
      signal: linked.signal,
      redirect: 'follow'
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.text()
  } finally {
    linked.dispose()
  }
}

async function requestJson(url: string, options: RequestOptions = {}): Promise<unknown> {
  const text = await requestText(url, options)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('服务器返回了无效 JSON')
  }
}

async function walkFiles(root: string, maxDepth = 16): Promise<string[]> {
  const result: string[] = []
  const visit = async (directory: string, depth: number): Promise<void> => {
    if (depth > maxDepth) return
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(directory, entry.name)
      assertPathInside(root, path)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) await visit(path, depth + 1)
      else if (entry.isFile()) result.push(path)
    }
  }
  await visit(root, 0)
  return result
}

function validateAbsolutePath(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${label} 必须填写`)
  const trimmed = value.trim()
  if (trimmed.includes('\0') || !isAbsolute(trimmed)) throw new Error(`${label} 必须使用有效绝对路径`)
  return resolve(trimmed)
}

function sanitizeSettings(value: unknown, defaults: LauncherSettings): LauncherSettings {
  if (!isRecord(value)) return defaults
  const savePath = typeof value.savePath === 'string' && value.savePath ? validateAbsolutePath(value.savePath, '存档') : defaults.savePath
  return {
    savePath,
    theme: value.theme === 'light' ? 'light' : 'dark',
    checkAppUpdates: value.checkAppUpdates !== false,
    skippedUpdateVersion: stringValue(value.skippedUpdateVersion),
    autoCheckUpdates: value.autoCheckUpdates !== false,
    syncSaves: value.syncSaves !== false,
    unlockAll: value.unlockAll === true,
    modSync: value.modSync === true,
    modSourceInstanceId: stringValue(value.modSourceInstanceId)
  }
}

/** 远端只回了部分渠道（比如日期表超时）时，用上次完整缓存补齐，避免版本列表「展示不全」 */
function mergeVersionLists(primary: RemoteVersion[], secondary: RemoteVersion[]): RemoteVersion[] {
  const key = (item: RemoteVersion, withChannel: boolean): string =>
    `${withChannel ? item.channel : ''}${item.version.replace(/^v/i, '').toLowerCase()}`
  const seen = new Set(primary.map((item) => key(item, true)))
  const seenVersion = new Set(primary.map((item) => key(item, false)))
  const merged = [...primary]
  for (const item of secondary) {
    if (seen.has(key(item, true)) || seenVersion.has(key(item, false))) continue
    merged.push(item)
    seen.add(key(item, true))
    seenVersion.add(key(item, false))
  }
  return merged
}

class LauncherService {
  readonly dataDir: string
  private readonly appDataDir: string
  private readonly getWindow: () => BrowserWindow | undefined
  private state: LauncherState
  private stateListener?: (state: LauncherState) => void
  private stateTimer?: NodeJS.Timeout
  private playFlushTimer?: NodeJS.Timeout
  private lastStateEmission = 0
  private readonly writeQueues = new Map<string, Promise<void>>()
  private readonly runningGames = new Map<string, RunningGame>()
  private saveSyncId = ''
  private readonly appVersion: string
  /** 上次检查启动器更新的时间，避免短时间内重复请求 */
  private updateCheckedAt = 0
  private updateCheck: Promise<void> | null = null
  /** 解压串行执行：同时解多个包会吃满 CPU/磁盘，容易让主进程假死 */
  private extractionQueue: Promise<unknown> = Promise.resolve()

  private async withExtractionLock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.extractionQueue.then(task, task)
    this.extractionQueue = run.then(() => undefined, () => undefined)
    return run
  }

  constructor(dataDir: string, appDataDir: string, appVersion: string, getWindow: () => BrowserWindow | undefined) {
    this.dataDir = dataDir
    this.appDataDir = appDataDir
    this.appVersion = appVersion
    this.getWindow = getWindow
    this.state = {
      instances: [],
      selectedInstanceId: '',
      libraryPlaySeconds: 0,
      settings: defaultSettings(appDataDir),
      gameRunning: false,
      modSync: null,
      appVersion: appVersion.replace(/^v/i, ''),
      appUpdate: null,
      dataDir
    }
  }

  private get settingsFile(): string { return join(this.dataDir, 'settings.json') }
  private get instancesFile(): string { return join(this.dataDir, 'instances.json') }
  private get versionsCacheFile(): string { return join(this.dataDir, 'versions-cache.json') }
  private get playtimeFile(): string { return join(this.dataDir, 'playtime.json') }
  private get versionsDir(): string { return join(this.dataDir, 'versions') }
  private get stagingDir(): string { return join(this.dataDir, 'staging') }
  private get backupsDir(): string { return join(this.dataDir, 'backups') }
  /** 删除实例时保留的模组，按版本号存放，重装同版本时自动放回 */
  private get preservedModsDir(): string { return join(this.dataDir, 'preserved-mods') }
  /** 模组同步期间目标实例原有 mods 的临时存放位置 */
  private get modSyncBackupDir(): string { return join(this.backupsDir, 'mod-sync') }

  setStateListener(listener: (state: LauncherState) => void): void {
    this.stateListener = listener
  }

  getState(): LauncherState {
    return structuredClone(this.state)
  }

  private setModSync(value: ModSyncProgress | null, force = false): void {
    this.state.modSync = value
    this.emitState(force)
  }

  /** 找出实例的 mods 目录（大小写不敏感）；不存在时返回 undefined */
  private async findModsDir(gameDir: string): Promise<string | undefined> {
    const entries = await readdir(gameDir, { withFileTypes: true }).catch(() => [])
    const hit = entries.find((entry) => entry.isDirectory() && entry.name.toLowerCase() === 'mods')
    return hit ? join(gameDir, hit.name) : undefined
  }

  /** 同盘直接改名，跨盘退回复制后删除，避免整目录复制拖慢删除/同步 */
  private async moveDirectory(from: string, to: string): Promise<void> {
    try {
      await rename(from, to)
      return
    } catch {
      /* 跨盘或目标被占用时退回复制 */
    }
    await cp(from, to, { recursive: true, force: true })
    await rm(from, { recursive: true, force: true })
  }

  private static modsKey(version: string): string {
    return versionKey(version).replace(/[^0-9a-z._-]+/g, '_').replace(/^[._-]+|[._-]+$/g, '') || 'unknown'
  }

  private emitState(force = false): void {
    if (!this.stateListener) return
    if (this.stateTimer) {
      clearTimeout(this.stateTimer)
      this.stateTimer = undefined
    }
    const send = (): void => {
      this.lastStateEmission = Date.now()
      this.stateListener?.(this.getState())
    }
    const elapsed = Date.now() - this.lastStateEmission
    if (force || elapsed >= 150) send()
    else this.stateTimer = setTimeout(send, 150 - elapsed)
  }

  private writeJson(filePath: string, value: unknown): Promise<void> {
    const content = `${JSON.stringify(value, null, 2)}\n`
    const previous = this.writeQueues.get(filePath) ?? Promise.resolve()
    const next = previous.catch(() => undefined).then(() => atomicWrite(filePath, content))
    this.writeQueues.set(filePath, next)
    return next
  }

  private persistSettings(): Promise<void> { return this.writeJson(this.settingsFile, this.state.settings) }
  private persistInstances(): Promise<void> { return this.writeJson(this.instancesFile, this.state.instances) }

  async initialize(): Promise<void> {
    await Promise.all([
      mkdir(this.dataDir, { recursive: true }),
      mkdir(this.versionsDir, { recursive: true }),
      mkdir(this.stagingDir, { recursive: true }),
      mkdir(this.backupsDir, { recursive: true })
    ])

    const candidates = defaultSaveCandidates(this.appDataDir)
    let detectedSave = candidates[0]
    let foundSaveDirectory = false
    for (const candidate of candidates) {
      if (await isFile(join(candidate, 'settings.save'))) {
        detectedSave = candidate
        break
      }
      if (!foundSaveDirectory && await isDirectory(candidate)) {
        detectedSave = candidate
        foundSaveDirectory = true
      }
    }
    const defaults = defaultSettings(this.appDataDir)
    defaults.savePath = detectedSave
    const settings = await readJsonFile(this.settingsFile)
    this.state.settings = sanitizeSettings(settings, defaults)

    const persistedInstances = await readJsonFile(this.instancesFile)
    this.state.instances = uniqueGameInstances(persistedInstances, (instance) => {
      if (instance.source === 'archive' && !isPathInside(this.versionsDir, instance.gameDir)) return false
      return isPathInside(instance.gameDir, instance.executablePath)
    })
    const validInstances: GameInstance[] = []
    for (const instance of this.state.instances) {
      if (await isFile(instance.executablePath)) validInstances.push(instance)
    }
    this.state.instances = validInstances
    await this.migrateVersionFolders()

    const selectedData = await readJsonFile(join(this.dataDir, 'selection.json'))
    const selected = isRecord(selectedData) ? stringValue(selectedData.selectedInstanceId) : ''
    this.state.selectedInstanceId = this.state.instances.some((item) => item.id === selected) ? selected : this.state.instances[0]?.id ?? ''
    if (this.state.settings.syncSaves) await this.ensureSaveSyncId()
    // 主版本实例不在时自动关闭模组同步，避免出现「开关打开但没有主版本」的矛盾状态
    if (!this.state.instances.some((item) => item.id === this.state.settings.modSourceInstanceId)) {
      this.state.settings.modSourceInstanceId = ''
      this.state.settings.modSync = false
    }
    await this.recoverModSync()

    // 历史累计游玩时长独立持久化：删除实例也不会丢，且至少不小于现存实例之和
    const playtime = await readJsonFile(this.playtimeFile)
    const savedPlaytime = isRecord(playtime) ? Math.max(0, Math.trunc(numberValue(playtime.seconds, 0))) : 0
    const instancePlaytime = this.state.instances.reduce((sum, instance) => sum + Math.max(0, instance.totalPlaySeconds), 0)
    this.state.libraryPlaySeconds = Math.max(savedPlaytime, instancePlaytime)
    await Promise.all([this.persistSettings(), this.persistInstances()])
    await this.writeJson(this.playtimeFile, { seconds: this.state.libraryPlaySeconds })
    this.emitState(true)
  }

  private selectedInstance(): GameInstance | undefined {
    return this.state.instances.find((instance) => instance.id === this.state.selectedInstanceId)
  }

  private requireInstance(id?: string): GameInstance {
    const instance = id ? this.state.instances.find((candidate) => candidate.id === id) : this.selectedInstance()
    if (!instance) throw new Error('请先选择已导入的游戏版本')
    return instance
  }

  private get saveSyncFile(): string { return join(this.dataDir, 'save-sync.json') }

  private saveBackupPath(instance: GameInstance, configPath: string): string {
    const hash = createHash('sha256').update(resolve(configPath)).digest('hex').slice(0, 16)
    return join(this.backupsDir, 'save-sync', instance.id, `${hash}.ini`)
  }

  /** 支持 steam_settings 位于 exe 旁或游戏数据子目录中的两种打包方式 */
  private async findSaveSyncConfigs(instance: GameInstance): Promise<string[]> {
    const result: string[] = []
    const visit = async (directory: string, depth: number): Promise<void> => {
      if (depth > 4) return
      const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const path = join(directory, entry.name)
        if (entry.isDirectory()) await visit(path, depth + 1)
        else if (entry.isFile() && entry.name.toLowerCase() === 'configs.user.ini' && basename(directory).toLowerCase() === 'steam_settings') {
          result.push(path)
        }
      }
    }
    await visit(instance.gameDir, 0)
    return result.sort()
  }

  /** 优先沿用当前版本的身份，其次沿用最近写入的已有存档，避免同步后看起来像进度丢失 */
  private async ensureSaveSyncId(): Promise<string> {
    if (isSteamId(this.saveSyncId)) return this.saveSyncId
    const stored = await readJsonFile(this.saveSyncFile).catch(() => null)
    const storedId = isRecord(stored) ? stringValue(stored.steamId) : ''
    if (isSteamId(storedId)) {
      this.saveSyncId = storedId
      return storedId
    }

    const selected = this.selectedInstance()
    const instances = selected ? [selected, ...this.state.instances.filter((item) => item.id !== selected.id)] : this.state.instances
    for (const instance of instances) {
      for (const configPath of await this.findSaveSyncConfigs(instance)) {
        const id = readAccountSteamId(await readFile(configPath, 'utf8').catch(() => ''))
        if (isSteamId(id)) {
          this.saveSyncId = id
          await this.writeJson(this.saveSyncFile, { steamId: id })
          return id
        }
      }
    }

    const steamRoot = join(this.state.settings.savePath, 'steam')
    const entries = await readdir(steamRoot, { withFileTypes: true }).catch(() => [])
    const candidates: { id: string; modified: number }[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !isSteamId(entry.name)) continue
      const directory = join(steamRoot, entry.name)
      if (!(await isFile(join(directory, 'profile.save'))) && !(await isFile(join(directory, 'settings.save')))) continue
      candidates.push({ id: entry.name, modified: (await stat(directory)).mtimeMs })
    }
    candidates.sort((a, b) => b.modified - a.modified)
    this.saveSyncId = candidates[0]?.id ?? DEFAULT_SYNC_STEAM_ID
    await this.writeJson(this.saveSyncFile, { steamId: this.saveSyncId })
    return this.saveSyncId
  }

  private async migrateSaveIdentity(previousId: string, sharedId: string): Promise<void> {
    if (!isSteamId(previousId) || previousId === sharedId) return
    const root = join(this.state.settings.savePath, 'steam')
    const source = assertPathInside(root, join(root, previousId))
    const target = assertPathInside(root, join(root, sharedId))
    if (!(await isDirectory(source)) || await isDirectory(target)) return
    // 仅在目标不存在时完整复制，保留原目录，也绝不覆盖已有同步存档
    await cp(source, target, { recursive: true, force: false, errorOnExist: true })
  }

  private async applySharedSave(instance: GameInstance): Promise<void> {
    const sharedId = await this.ensureSaveSyncId()
    for (const configPath of await this.findSaveSyncConfigs(instance)) {
      const original = await readFile(configPath, 'utf8')
      const previousId = readAccountSteamId(original)
      if (previousId === sharedId) continue
      const backup = this.saveBackupPath(instance, configPath)
      if (!(await isFile(backup))) await atomicWrite(backup, original)
      await this.migrateSaveIdentity(previousId, sharedId)
      const next = writeAccountSteamId(original, sharedId)
      if (next !== original) await atomicWrite(configPath, next)
    }
  }

  private async restoreIndependentSaves(): Promise<void> {
    if (this.runningGames.size > 0) throw new Error('请先关闭正在运行的游戏，再关闭存档同步')
    for (const instance of this.state.instances) {
      for (const configPath of await this.findSaveSyncConfigs(instance)) {
        const backup = this.saveBackupPath(instance, configPath)
        if (!(await isFile(backup))) continue
        const original = await readFile(backup, 'utf8')
        if (original !== await readFile(configPath, 'utf8').catch(() => '')) await atomicWrite(configPath, original)
      }
    }
  }

  private async saveRootForInstance(instance: GameInstance): Promise<string> {
    if (this.state.settings.syncSaves) return join(this.state.settings.savePath, 'steam', await this.ensureSaveSyncId())
    for (const configPath of await this.findSaveSyncConfigs(instance)) {
      const id = readAccountSteamId(await readFile(configPath, 'utf8').catch(() => ''))
      if (isSteamId(id)) return join(this.state.settings.savePath, 'steam', id)
    }
    return join(this.state.settings.savePath, 'steam', await this.ensureSaveSyncId())
  }

  /** 启动前快照同时覆盖原版与 modded 存档，不动游戏目录中的任何 Mod 文件 */
  private async createSaveSnapshot(instance: GameInstance, saveRoot: string): Promise<void> {
    if (!(await isDirectory(saveRoot))) return
    const snapshots = join(this.backupsDir, 'saves')
    const label = instance.version.replace(/[^0-9A-Za-z._-]/g, '_')
    const target = join(snapshots, `${Date.now()}-${label}`)
    await cp(saveRoot, target, { recursive: true, force: false, errorOnExist: true })
    await this.writeJson(join(target, 'snapshot.json'), {
      createdAt: now(),
      instanceId: instance.id,
      version: instance.version,
      source: saveRoot
    })
    const entries = (await readdir(snapshots, { withFileTypes: true })).filter((entry) => entry.isDirectory())
    entries.sort((a, b) => b.name.localeCompare(a.name))
    for (const entry of entries.slice(12)) await rm(join(snapshots, entry.name), { recursive: true, force: true })
  }

  private async enableFullConsole(saveRoot: string): Promise<void> {
    const filePath = join(saveRoot, 'settings.save')
    const raw = await readFile(filePath, 'utf8').catch(() => '')
    let settings: Record<string, unknown> = {}
    if (raw.trim()) {
      try {
        const parsed: unknown = JSON.parse(raw)
        if (!isRecord(parsed)) throw new Error('invalid')
        settings = parsed
      } catch {
        throw new Error('游戏设置文件无法解析，已取消启动以保护存档')
      }
    }
    if (settings.full_console === true) return
    await atomicWrite(filePath, `${JSON.stringify({ ...settings, full_console: true }, null, 2)}\n`)
  }

  private async readUnlockSummaries(saveRoot: string): Promise<UnlockSummary[]> {
    if (!(await isDirectory(saveRoot))) return []
    const files = (await walkFiles(saveRoot, 5)).filter((file) => basename(file) === 'progress.save')
    const result: UnlockSummary[] = []
    for (const file of files) {
      const value = await readJsonFile(file)
      if (!isRecord(value)) continue
      const epochs = Array.isArray(value.epochs) ? value.epochs : []
      result.push({
        path: file,
        modified: (await stat(file)).mtimeMs,
        totalUnlocks: numberValue(value.total_unlocks) ?? 0,
        epochs: epochs.length,
        unlockedEpochs: epochs.filter((epoch) => isRecord(epoch) && (epoch.state === 'revealed' || epoch.state === 'obtained')).length,
        cards: Array.isArray(value.discovered_cards) ? value.discovered_cards.length : 0,
        relics: Array.isArray(value.discovered_relics) ? value.discovered_relics.length : 0,
        potions: Array.isArray(value.discovered_potions) ? value.discovered_potions.length : 0
      })
    }
    return result
  }

  /** 自动输入后读取真实 progress.save；没有数据变化时只记为未确认，不虚报成功 */
  private async runUnlockAll(pid: number, instance: GameInstance, saveRoot: string): Promise<void> {
    const before = await this.readUnlockSummaries(saveRoot)
    let output = ''
    let inputFailed = false
    try {
      const script = join(this.dataDir, 'unlock-console.ps1')
      await atomicWrite(script, UNLOCK_CONSOLE_SCRIPT)
      output = await new Promise<string>((resolveOutput, reject) => {
        const process = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-GamePid', String(pid)], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        })
        let stdout = ''
        let stderr = ''
        process.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
        process.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
        process.on('error', reject)
        process.on('exit', (code) => code === 0 ? resolveOutput(stdout.trim()) : reject(new Error(stderr.trim() || `控制台脚本退出码 ${code}`)))
      })
    } catch (error) {
      inputFailed = true
      output = error instanceof Error ? error.message : String(error)
    }

    let after = await this.readUnlockSummaries(saveRoot)
    if (!inputFailed) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const previous = new Map(before.map((item) => [item.path, item.modified]))
        if (after.some((item) => previous.get(item.path) !== item.modified)) break
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 1500))
        after = await this.readUnlockSummaries(saveRoot)
      }
    }
    const previous = new Map(before.map((item) => [item.path, item]))
    const verified = after.some((item) => {
      const old = previous.get(item.path)
      return item.epochs > 0 && item.unlockedEpochs === item.epochs && old?.modified !== item.modified
    })
    const alreadyUnlocked = !verified && after.some((item) => item.epochs > 0 && item.unlockedEpochs === item.epochs)
    await this.writeJson(join(this.dataDir, 'unlock-status.json'), {
      at: now(),
      pid,
      instanceId: instance.id,
      version: instance.version,
      status: inputFailed ? 'input-failed' : verified ? 'verified' : alreadyUnlocked ? 'already-unlocked' : 'unconfirmed',
      output,
      before,
      after
    })
  }

  /** 拉取远端三张版本表（某一路失败返回 null，由 parseMaozhanVersions 兜底） */
  private async fetchRemoteVersionDocs(): Promise<RemoteVersion[]> {
    try {
      const [versionDoc, datesDoc, channelDoc] = await Promise.all([
        requestJson(STS2_VERSION_URL, { timeoutMs: 15_000 }).catch(() => null),
        requestJson(STS2_DATES_URL, { timeoutMs: 15_000 }).catch(() => null),
        requestJson(VERSIONS_URL, { timeoutMs: 15_000 }).catch(() => null)
      ])
      return parseMaozhanVersions(versionDoc, datesDoc, channelDoc)
    } catch {
      return []
    }
  }

  async fetchVersions(): Promise<RemoteVersion[]> {
    const parsed = await this.fetchRemoteVersionDocs()
    const cached = parseRemoteVersions(await readJsonFile(this.versionsCacheFile).catch(() => null))
    const merged = mergeVersionLists(parsed, cached)
    if (!merged.length) return structuredClone(FALLBACK_VERSIONS)
    if (parsed.length) void this.writeJson(this.versionsCacheFile, merged).catch(() => undefined)
    return merged
  }

  async importGame(): Promise<ActionResult> {
    const window = this.getWindow()
    if (!window) throw new Error('窗口不可用')
    const picked = await dialog.showOpenDialog(window, {
      title: '导入 Slay the Spire 2',
      properties: ['openFile'],
      filters: [{ name: '游戏程序或压缩包', extensions: ['exe', 'zip'] }]
    })
    if (picked.canceled || !picked.filePaths[0]) return { state: this.getState(), message: '已取消导入' }
    const selected = picked.filePaths[0]
    const extension = extname(selected).toLowerCase()
    if (!['.exe', '.zip'].includes(extension) || !(await isFile(selected))) throw new Error('请选择有效的 exe 或 zip 文件')

    const instance = extension === '.exe'
      ? this.makeGameInstance(randomUUID(), resolve(selected), 'imported')
      : await this.installFromArchive(selected)
    await this.registerInstance(instance)
    return { state: this.getState(), message: `已导入 ${instance.name}` }
  }

  private async installFromArchive(archivePath: string, versionHint = '', channelHint: GameChannel = 'public', releaseDate = '', gameBranch = ''): Promise<GameInstance> {
    const staging = join(this.stagingDir, `game-${randomUUID()}`)
    const extracted = join(staging, 'extracted')
    await mkdir(extracted, { recursive: true })
    try {
      if (/\.rar$/i.test(archivePath)) {
        await this.withExtractionLock(() => extractRar(archivePath, { dir: extracted }))
      } else await extractZip(archivePath, { dir: extracted })
      const executable = await this.findGameExecutable(extracted)
      if (!executable) throw new Error('压缩包中未找到可启动的游戏 exe')
      const gameRoot = dirname(executable)
      const inferred = inferGameRelease(gameRoot)
      const release = {
        version: versionHint || inferred.version,
        channel: channelHint,
        releaseDate,
        gameBranch: gameBranch || (channelHint === 'history' ? '' : channelHint)
      }
      // 同版本已存在启动器管理的安装时直接覆盖，避免重装后出现两个相同版本
      const existing = this.state.instances.find((item) =>
        item.source === 'archive' &&
        versionKey(item.version) === versionKey(release.version) &&
        item.channel === release.channel
      )
      if (existing && this.runningGames.has(existing.id)) throw new Error('该版本正在运行，无法覆盖安装')
      const id = existing?.id ?? randomUUID()
      const target = existing
        ? assertPathInside(this.versionsDir, existing.gameDir)
        : assertPathInside(this.versionsDir, join(this.versionsDir, await this.versionFolderName(release.version, release.channel)))
      if (existing && dirname(target) !== resolve(this.versionsDir)) throw new Error('归档实例路径校验失败')
      await mkdir(this.versionsDir, { recursive: true })
      const previous = existing ? join(this.backupsDir, 'versions', `${id}-${Date.now()}`) : ''
      if (existing) {
        await mkdir(dirname(previous), { recursive: true })
        await rename(target, previous)
      }
      try {
        await rename(gameRoot, target)
      } catch (error) {
        if (existing) await rename(previous, target).catch(() => undefined)
        throw error
      }
      const instance = this.makeGameInstance(id, join(target, basename(executable)), 'archive', release)
      if (existing) {
        instance.name = existing.name
        instance.installedAt = existing.installedAt
        instance.lastPlayedAt = existing.lastPlayedAt
        instance.totalPlaySeconds = existing.totalPlaySeconds
      }
      if (!(await isFile(instance.executablePath))) {
        if (existing) {
          await rm(target, { recursive: true, force: true }).catch(() => undefined)
          await rename(previous, target).catch(() => undefined)
        }
        throw new Error('移动后的游戏程序校验失败')
      }
      if (previous) {
        // 覆盖安装时把旧包里的 mods 挪进新目录，避免重装一次模组全丢
        const oldMods = await this.findModsDir(previous)
        if (oldMods && !(await this.findModsDir(instance.gameDir))) {
          await this.moveDirectory(oldMods, join(instance.gameDir, 'mods')).catch(() => undefined)
        }
        await rm(previous, { recursive: true, force: true }).catch(() => undefined)
      }
      await this.restorePreservedMods(instance)
      return instance
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** 版本目录直接用游戏版本号命名，例如 STS2_0.111.1，方便用户直接辨认 */
  private async versionFolderName(version: string, _channel: GameChannel): Promise<string> {
    const label = version
      .replace(/^v/i, '')
      .replace(/[^0-9A-Za-z._-]+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '') || 'unknown'
    const base = `STS2_${label}`
    let candidate = base
    let index = 2
    for (;;) {
      const occupied = this.state.instances.some(
        (item) => item.source === 'archive' && resolve(item.gameDir) === resolve(join(this.versionsDir, candidate))
      )
      if (!occupied && !(await isDirectory(join(this.versionsDir, candidate)))) return candidate
      candidate = `${base}_${index}`
      index += 1
    }
  }

  /** 旧目录名（UUID、STS2_x_beta）统一迁移成 STS2_<版本号> */
  private async migrateVersionFolders(): Promise<void> {
    let changed = false
    for (const instance of this.state.instances) {
      if (instance.source !== 'archive') continue
      const current = resolve(instance.gameDir)
      if (dirname(current) !== resolve(this.versionsDir)) continue
      const currentName = basename(current)
      if (/^STS2_/i.test(currentName) && !/_beta$/i.test(currentName)) continue
      const legacyBeta = /_beta$/i.test(currentName)
      const targetName = legacyBeta
        ? currentName.replace(/_beta$/i, '')
        : await this.versionFolderName(instance.version, instance.channel)
      const target = join(this.versionsDir, targetName)
      if (await isDirectory(target)) continue
      try {
        await rename(current, target)
      } catch {
        continue
      }
      const tail = instance.executablePath.slice(current.length).replace(/^[\\/]+/, '')
      instance.gameDir = target
      instance.executablePath = join(target, tail)
      changed = true
    }
    if (changed) await this.persistInstances()
  }

  private async registerInstance(instance: GameInstance): Promise<void> {
    this.state.instances = [...this.state.instances.filter((item) => resolve(item.executablePath) !== resolve(instance.executablePath)), instance]
    this.state.selectedInstanceId = instance.id
    await Promise.all([
      this.persistInstances(),
      this.writeJson(join(this.dataDir, 'selection.json'), { selectedInstanceId: instance.id })
    ])
    this.emitState(true)
  }

  private makeGameInstance(
    id: string,
    executablePath: string,
    source: GameInstance['source'],
    release: { version: string; channel: GameChannel; releaseDate?: string; gameBranch?: string } = inferGameRelease(dirname(executablePath))
  ): GameInstance {
    const gameDir = dirname(executablePath)
    return {
      id,
      name: 'Slay the Spire 2',
      version: release.version,
      channel: release.channel,
      releaseDate: release.releaseDate || undefined,
      gameBranch: release.gameBranch ? normalizeGameBranch(release.gameBranch) : undefined,
      gameDir,
      executablePath,
      installedAt: now(),
      totalPlaySeconds: 0,
      source
    }
  }

  private async findGameExecutable(root: string): Promise<string | undefined> {
    const executables = (await walkFiles(root)).filter((file) => extname(file).toLowerCase() === '.exe')
    const rank = (file: string): number => {
      const name = basename(file).toLowerCase()
      if (name === 'slaythespire2.exe') return 0
      if (name === 'sts2.exe') return 1
      if (/^(?:unins|uninstall|crash|setup|installer)/.test(name)) return 3
      return 2
    }
    executables.sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b))
    return executables[0]
  }

  async selectVersion(id: string): Promise<LauncherState> {
    const instance = this.requireInstance(safeId(id, '实例 ID'))
    this.state.selectedInstanceId = instance.id
    await Promise.all([
      this.persistInstances(),
      this.writeJson(join(this.dataDir, 'selection.json'), { selectedInstanceId: id })
    ])
    this.emitState(true)
    return this.getState()
  }

  async removeVersion(id: string): Promise<ActionResult> {
    const instance = this.requireInstance(safeId(id, '实例 ID'))
    if (this.runningGames.has(id)) throw new Error('游戏正在运行，不能移除该实例')
    // 先保住 mods，再删安装目录；存档在游戏自己的目录里、游玩时长在 playtime.json 里，都不受影响
    const keptMods = instance.source === 'archive' ? await this.preserveInstanceMods(instance) : false
    if (instance.source === 'archive') {
      const managedRoot = assertPathInside(this.versionsDir, instance.gameDir)
      if (dirname(managedRoot) !== resolve(this.versionsDir)) throw new Error('归档实例路径校验失败')
      await rm(managedRoot, { recursive: true, force: false })
    }
    this.state.instances = this.state.instances.filter((item) => item.id !== id)
    if (this.state.selectedInstanceId === id) this.state.selectedInstanceId = this.state.instances[0]?.id ?? ''
    if (this.state.settings.modSourceInstanceId === id) {
      this.state.settings.modSourceInstanceId = ''
      this.state.settings.modSync = false
      await this.persistSettings()
    }
    // 一并清掉该版本的下载包与存档配置备份，避免卸载后仍占几个 G
    await this.removeVersionLeftovers(instance)
    await Promise.all([
      this.persistInstances(),
      this.writeJson(join(this.dataDir, 'selection.json'), { selectedInstanceId: this.state.selectedInstanceId })
    ])
    this.emitState(true)
    if (instance.source !== 'archive') return { state: this.getState(), message: '已移除登记；外部游戏目录、模组、存档与游玩时长都保留' }
    return {
      state: this.getState(),
      message: keptMods ? '已移除实例与安装包；模组、存档与游玩时长已保留' : '已移除实例与安装包；存档与游玩时长已保留'
    }
  }

  /** 删除实例前把 mods 挪到 preserved-mods/<版本号>，重装同版本时自动放回 */
  private async preserveInstanceMods(instance: GameInstance): Promise<boolean> {
    const mods = await this.findModsDir(instance.gameDir)
    if (!mods) return false
    const entries = await readdir(mods).catch(() => [])
    if (entries.length === 0) return false
    const target = join(this.preservedModsDir, LauncherService.modsKey(instance.version))
    await rm(target, { recursive: true, force: true }).catch(() => undefined)
    await mkdir(this.preservedModsDir, { recursive: true })
    await this.moveDirectory(mods, target)
    return true
  }

  private async restorePreservedMods(instance: GameInstance): Promise<void> {
    const preserved = join(this.preservedModsDir, LauncherService.modsKey(instance.version))
    if (!(await isDirectory(preserved))) return
    if (await this.findModsDir(instance.gameDir)) return
    await this.moveDirectory(preserved, join(instance.gameDir, 'mods')).catch(() => undefined)
  }

  /** 把模组同步期间的临时备份放回实例（上次启动异常退出时留下的） */
  private async recoverModSyncBackup(instance: GameInstance): Promise<void> {
    const backup = join(this.modSyncBackupDir, instance.id)
    if (!(await isDirectory(backup))) return
    const current = await this.findModsDir(instance.gameDir)
    if (current) await rm(current, { recursive: true, force: true }).catch(() => undefined)
    await this.moveDirectory(backup, join(instance.gameDir, 'mods')).catch(() => undefined)
  }

  private async recoverModSync(): Promise<void> {
    const entries = await readdir(this.modSyncBackupDir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const instance = this.state.instances.find((item) => item.id === entry.name)
      if (instance) await this.recoverModSyncBackup(instance)
    }
  }

  /** 移除实例时把所有属于它的产物一并清掉：安装包、配置备份、快照 */
  private async removeVersionLeftovers(instance: GameInstance): Promise<void> {
    await rm(join(this.backupsDir, 'save-sync', instance.id), { recursive: true, force: true }).catch(() => undefined)
    await rm(join(this.modSyncBackupDir, instance.id), { recursive: true, force: true }).catch(() => undefined)

    const versionBackups = await readdir(join(this.backupsDir, 'versions'), { withFileTypes: true }).catch(() => [])
    await Promise.all(
      versionBackups
        .filter((entry) => entry.isDirectory() && entry.name.startsWith(`${instance.id}-`))
        .map((entry) => rm(join(this.backupsDir, 'versions', entry.name), { recursive: true, force: true }).catch(() => undefined))
    )

    const savesRoot = join(this.backupsDir, 'saves')
    const snapshots = await readdir(savesRoot, { withFileTypes: true }).catch(() => [])
    for (const entry of snapshots) {
      if (!entry.isDirectory()) continue
      const directory = join(savesRoot, entry.name)
      const meta = await readJsonFile(join(directory, 'snapshot.json')).catch(() => null)
      if (isRecord(meta) && stringValue(meta.instanceId) === instance.id) {
        await rm(directory, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }

  /** 模组同步：把主版本的 mods 复制到当前实例，返回退出游戏后需要执行的还原动作 */
  private async applyModSync(instance: GameInstance): Promise<{ restore?: () => Promise<void>; note: string }> {
    if (!this.state.settings.modSync) return { note: '' }
    const source = this.state.instances.find((item) => item.id === this.state.settings.modSourceInstanceId)
    if (!source) throw new Error('模组同步已开启，但主版本实例不存在；请到设置里重新选择主版本')
    if (source.id === instance.id) return { note: '' }
    const sourceMods = await this.findModsDir(source.gameDir)
    if (!sourceMods) return { note: '主版本没有 mods 文件夹，已跳过模组同步' }

    this.setModSync({
      instanceId: instance.id,
      sourceVersion: source.version,
      targetVersion: instance.version,
      phase: 'scanning',
      copiedBytes: 0,
      totalBytes: 0,
      copiedFiles: 0,
      totalFiles: 0
    }, true)

    const files = await walkFiles(sourceMods)
    const plan: { path: string; size: number }[] = []
    let totalBytes = 0
    for (const file of files) {
      const size = (await stat(file).catch(() => null))?.size ?? 0
      plan.push({ path: file, size })
      totalBytes += size
    }
    if (plan.length === 0) {
      this.setModSync(null, true)
      return { note: '主版本的 mods 文件夹为空，已跳过模组同步' }
    }
    this.setModSync({
      instanceId: instance.id,
      sourceVersion: source.version,
      targetVersion: instance.version,
      phase: 'copying',
      copiedBytes: 0,
      totalBytes,
      copiedFiles: 0,
      totalFiles: plan.length
    }, true)

    // 上次异常退出可能留下临时备份，先还原，避免把它误删
    await this.recoverModSyncBackup(instance)
    const targetMods = (await this.findModsDir(instance.gameDir)) ?? join(instance.gameDir, 'mods')
    const backup = join(this.modSyncBackupDir, instance.id)
    let hadMods = false
    if (await isDirectory(targetMods)) {
      await mkdir(this.modSyncBackupDir, { recursive: true })
      await this.moveDirectory(targetMods, backup)
      hadMods = true
    }

    // 退出游戏后删掉复制来的 mods，再把该版本原来的 mods 放回去
    const restore = async (): Promise<void> => {
      const current = await this.findModsDir(instance.gameDir)
      if (current) await rm(current, { recursive: true, force: true })
      if (hadMods && await isDirectory(backup)) await this.moveDirectory(backup, join(instance.gameDir, 'mods'))
    }

    try {
      let copiedBytes = 0
      let copiedFiles = 0
      for (const file of plan) {
        const destination = join(targetMods, relative(sourceMods, file.path))
        await mkdir(dirname(destination), { recursive: true })
        await cp(file.path, destination, { force: true })
        copiedBytes += file.size
        copiedFiles += 1
        this.state.modSync = {
          instanceId: instance.id,
          sourceVersion: source.version,
          targetVersion: instance.version,
          phase: 'copying',
          copiedBytes,
          totalBytes,
          copiedFiles,
          totalFiles: plan.length
        }
        this.emitState()
      }
      this.emitState(true)
      return { restore, note: `已从主版本 ${source.version} 同步 ${plan.length} 个模组文件，退出后还原` }
    } catch (error) {
      await restore().catch(() => undefined)
      this.setModSync(null, true)
      throw error
    }
  }

  async launchGame(): Promise<ActionResult> {
    if (this.state.modSync) throw new Error('正在同步模组，请稍候再启动')
    const instance = this.requireInstance()
    if (this.runningGames.has(instance.id)) return { state: this.getState(), message: '该游戏实例已在运行' }
    if (this.state.settings.syncSaves && this.runningGames.size > 0) throw new Error('已有游戏正在运行；共用存档时请先关闭当前游戏')
    if (!isPathInside(instance.gameDir, instance.executablePath) || !(await isFile(instance.executablePath))) throw new Error('游戏程序不存在或路径无效')
    if (this.state.settings.syncSaves) await this.applySharedSave(instance)
    let saveRoot = ''
    if (this.state.settings.syncSaves || this.state.settings.unlockAll) {
      saveRoot = await this.saveRootForInstance(instance)
      await this.createSaveSnapshot(instance, saveRoot)
    }
    if (this.state.settings.unlockAll) await this.enableFullConsole(saveRoot)
    // 模组同步完成后再真正启动游戏
    const sync = await this.applyModSync(instance)
    this.setModSync(null, true)
    const child = spawn(instance.executablePath, [], {
      cwd: instance.gameDir,
      stdio: 'ignore',
      windowsHide: false,
      env: { ...process.env }
    })
    try {
      await new Promise<void>((resolveSpawn, rejectSpawn) => {
        const onError = (error: Error): void => rejectSpawn(error)
        child.once('error', onError)
        child.once('spawn', () => {
          child.off('error', onError)
          resolveSpawn()
        })
      })
    } catch (error) {
      await sync.restore?.().catch(() => undefined)
      throw error
    }
    const running: RunningGame = { child, startedAt: Date.now(), instanceId: instance.id }
    this.runningGames.set(instance.id, running)
    // 运行期间每分钟落盘一次游玩时长，避免启动器被强杀时丢失统计
    if (!this.playFlushTimer) {
      this.playFlushTimer = setInterval(() => { void this.flushRunningGames().catch(() => undefined) }, 60_000)
    }
    instance.lastPlayedAt = now()
    this.state.gameRunning = true
    await this.persistInstances()
    this.emitState(true)

    let settled = false
    const finish = async (spawnError?: Error): Promise<void> => {
      if (settled) return
      settled = true
      this.runningGames.delete(instance.id)
      const delta = Math.max(0, Math.round((Date.now() - running.startedAt) / 1000))
      const current = this.state.instances.find((candidate) => candidate.id === instance.id)
      if (current) current.totalPlaySeconds += delta
      this.state.libraryPlaySeconds += delta
      this.state.gameRunning = this.runningGames.size > 0
      if (this.runningGames.size === 0 && this.playFlushTimer) {
        clearInterval(this.playFlushTimer)
        this.playFlushTimer = undefined
      }
      await Promise.all([
        this.persistInstances().catch(() => undefined),
        this.writeJson(this.playtimeFile, { seconds: this.state.libraryPlaySeconds }).catch(() => undefined)
      ])
      // 游戏结束后把该版本原来的 mods 还原
      await sync.restore?.().catch(() => undefined)
      this.emitState(true)
      if (spawnError) console.error(`游戏进程异常: ${spawnError.message}`)
    }
    child.once('error', (error) => { void finish(error) })
    child.once('exit', () => { void finish() })
    if (this.state.settings.unlockAll && child.pid) {
      void this.runUnlockAll(child.pid, instance, saveRoot).catch(async (error) => {
        await this.writeJson(join(this.dataDir, 'unlock-status.json'), {
          at: now(), instanceId: instance.id, version: instance.version, status: 'error',
          output: error instanceof Error ? error.message : String(error)
        }).catch(() => undefined)
      })
    }
    const message = this.state.settings.unlockAll ? `已启动 ${instance.name}；游戏载入后自动全解锁` : `已启动 ${instance.name}`
    return { state: this.getState(), message: sync.note ? `${message}；${sync.note}` : message }
  }

  async updateSettings(patch: Partial<LauncherSettings>): Promise<ActionResult> {
    if (!isRecord(patch)) throw new Error('设置参数无效')
    const next = { ...this.state.settings }
    if (patch.savePath !== undefined) next.savePath = validateAbsolutePath(patch.savePath, '存档')
    if (patch.theme !== undefined) {
      if (patch.theme !== 'light' && patch.theme !== 'dark') throw new Error('主题设置无效')
      next.theme = patch.theme
    }
    if (patch.autoCheckUpdates !== undefined) next.autoCheckUpdates = patch.autoCheckUpdates === true
    if (patch.checkAppUpdates !== undefined) next.checkAppUpdates = patch.checkAppUpdates === true
    if (patch.syncSaves !== undefined) {
      const enabled = patch.syncSaves === true
      if (enabled) await this.ensureSaveSyncId()
      else if (this.state.settings.syncSaves) await this.restoreIndependentSaves()
      next.syncSaves = enabled
    }
    if (patch.unlockAll !== undefined) next.unlockAll = patch.unlockAll === true
    if (patch.modSourceInstanceId !== undefined) {
      const id = typeof patch.modSourceInstanceId === 'string' ? patch.modSourceInstanceId : ''
      if (id && !this.state.instances.some((item) => item.id === id)) throw new Error('主版本实例不存在')
      next.modSourceInstanceId = id
      if (!id) next.modSync = false
    }
    if (patch.modSync !== undefined) {
      const enabled = patch.modSync === true
      if (enabled) {
        if (!this.state.instances.some((item) => item.id === next.modSourceInstanceId)) throw new Error('请先选择一个主版本实例，再开启模组同步')
        if (this.runningGames.size > 0) throw new Error('游戏正在运行，无法开启模组同步')
      }
      next.modSync = enabled
    }
    this.state.settings = next
    await this.persistSettings()
    this.emitState(true)
    return { state: this.getState(), message: '设置已保存' }
  }

  private async fetchAppUpdate(): Promise<AppUpdateInfo | null> {
    let raw: unknown = null
    let lastError: unknown = null
    // 开发时可用 MAOMA_UPDATE_URL 指向本地 JSON 调试更新弹窗；打包后忽略该变量
    const urls = !app.isPackaged && process.env.MAOMA_UPDATE_URL
      ? [process.env.MAOMA_UPDATE_URL]
      : [APP_UPDATE_URL, APP_UPDATE_MIRROR_URL]
    for (const url of urls) {
      try {
        raw = await requestJson(url, { timeoutMs: 8_000 })
        break
      } catch (error) {
        lastError = error
      }
    }
    if (raw === null) throw lastError instanceof Error ? lastError : new Error('检查更新失败')
    this.updateCheckedAt = Date.now()
    return parseAppUpdate(raw, this.appVersion, `win-${process.arch}`)
  }

  /** 用户点过「稍后」的版本不再主动弹窗；低于 minSupported 的强制更新除外 */
  private visibleAppUpdate(info: AppUpdateInfo | null): AppUpdateInfo | null {
    if (!info) return null
    const skipped = versionKey(this.state.settings.skippedUpdateVersion)
    if (!info.force && skipped && versionKey(info.latest) === skipped) return null
    return info
  }

  async checkAppUpdate(): Promise<ActionResult> {
    const info = await this.fetchAppUpdate()
    const visible = this.visibleAppUpdate(info)
    this.state.appUpdate = visible
    this.emitState(true)
    if (!info) return { state: this.getState(), message: '当前已是最新版本' }
    if (!visible) return { state: this.getState(), message: `已跳过 v${info.latest} 的提醒` }
    return { state: this.getState(), message: `发现新版本 v${info.latest}` }
  }

  async skipAppUpdate(version: string): Promise<LauncherState> {
    const target = version.trim().replace(/^v/i, '')
    if (target) {
      this.state.settings.skippedUpdateVersion = target
      await this.persistSettings()
    }
    if (this.state.appUpdate && versionKey(this.state.appUpdate.latest) === versionKey(target)) {
      this.state.appUpdate = null
    }
    this.emitState(true)
    return this.getState()
  }

  /** 启动后自动检查：设置关闭或 6 小时内检查过则直接返回，失败静默 */
  async autoCheckAppUpdate(): Promise<void> {
    if (!this.state.settings.checkAppUpdates) return
    if (this.updateCheckedAt && Date.now() - this.updateCheckedAt < 6 * 60 * 60 * 1000) return
    try {
      this.state.appUpdate = this.visibleAppUpdate(await this.fetchAppUpdate())
      this.emitState(true)
    } catch {
      /* 网络不可用时保持静默，不打扰启动 */
    }
  }

  async choosePath(kind: 'save'): Promise<ActionResult> {
    const window = this.getWindow()
    if (!window) throw new Error('窗口不可用')
    if (kind !== 'save') throw new Error('路径类型无效')
    const result = await dialog.showOpenDialog(window, {
      title: '选择存档目录',
      properties: ['openDirectory', 'createDirectory']
    })
    const path = result.filePaths[0]
    if (result.canceled || !path) return { state: this.getState(), message: '已取消选择' }
    return this.updateSettings({ savePath: path })
  }

  async openPath(kind: 'game' | 'saves' | 'data'): Promise<void> {
    let path: string
    if (kind === 'game') path = this.requireInstance().gameDir
    else if (kind === 'saves') path = this.state.settings.savePath
    else if (kind === 'data') path = this.dataDir
    else throw new Error('目录类型无效')
    if (kind !== 'game') await mkdir(path, { recursive: true })
    const error = await shell.openPath(path)
    if (error) throw new Error(error)
  }

  async openExternal(url: string): Promise<void> {
    let parsed: URL
    try { parsed = new URL(url) } catch { throw new Error('链接无效') }
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('只允许 HTTP(S) 链接')
    await shell.openExternal(parsed.toString())
  }

  async flushRunningGames(): Promise<void> {
    let delta = 0
    for (const running of this.runningGames.values()) {
      const instance = this.state.instances.find((candidate) => candidate.id === running.instanceId)
      const seconds = Math.max(0, Math.round((Date.now() - running.startedAt) / 1000))
      if (instance) instance.totalPlaySeconds += seconds
      delta += seconds
      running.startedAt = Date.now()
    }
    if (delta > 0) this.state.libraryPlaySeconds += delta
    await Promise.all([
      this.persistInstances(),
      this.writeJson(this.playtimeFile, { seconds: this.state.libraryPlaySeconds })
    ])
  }
}

let mainWindow: BrowserWindow | undefined
let service: LauncherService | undefined
/** 启动游戏后强制铺满工作区的状态（此时窗口并非系统最大化） */
let windowChromeFull = false

function trustedSender(event: IpcMainInvokeEvent): boolean {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame?.parent) return false
  const senderUrl = event.senderFrame?.url ?? event.sender.getURL()
  try {
    const url = new URL(senderUrl)
    const developmentUrl = process.env.ELECTRON_RENDERER_URL
    if (developmentUrl && !app.isPackaged) return url.origin === new URL(developmentUrl).origin
    return url.protocol === 'file:' && resolve(fileURLToPath(url)) === resolve(RENDERER_INDEX)
  } catch {
    return false
  }
}

function registerIpc(): void {
  const handlers: { [K in keyof MaomaApi as K extends 'onState' | 'onWindowState' ? never : K]: (...args: never[]) => unknown } = {
    getState: () => service!.getState(),
    fetchVersions: () => service!.fetchVersions(),
    importGame: () => service!.importGame(),
    removeVersion: (id) => service!.removeVersion(id),
    selectVersion: (id) => service!.selectVersion(id),
    launchGame: () => service!.launchGame(),
    updateSettings: (patch) => service!.updateSettings(patch),
    checkAppUpdate: () => service!.checkAppUpdate(),
    skipAppUpdate: (version) => service!.skipAppUpdate(version),
    choosePath: (kind) => service!.choosePath(kind),
    openPath: (kind) => service!.openPath(kind),
    openExternal: (url) => service!.openExternal(url),
    minimize: () => mainWindow?.minimize(),
    close: () => mainWindow?.close()
  }
  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle(`maoma:${method}`, async (event, ...args) => {
      if (!trustedSender(event) || !service) throw new Error('不受信任的 IPC 调用')
      return await (handler as (...values: unknown[]) => unknown)(...args)
    })
  }
}

async function createWindow(): Promise<void> {
  const workArea = screen.getPrimaryDisplay().workAreaSize
  // 默认小窗；用户手动拖过尺寸后记住上次的大小
  const saved = await readJsonFile(join(app.getPath('userData'), 'window.json')).catch(() => null)
  const savedWidth = isRecord(saved) ? Math.trunc(numberValue(saved.width, 0)) : 0
  const savedHeight = isRecord(saved) ? Math.trunc(numberValue(saved.height, 0)) : 0
  const preferredWidth = savedWidth >= 680 ? savedWidth : 850
  const preferredHeight = savedHeight >= 480 ? savedHeight : 680
  const winWidth = Math.min(preferredWidth, workArea.width - 48)
  const winHeight = Math.min(preferredHeight, workArea.height - 48)

  mainWindow = new BrowserWindow({
    width: winWidth,
    height: winHeight,
    minWidth: Math.min(880, winWidth),
    minHeight: Math.min(700, winHeight),
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: true,
    thickFrame: true,
    roundedCorners: true,
    // 启动器不允许手动最大化/双击标题栏最大化，只在启动游戏时自动放大
    maximizable: false,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  })

  // 圆角由渲染层绘制，最大化/全屏时要交还给系统矩形边界
  const sendWindowState = (): void => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (!mainWindow.webContents.isDestroyed()) {
      mainWindow.webContents.send('maoma:window-state', {
        maximized: mainWindow.isMaximized() || windowChromeFull,
        fullScreen: mainWindow.isFullScreen()
      })
    }
  }
  mainWindow.on('maximize', sendWindowState)
  mainWindow.on('unmaximize', sendWindowState)
  mainWindow.on('enter-full-screen', sendWindowState)
  mainWindow.on('leave-full-screen', sendWindowState)
  mainWindow.webContents.on('did-finish-load', sendWindowState)

  mainWindow.on('closed', () => { mainWindow = undefined })
  mainWindow.on('close', () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMaximized() || windowChromeFull) return
    const bounds = mainWindow.getBounds()
    void atomicWrite(
      join(app.getPath('userData'), 'window.json'),
      `${JSON.stringify({ width: bounds.width, height: bounds.height }, null, 2)}\n`
    ).catch(() => undefined)
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => undefined)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const developmentOrigin = process.env.ELECTRON_RENDERER_URL ? new URL(process.env.ELECTRON_RENDERER_URL).origin : ''
    let allowed = false
    try {
      const target = new URL(url)
      allowed = developmentOrigin && !app.isPackaged
        ? target.origin === developmentOrigin
        : target.protocol === 'file:' && resolve(fileURLToPath(target)) === resolve(RENDERER_INDEX)
    } catch { allowed = false }
    if (!allowed) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(() => undefined)
    }
  })
  mainWindow.once('ready-to-show', () => mainWindow?.show())
  if (process.env.ELECTRON_RENDERER_URL && !app.isPackaged) await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await mainWindow.loadFile(RENDERER_INDEX)
}

app.whenReady().then(async () => {
  service = new LauncherService(app.getPath('userData'), app.getPath('appData'), app.getVersion(), () => mainWindow)
  await service.initialize()
  service.setStateListener((state) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(STATE_EVENT, state)
  })
  registerIpc()
  await createWindow()
  // 延迟到首屏渲染完成后再查，避免和版本列表请求抢带宽
  setTimeout(() => { void service?.autoCheckAppUpdate() }, 4_000)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow()
  })
}).catch((error) => {
  console.error('启动器初始化失败', error)
  app.quit()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

let readyToQuit = false
app.on('before-quit', (event) => {
  if (!service || readyToQuit) return
  event.preventDefault()
  void service.flushRunningGames().catch(() => undefined).then(() => {
    readyToQuit = true
    app.quit()
  })
})
