/** Steam64 个人账号 ID 的有效格式；同步只接受明确的 17 位数字，避免误写配置 */
export function isSteamId(value: string): boolean {
  return /^\d{17}$/.test(value)
}

/** 未检测到任何历史存档时使用的本地同步身份 */
export const DEFAULT_SYNC_STEAM_ID = '76561197960265729'

export function readAccountSteamId(source: string): string {
  const match = /^[\t ]*account_steamid[\t ]*=[\t ]*(\d{17})[\t ]*\r?$/im.exec(source)
  return match?.[1] ?? ''
}

/** 只改 account_steamid，保留原文件的 BOM、换行和其他配置 */
export function writeAccountSteamId(source: string, steamId: string): string {
  if (!isSteamId(steamId)) throw new Error('同步存档身份无效')
  const existing = /^([\t ]*account_steamid[\t ]*=[\t ]*)\d+([^\r\n]*)(\r?)$/im
  if (existing.test(source)) {
    return source.replace(existing, (_match, prefix: string, suffix: string, carriage: string) => `${prefix}${steamId}${suffix}${carriage}`)
  }
  const section = /^[\t \uFEFF]*\[user::general\][^\r\n]*(?:\r?\n|$)/im.exec(source)
  if (section) {
    const at = (section.index ?? 0) + section[0].length
    return `${source.slice(0, at)}account_steamid=${steamId}\r\n${source.slice(at)}`
  }
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = bom ? source.slice(1) : source
  return `${bom}[user::general]\r\naccount_steamid=${steamId}\r\n${body}`
}
