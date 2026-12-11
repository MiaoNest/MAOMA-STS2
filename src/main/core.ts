import { basename, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import type {
  AppUpdateInfo,
  GameChannel,
  GameInstance,
  LauncherSettings,
  RemoteVersion
} from '../shared/types'

export const VERSIONS_URL = 'https://raw.githubusercontent.com/MiaoNest/MAOMA-STS2/main/versions.json'
/** 启动器自身更新信息；主源不可达时回退到 jsDelivr 镜像 */
export const APP_UPDATE_URL = 'https://raw.githubusercontent.com/MiaoNest/MAOMA-STS2/main/launcher-update.json'
export const APP_UPDATE_MIRROR_URL = 'https://cdn.jsdelivr.net/gh/MiaoNest/MAOMA-STS2@main/launcher-update.json'
export const MAOZHAN_RAW = 'https://raw.githubusercontent.com/MiaoNest/maozhan-local-updates/main'
export const STS2_VERSION_URL = `${MAOZHAN_RAW}/sts2version.json`
export const STS2_DATES_URL = `${MAOZHAN_RAW}/sts2-dates.json`
export const FALLBACK_VERSIONS: RemoteVersion[] = [
  {
    version: 'v0.115.0',
    channel: 'public-beta',
    date: '2026-12-11',
    title: '公开测试版',
    description: '抢先体验最新特性，可能存在不稳定因素。'
  },
  {
    version: 'v0.114.0',
    channel: 'public-beta',
    date: '2026-11-25',
    title: '公开测试版',
    description: '抢先体验最新特性，可能存在不稳定因素。'
  },
  {
    version: 'v0.111.1',
    channel: 'public',
    date: '2026-11-14',
    title: '稳定版',
    description: '官方稳定版本，推荐大多数玩家使用。'
  }
]

export function parseRemoteVersions(value: unknown): RemoteVersion[] {
  const source = Array.isArray(value) ? value : isRecord(value) && Array.isArray(value.versions) ? value.versions : []
  const versions: RemoteVersion[] = []
  for (const entry of source) {
    if (!isRecord(entry) || typeof entry.version !== 'string' || !isGameChannel(entry.channel)) continue
    const gameBranch = entryGameBranch(entry)
    versions.push({
      version: entry.version,
      channel: entry.channel,
      ...(gameBranch ? { gameBranch } : {}),
      date: stringValue(entry.date),
      title: stringValue(entry.title, entry.version),
      description: stringValue(entry.description)
    })
  }
  return versions
}

function compareVersion(a: string, b: string): number {
  const parse = (value: string): number[] => value.replace(/^v/i, '').split('.').map((part) => Number.parseInt(part, 10) || 0)
  const pa = parse(a)
  const pb = parse(b)
  for (let index = 0; index < Math.max(pa.length, pb.length); index += 1) {
    const left = pa[index] ?? 0
    const right = pb[index] ?? 0
    if (left !== right) return left - right
  }
  return 0
}

/**
 * 版本分类以「明确声明」优先：versions.json 的 channel > sts2version.json 的 official/beta，
 * 都没有声明的版本才归入历史版本。这样任一远端文件缺失时也不会把正式版/测试版整表漏成历史版本。
 */
export function parseMaozhanVersions(versionDoc: unknown, datesDoc: unknown, channelDoc?: unknown): RemoteVersion[] {
  const versionKey = (value: string): string => value.trim().replace(/^v/i, '').toLowerCase()

  const dates = new Map<string, string>()
  const branches = new Map<string, string>()
  if (Array.isArray(datesDoc)) {
    for (const entry of datesDoc) {
      if (!isRecord(entry)) continue
      const version = stringValue(entry.version).trim()
      if (!version) continue
      const key = versionKey(version)
      if (!dates.has(key)) dates.set(key, stringValue(entry.date))
      const gameBranch = entryGameBranch(entry)
      if (gameBranch && !branches.has(key)) branches.set(key, gameBranch)
    }
  }

  const classified = new Map<string, { version: string; channel: GameChannel; gameBranch?: string; title: string; description: string }>()
  const classify = (version: string, channel: GameChannel, title: string, description: string, gameBranch?: string): void => {
    const trimmed = version.trim()
    if (!trimmed || channel === 'history') return
    const key = versionKey(trimmed)
    if (!key || classified.has(key)) return
    classified.set(key, { version: trimmed, channel, ...(gameBranch ? { gameBranch } : {}), title, description })
  }

  const channelList = Array.isArray(channelDoc)
    ? channelDoc
    : isRecord(channelDoc) && Array.isArray(channelDoc.versions)
      ? channelDoc.versions
      : []
  for (const entry of channelList) {
    if (!isRecord(entry) || !isGameChannel(entry.channel)) continue
    const version = stringValue(entry.version)
    const gameBranch = entryGameBranch(entry)
    const key = versionKey(version)
    if (key && gameBranch) branches.set(key, gameBranch)
    classify(version, entry.channel, stringValue(entry.title, version), stringValue(entry.description), gameBranch)
  }

  if (isRecord(versionDoc)) {
    const official = isRecord(versionDoc.official) ? versionDoc.official : undefined
    if (official) {
      classify(stringValue(firstValue(official, ['version', 'ver'])), 'public', '正式版', '官方稳定版本，推荐大多数玩家使用。', entryGameBranch(official))
    }
    const beta = isRecord(versionDoc.beta) ? versionDoc.beta : undefined
    if (beta) {
      classify(stringValue(firstValue(beta, ['version', 'ver'])), 'public-beta', '测试版', '抢先体验新特性，可能存在不稳定因素。', entryGameBranch(beta))
    }
  }

  // 两个渠道来源同时失败时，用发布日期兜底：最新一条视为测试版，次新一条视为正式版。
  if (classified.size === 0 && dates.size > 0) {
    const ordered = [...dates.entries()]
      .map(([key, date]) => ({ key, date }))
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    if (ordered[0]) classify(ordered[0].key, 'public-beta', '测试版', '抢先体验新特性，可能存在不稳定因素。', branches.get(ordered[0].key))
    if (ordered[1]) classify(ordered[1].key, 'public', '正式版', '官方稳定版本，推荐大多数玩家使用。', branches.get(ordered[1].key))
  }

  const versions: RemoteVersion[] = []
  for (const [key, entry] of classified) {
    versions.push({ ...entry, date: dates.get(key) ?? '' })
  }
  for (const [key, date] of dates) {
    if (classified.has(key)) continue
    const gameBranch = branches.get(key)
    versions.push({ version: `v${key}`, channel: 'history', ...(gameBranch ? { gameBranch } : {}), date, title: '历史版本', description: '过往发布版本，按需下载。' })
  }

  const rank = (channel: GameChannel): number => (channel === 'public' ? 0 : channel === 'public-beta' ? 1 : 2)
  versions.sort((a, b) => {
    if (rank(a.channel) !== rank(b.channel)) return rank(a.channel) - rank(b.channel)
    return compareVersion(b.version, a.version)
  })
  return versions
}

export function isGameChannel(value: unknown): value is GameChannel {
  return value === 'public' || value === 'public-beta' || value === 'history'
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : fallback
}

export function numberValue(value: unknown, fallback = 0): number {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(number) ? number : fallback
}

export function firstValue(record: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key]
  }
  return undefined
}

