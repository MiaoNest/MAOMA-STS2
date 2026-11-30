import type {
  ActionResult,
  GameChannel,
  LauncherSettings,
  LauncherState,
  MaomaApi,
  RemoteVersion,
} from '../../shared/types'

export const isDemoMode = typeof window !== 'undefined' && !window.maoma

const demoInstances = [
  {
    id: 'preview-public',
    name: '高塔 · 稳定远征',
    version: 'v0.2.1',
    channel: 'public' as const,
    gameDir: 'C:\\Games\\SlayTheSpire2\\public',
    executablePath: 'C:\\Games\\SlayTheSpire2\\public\\SlayTheSpire2.exe',
    installedAt: '2026-11-12T08:00:00.000Z',
    lastPlayedAt: '2026-11-27T13:20:00.000Z',
    totalPlaySeconds: 137520,
    source: 'imported' as const,
  },
  {
    id: 'preview-beta',
    name: '余烬 · 测试分支',
    version: 'v0.3.0-beta.2',
    channel: 'public-beta' as const,
    gameDir: 'C:\\Games\\SlayTheSpire2\\beta',
    executablePath: 'C:\\Games\\SlayTheSpire2\\beta\\SlayTheSpire2.exe',
    installedAt: '2026-11-22T08:00:00.000Z',
    lastPlayedAt: '2026-11-25T10:00:00.000Z',
    totalPlaySeconds: 22680,
    source: 'archive' as const,
  },
]

const demoVersions: RemoteVersion[] = [
  { version: 'v0.3.0-beta.2', channel: 'public-beta', date: '2026-11-26', title: '测试分支', description: '抢先体验最新内容，适合愿意反馈问题的玩家。' },
  { version: 'v0.2.1', channel: 'public', date: '2026-11-18', title: '稳定分支', description: '面向日常游玩的稳定版本。' },
  { version: 'v0.3.0-beta.1', channel: 'public-beta', date: '2026-11-20', title: '测试分支', description: '较早的测试快照。' },
  { version: 'v0.2.0', channel: 'public', date: '2026-11-04', title: '稳定分支', description: '较早的稳定版本归档。' },
]

const demoSettings: LauncherSettings = {
  savePath: 'C:\\Users\\Traveler\\Saved Games\\SlayTheSpire2',
  theme: 'dark',
  checkAppUpdates: true,
  skippedUpdateVersion: '',
  autoCheckUpdates: true,
  syncSaves: true,
  unlockAll: false,
  modSync: false,
  modSourceInstanceId: '',
}

function cloneState(state: LauncherState): LauncherState {
  return JSON.parse(JSON.stringify(state)) as LauncherState
}

function wait(ms = 280): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function createDemoApi(): MaomaApi {
  const state: LauncherState = {
    instances: structuredClone(demoInstances),
    selectedInstanceId: 'preview-public',
    libraryPlaySeconds: 160200,
    settings: { ...demoSettings },
    gameRunning: false,
    modSync: null,
    appVersion: '1.0.0',
    appUpdate: null,
    dataDir: 'C:\\Users\\Traveler\\AppData\\Roaming\\MAOMA-STS2',
  }
  const listeners = new Set<(state: LauncherState) => void>()

  const emit = () => {
    const snapshot = cloneState(state)
    listeners.forEach((listener) => listener(snapshot))
  }
  const result = (message: string): ActionResult => ({ state: cloneState(state), message })

  return {
    async getState() { await wait(180); return cloneState(state) },
    async fetchVersions() { await wait(420); return structuredClone(demoVersions) },
    async importGame() {
      await wait(520)
      if (state.instances.some((item) => item.id === 'preview-imported')) return result('预览实例已经导入')
      state.instances = [...state.instances, {
        id: 'preview-imported', name: '导入的远征', version: 'v0.2.1', channel: 'public',
        gameDir: 'C:\\Games\\ImportedSpire', executablePath: 'C:\\Games\\ImportedSpire\\SlayTheSpire2.exe',
        installedAt: new Date().toISOString(), totalPlaySeconds: 0, source: 'imported',
      }]
      state.selectedInstanceId = 'preview-imported'
      emit()
      return result('已模拟导入游戏包')
    },
    async removeVersion(id) {
      await wait()
      state.instances = state.instances.filter((item) => item.id !== id)
      if (state.selectedInstanceId === id) state.selectedInstanceId = state.instances[0]?.id ?? ''
      emit()
      return result('已移除实例记录')
    },
    async selectVersion(id) {
      await wait(120)
      if (state.instances.some((item) => item.id === id)) state.selectedInstanceId = id
      emit()
      return cloneState(state)
    },
    async launchGame() {
      await wait(460)
      state.gameRunning = true
      emit()
      window.setTimeout(() => {
        state.gameRunning = false
        emit()
      }, 6000)
      return result('已模拟启动游戏，未运行任何真实程序')
    },
    async updateSettings(patch) {
      await wait(100)
      state.settings = { ...state.settings, ...patch }
      emit()
      return result('设置已保存')
    },
    async checkAppUpdate() {
      await wait(600)
      state.appUpdate = {
        current: '1.0.0',
        latest: '1.1.0',
        channel: 'stable',
        publishedAt: new Date().toISOString(),
        notes: '预览模式：修复了模组同步偶发失败的问题，优化了版本页切换体验。',
        notesUrl: 'https://github.com/MiaoNest/MAOMA-STS2/releases',
        downloadUrl: 'https://github.com/MiaoNest/MAOMA-STS2/releases/latest',
        force: false
      }
      emit()
      return result('发现新版本 v1.1.0')
    },
    async skipAppUpdate(version) {
      await wait(80)
      state.settings = { ...state.settings, skippedUpdateVersion: version }
      if (state.appUpdate?.latest === version) state.appUpdate = null
      emit()
      return cloneState(state)
    },
    async choosePath(kind) {
      await wait()
      void kind
      state.settings = { ...state.settings, savePath: 'C:\\Expedition\\Saves' }
      emit()
      return result('已模拟选择路径')
    },
    async openPath() { await wait(80) },
    async openExternal() { await wait(80) },
    async minimize() {}, async close() {},
    onState(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    onWindowState() { return () => undefined },
  }
}

export const api: MaomaApi = window.maoma ?? createDemoApi()
export type { GameChannel }
