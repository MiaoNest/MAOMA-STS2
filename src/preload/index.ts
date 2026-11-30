import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type {
  LauncherSettings,
  LauncherState,
  MaomaApi,
  WindowState
} from '../shared/types'

function invoke<T>(method: Exclude<keyof MaomaApi, 'onState' | 'onWindowState'>, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(`maoma:${method}`, ...args) as Promise<T>
}

const api: MaomaApi = {
  getState: () => invoke('getState'),
  fetchVersions: () => invoke('fetchVersions'),
  importGame: () => invoke('importGame'),
  removeVersion: (id: string) => invoke('removeVersion', id),
  selectVersion: (id: string) => invoke('selectVersion', id),
  launchGame: () => invoke('launchGame'),
  updateSettings: (patch: Partial<LauncherSettings>) => invoke('updateSettings', patch),
  checkAppUpdate: () => invoke('checkAppUpdate'),
  skipAppUpdate: (version: string) => invoke('skipAppUpdate', version),
  choosePath: (kind: 'save') => invoke('choosePath', kind),
  openPath: (kind: 'game' | 'saves' | 'data') => invoke('openPath', kind),
  openExternal: (url: string) => invoke('openExternal', url),
  minimize: () => invoke('minimize'),
  close: () => invoke('close'),
  onState: (listener: (state: LauncherState) => void) => {
    const wrapped = (_event: IpcRendererEvent, state: LauncherState): void => listener(state)
    ipcRenderer.on('maoma:state', wrapped)
    return () => ipcRenderer.removeListener('maoma:state', wrapped)
  },
  onWindowState: (listener: (state: WindowState) => void) => {
    const wrapped = (_event: IpcRendererEvent, state: WindowState): void => listener(state)
    ipcRenderer.on('maoma:window-state', wrapped)
    return () => ipcRenderer.removeListener('maoma:window-state', wrapped)
  }
}

contextBridge.exposeInMainWorld('maoma', api)