export function isPathInside(parent: string, candidate: string): boolean {
  const rel = relative(resolve(parent), resolve(candidate))
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

export function assertPathInside(parent: string, candidate: string, allowEqual = false): string {
  const normalizedParent = resolve(parent)
  const normalizedCandidate = resolve(candidate)
  if (!isPathInside(normalizedParent, normalizedCandidate) || (!allowEqual && normalizedParent === normalizedCandidate)) {
    throw new Error('路径越界或指向受保护目录')
  }
  return normalizedCandidate
}

export function safeId(value: string, label = 'ID'): string {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value) || value === '.' || value === '..') {
    throw new Error(`${label} 含有非法字符`)
  }
  return value
}

export function uniqueGameInstances(value: unknown, isValid: (instance: GameInstance) => boolean): GameInstance[] {
  if (!Array.isArray(value)) return []
  const result: GameInstance[] = []
  const ids = new Set<string>()
  for (const entry of value) {
    if (!isRecord(entry)) continue
    try {
      const id = safeId(stringValue(entry.id), '实例 ID')
      const executablePath = stringValue(entry.executablePath)
      const gameDir = stringValue(entry.gameDir)
      const channel = isGameChannel(entry.channel) ? entry.channel : 'public'
      const source = entry.source === 'archive' ? 'archive' : 'imported'
      const gameBranch = entryGameBranch(entry)
      const releaseDate = stringValue(firstValue(entry, ['releaseDate', 'release_date'])).trim()
      if (!id || ids.has(id) || !isAbsolute(executablePath) || !isAbsolute(gameDir)) continue
      if (!isPathInside(gameDir, executablePath) || extname(executablePath).toLowerCase() !== '.exe') continue
      const instance: GameInstance = {
        id,
        name: stringValue(entry.name, 'Slay the Spire 2'),
        version: stringValue(entry.version, 'unknown'),
        channel,
        ...(gameBranch ? { gameBranch } : {}),
        ...(releaseDate ? { releaseDate } : {}),
        gameDir: resolve(gameDir),
        executablePath: resolve(executablePath),
        installedAt: stringValue(entry.installedAt, new Date(0).toISOString()),
        lastPlayedAt: typeof entry.lastPlayedAt === 'string' ? entry.lastPlayedAt : undefined,
        totalPlaySeconds: Math.max(0, numberValue(entry.totalPlaySeconds)),
        source
      }
      if (!isValid(instance)) continue
      ids.add(id)
      result.push(instance)
    } catch {
      // Ignore malformed persisted entries without blocking launcher startup.
    }
  }
  return result
}

