import { describe, expect, it } from 'vitest'
import { compareVersions, parseAppUpdate } from '../src/main/core'

describe('compareVersions', () => {
  it('按数字段比较而不是字符串比较', () => {
    expect(compareVersions('1.10.0', '1.9.0')).toBe(1)
    expect(compareVersions('v1.2.0', '1.2.0')).toBe(0)
    expect(compareVersions('1.2', '1.2.1')).toBe(-1)
  })

  it('预发布版本小于同号正式版本', () => {
    expect(compareVersions('1.2.0-beta.1', '1.2.0')).toBe(-1)
    expect(compareVersions('1.2.0', '1.2.0-beta.1')).toBe(1)
  })
})

describe('parseAppUpdate', () => {
  const base = {
    latest: '1.2.0',
    channel: 'stable',
    publishedAt: '2026-12-01T00:00:00Z',
    minSupported: '1.0.0',
    notes: '修复模组同步偶发失败',
    notesUrl: 'https://github.com/MiaoNest/MAOMA-STS2/releases/tag/v1.2.0',
    downloads: {
      'win-x64': {
        url: 'https://github.com/MiaoNest/MAOMA-STS2/releases/download/v1.2.0/setup.exe',
        size: 82_345_678,
        sha256: 'abc123'
      }
    }
  }

  it('有新版本时给出弹窗信息', () => {
    const info = parseAppUpdate(base, '1.0.0')
    expect(info).not.toBeNull()
    expect(info?.latest).toBe('1.2.0')
    expect(info?.current).toBe('1.0.0')
    expect(info?.downloadUrl).toContain('https://')
    expect(info?.sizeBytes).toBe(82_345_678)
    expect(info?.sha256).toBe('abc123')
    expect(info?.force).toBe(false)
  })

  it('不高于当前版本时返回 null', () => {
    expect(parseAppUpdate(base, '1.2.0')).toBeNull()
    expect(parseAppUpdate(base, '1.3.0')).toBeNull()
  })

  it('当前版本低于 minSupported 时强制更新', () => {
    expect(parseAppUpdate({ ...base, minSupported: '1.1.0' }, '1.0.0')?.force).toBe(true)
    expect(parseAppUpdate({ ...base, force: true }, '1.0.0')?.force).toBe(true)
  })

  it('没有 downloads 时回退到发布页', () => {
    const info = parseAppUpdate({ latest: '1.2.0', notesUrl: base.notesUrl }, '1.0.0')
    expect(info?.downloadUrl).toBe(base.notesUrl)
  })

  it('非法数据返回 null', () => {
    expect(parseAppUpdate(null, '1.0.0')).toBeNull()
    expect(parseAppUpdate({ latest: 'x' }, '1.0.0')).toBeNull()
    expect(parseAppUpdate({ latest: '1.2.0' }, '')).toBeNull()
  })
})
