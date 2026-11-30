import { createWriteStream } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { openPromise, type Entry } from 'yauzl'
import { assertPathInside } from './core'

export function zipEntryTarget(root: string, fileName: string): string {
  if (!fileName || fileName.includes('\0') || fileName.includes('\\') || fileName.startsWith('/') || /^[a-z]:/i.test(fileName)) {
    throw new Error(`ZIP 包含不安全路径：${fileName || '(空路径)'}`)
  }
  const segments = fileName.split('/')
  if (segments.some((segment) => segment === '..' || segment.includes(':'))) {
    throw new Error(`ZIP 包含不安全路径：${fileName}`)
  }
  const target = resolve(root, ...segments.filter((segment) => segment && segment !== '.'))
  assertPathInside(root, target)
  return target
}

export function isZipSymlink(entry: Pick<Entry, 'externalFileAttributes'>): boolean {
  return ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000
}

export async function extractZip(archivePath: string, options: { dir: string }): Promise<void> {
  const root = resolve(options.dir)
  await mkdir(root, { recursive: true })
  const zip = await openPromise(archivePath, {
    autoClose: true,
    decodeStrings: true,
    strictFileNames: true,
    validateEntrySizes: true
  })

  for await (const entry of zip.eachEntry()) {
    const target = zipEntryTarget(root, entry.fileName)
    if (isZipSymlink(entry)) throw new Error(`ZIP 包含符号链接，已拒绝解压：${entry.fileName}`)
    if (entry.isEncrypted()) throw new Error(`ZIP 包含加密条目，无法解压：${entry.fileName}`)
    if (entry.fileName.endsWith('/')) {
      await mkdir(target, { recursive: true })
      continue
    }

    await mkdir(dirname(target), { recursive: true })
    const input = await zip.openReadStreamPromise(entry)
    const output = createWriteStream(target, { flags: 'wx' })
    await pipeline(input, output)
  }
}
