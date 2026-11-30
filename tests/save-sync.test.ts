import { describe, expect, it } from 'vitest'
import { DEFAULT_SYNC_STEAM_ID, readAccountSteamId, writeAccountSteamId } from '../src/main/save-sync'

describe('save sync config', () => {
  it('reads and replaces an existing account id without changing other settings', () => {
    const source = '\uFEFF[user::general]\r\naccount_name=Player\r\naccount_steamid=76561197960287930\r\nlanguage=schinese\r\n'
    expect(readAccountSteamId(source)).toBe('76561197960287930')
    const next = writeAccountSteamId(source, DEFAULT_SYNC_STEAM_ID)
    expect(readAccountSteamId(next)).toBe(DEFAULT_SYNC_STEAM_ID)
    expect(next).toContain('account_name=Player\r\n')
    expect(next).toContain('language=schinese\r\n')
    expect(next.startsWith('\uFEFF')).toBe(true)
  })

  it('inserts the id into an existing user section', () => {
    const source = '[user::general]\naccount_name=Player\n'
    const next = writeAccountSteamId(source, DEFAULT_SYNC_STEAM_ID)
    expect(next).toBe(`[user::general]\naccount_steamid=${DEFAULT_SYNC_STEAM_ID}\r\naccount_name=Player\n`)
  })

  it('creates a section when the config has none and rejects invalid ids', () => {
    const next = writeAccountSteamId('', DEFAULT_SYNC_STEAM_ID)
    expect(readAccountSteamId(next)).toBe(DEFAULT_SYNC_STEAM_ID)
    expect(() => writeAccountSteamId('', '123')).toThrow('同步存档身份无效')
  })
})
