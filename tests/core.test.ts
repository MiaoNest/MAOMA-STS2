import { describe, expect, it } from 'vitest'
import { resolve } from 'node:path'
import {
  assertPathInside,
  defaultSettings,
  inferGameRelease,
  isPathInside,
  parseMaozhanVersions,
  parseRemoteVersions,
  safeId,
  uniqueGameInstances
} from '../src/main/core'

describe('版本与实例元数据', () => {
  it('过滤非法远端版本', () => {
    expect(parseRemoteVersions([
      { version: 'v1', channel: 'public', title: '稳定' },
      { version: 'v2', channel: 'internal' },
      { channel: 'public-beta' }
    ])).toEqual([{ version: 'v1', channel: 'public', date: '', title: '稳定', description: '' }])
  })

  it('保留并归一化明确游戏分支，history 不会序列化为请求分支', () => {
    const remote = parseRemoteVersions([
      { version: 'v1', channel: 'public', game_branch: 'stable' },
      { version: 'v2', channel: 'public-beta', branch: 'BETA' },
      { version: 'v0.9', channel: 'history', gameBranch: 'history' }
    ])
    expect(remote.map((entry) => entry.gameBranch)).toEqual(['public', 'public-beta', undefined])
    expect('gameBranch' in remote[2]).toBe(false)

    const maozhan = parseMaozhanVersions(
      { official: { version: 'v1', branch: 'release' }, beta: { ver: 'v2', game_branch: 'testing' } },
      [
        { version: 'v1', date: '2026-11-14' },
        { version: 'v2', date: '2026-11-25' },
        { version: 'v0.9', date: '2026-10-01', branch: 'history' }
      ]
    )
    expect(maozhan.find((entry) => entry.version === 'v1')?.gameBranch).toBe('public')
    expect(maozhan.find((entry) => entry.version === 'v2')?.gameBranch).toBe('public-beta')
    const history = maozhan.find((entry) => entry.channel === 'history')!
    expect(history.gameBranch).toBeUndefined()
    expect('gameBranch' in history).toBe(false)
  })

  it('实例元数据经 JSON 序列化后保留安全分支与发布日期', () => {
    const makeEntry = (id: string): Record<string, unknown> => {
      const gameDir = resolve('C:\\games', id)
      return {
        id, name: id, version: 'v0.9.0', channel: 'history', gameDir,
        executablePath: resolve(gameDir, 'STS2.exe'), installedAt: '2026-11-01T00:00:00Z',
        totalPlaySeconds: 0, source: 'imported'
      }
    }
    const instances = uniqueGameInstances(JSON.parse(JSON.stringify([
      { ...makeEntry('dated'), gameBranch: ' BETA ', releaseDate: '2026-11-14' },
      { ...makeEntry('invalid-metadata'), gameBranch: 'history', releaseDate: { invalid: true } }
    ])), () => true)
    expect(instances[0]).toMatchObject({ gameBranch: 'public-beta', releaseDate: '2026-11-14' })
    expect(JSON.parse(JSON.stringify(instances[0]))).toMatchObject({ gameBranch: 'public-beta', releaseDate: '2026-11-14' })
    expect('gameBranch' in instances[1]).toBe(false)
    expect('releaseDate' in instances[1]).toBe(false)
  })
})

describe('默认路径与游戏版本推断', () => {
  it('默认存档路径与深色主题', () => {
    const appData = resolve('C:\\Users\\tester\\AppData\\Roaming')
    const settings = defaultSettings(appData)
    expect(settings.theme).toBe('dark')
    expect(settings.savePath).toBe(resolve(appData, 'SlayTheSpire2'))
  })

  it('从原目录保留版本，并将名称含 beta 的目录识别为 public-beta', () => {
    expect(inferGameRelease(resolve('C:\\imports', 'STS2-v0.114.0-Public-Beta'))).toEqual({
      version: 'v0.114.0', channel: 'public-beta'
    })
    expect(inferGameRelease(resolve('C:\\imports', 'SlayTheSpire2'))).toEqual({ version: 'unknown', channel: 'public' })
  })
})

describe('路径安全', () => {
  it('阻止目录穿越、兄弟目录前缀欺骗及根目录删除', () => {
    const root = resolve('C:\\safe\\mods')
    expect(isPathInside(root, resolve(root, 'child', 'mod.json'))).toBe(true)
    expect(isPathInside(root, root)).toBe(true)
    expect(isPathInside(root, resolve(root, '..', 'outside'))).toBe(false)
    expect(isPathInside(root, `${root}-other`)).toBe(false)
    expect(() => assertPathInside(root, root)).toThrow()
    expect(() => assertPathInside(root, resolve(root, '..', 'outside'))).toThrow('路径越界')
  })

  it('拒绝可用于路径穿越的 ID', () => {
    expect(safeId('STS2-RitsuLib_1.2')).toBe('STS2-RitsuLib_1.2')
    expect(() => safeId('../escape')).toThrow()
    expect(() => safeId('a/b')).toThrow()
    expect(() => safeId('..')).toThrow()
  })
})