/** 上游分支名归一化：beta → public-beta，stable/default → public */
export function normalizeGameBranch(value: string): string {
  const raw = value.trim().toLowerCase()
  if (!raw) return ''
  if (raw === 'beta' || raw === 'public-beta' || raw === 'testing' || raw === 'test') return 'public-beta'
  if (raw === 'public' || raw === 'stable' || raw === 'default' || raw === 'release') return 'public'
  return raw
}

function entryGameBranch(entry: Record<string, unknown>): string | undefined {
  const branch = normalizeGameBranch(stringValue(firstValue(entry, ['gameBranch', 'game_branch', 'branch'])))
  return branch && branch !== 'history' ? branch : undefined
}

export function defaultSaveCandidates(appData: string): string[] {
  return [resolve(appData, 'SlayTheSpire2'), resolve(appData, 'Godot', 'app_userdata', 'Slay the Spire 2')]
}

export function inferGameRelease(gameDir: string): { version: string; channel: GameChannel } {
  const directoryName = basename(gameDir)
  return {
    version: directoryName.match(/v?\d+\.\d+(?:\.\d+)?/i)?.[0] ?? 'unknown',
    channel: /beta/i.test(directoryName) ? 'public-beta' : 'public'
  }
}

export function defaultSettings(appData: string): LauncherSettings {
  return {
    savePath: defaultSaveCandidates(appData)[0],
    theme: 'dark',
    checkAppUpdates: true,
    skippedUpdateVersion: '',
    autoCheckUpdates: true,
    syncSaves: true,
    unlockAll: false,
    modSync: false,
    modSourceInstanceId: ''
  }
}

/** 把版本号拆成数字段与预发布标记，`1.10.0` 必须大于 `1.9.0` */
function versionParts(value: string): { numbers: number[]; prerelease: string } {
  const cleaned = value.trim().replace(/^v/i, '')
  const separator = cleaned.indexOf('-')
  const main = separator >= 0 ? cleaned.slice(0, separator) : cleaned
  const prerelease = separator >= 0 ? cleaned.slice(separator + 1) : ''
  const numbers = main.split('.').map((part) => {
    const digits = part.match(/^\d+/)?.[0] ?? ''
    return digits ? Number.parseInt(digits, 10) : 0
  })
  return { numbers, prerelease }
}

/** 版本比较：a 大于 b 返回 1，相等 0，小于 -1 */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a)
  const right = versionParts(b)
  const length = Math.max(left.numbers.length, right.numbers.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (left.numbers[index] ?? 0) - (right.numbers[index] ?? 0)
    if (diff !== 0) return diff > 0 ? 1 : -1
  }
  if (left.prerelease === right.prerelease) return 0
  if (!left.prerelease) return 1
  if (!right.prerelease) return -1
  return left.prerelease.localeCompare(right.prerelease) > 0 ? 1 : -1
}

function httpsUrl(value: unknown): string {
  const raw = stringValue(value).trim()
  if (!raw) return ''
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' ? url.toString() : ''
  } catch {
    return ''
  }
}

/**
 * 解析 launcher-update.json。
 * 返回 null 表示：数据无效 / 没有新版本；有新版本时给出弹窗需要的完整信息。
 */
export function parseAppUpdate(
  value: unknown,
  currentVersion: string,
  platformKey = 'win-x64'
): AppUpdateInfo | null {
  if (!isRecord(value)) return null
  const latest = stringValue(value.latest).trim().replace(/^v/i, '')
  const current = currentVersion.trim().replace(/^v/i, '')
  if (!latest || !current || compareVersions(latest, current) <= 0) return null

  const downloads = isRecord(value.downloads) ? value.downloads : {}
  const asset = isRecord(downloads[platformKey])
    ? downloads[platformKey]
    : isRecord(downloads['win-x64'])
      ? downloads['win-x64']
      : {}
  const notesUrl = httpsUrl(value.notesUrl)
  const downloadUrl =
    httpsUrl(asset.url) ||
    httpsUrl(value.downloadUrl) ||
    notesUrl ||
    'https://github.com/MiaoNest/MAOMA-STS2/releases/latest'

  const minSupported = stringValue(value.minSupported).trim().replace(/^v/i, '')
  const force = value.force === true || (Boolean(minSupported) && compareVersions(current, minSupported) < 0)
  const notes = stringValue(value.notes).trim().slice(0, 4000)
  const publishedAt = stringValue(value.publishedAt).trim()
  const sizeBytes = Math.max(0, Math.trunc(numberValue(asset.size, 0)))
  const sha256 = stringValue(asset.sha256).trim()

  return {
    current,
    latest,
    channel: stringValue(value.channel).trim() || 'stable',
    publishedAt: publishedAt || undefined,
    notes: notes || undefined,
    notesUrl: notesUrl || undefined,
    downloadUrl,
    sizeBytes: sizeBytes > 0 ? sizeBytes : undefined,
    sha256: sha256 || undefined,
    force
  }
}
