import { createWriteStream } from 'node:fs'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { ZipFile } from 'yazl'
import { afterEach, describe, expect, it } from 'vitest'
import { extractZip, isZipSymlink, zipEntryTarget } from '../src/main/zip'

const temporaryDirectories: string[] = []

async function temporaryDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'maoma-zip-'))
  temporaryDirectories.push(directory)
  return directory
}

async function createZip(filePath: string, entries: Array<{ name: string; content?: string; mode?: number }>): Promise<void> {
  const zip = new ZipFile()
  const writing = pipeline(Readable.from(zip.outputStream), createWriteStream(filePath, { flags: 'wx' }))
  for (const entry of entries) {
    if (entry.name.endsWith('/')) zip.addEmptyDirectory(entry.name, { mode: entry.mode })
    else zip.addBuffer(Buffer.from(entry.content ?? ''), entry.name, { mode: entry.mode })
  }
  zip.end()
  await writing
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('安全 ZIP 解压', () => {
  it('流式解压普通文件和嵌套目录', async () => {
    const directory = await temporaryDirectory()
    const archive = join(directory, 'sample.zip')
    const destination = join(directory, 'output')
    await createZip(archive, [
      { name: 'game/', mode: 0o40755 },
      { name: 'game/readme.txt', content: 'MAOMA-STS2', mode: 0o100644 },
      { name: 'game/bin/game.exe', content: 'executable', mode: 0o100755 }
    ])

    await extractZip(archive, { dir: destination })

    expect(await readFile(join(destination, 'game', 'readme.txt'), 'utf8')).toBe('MAOMA-STS2')
    expect(await readFile(join(destination, 'game', 'bin', 'game.exe'), 'utf8')).toBe('executable')
  })

  it('拒绝目录穿越且不会写出目标目录', async () => {
    const directory = await temporaryDirectory()
    const archive = join(directory, 'traversal.zip')
    const destination = join(directory, 'output')
    await createZip(archive, [{ name: 'xx/escape.txt', content: 'blocked' }])
    const original = await readFile(archive)
    const patched = original.toString('latin1').replaceAll('xx/escape.txt', '../escape.txt')
    expect(patched).not.toBe(original.toString('latin1'))
    await writeFile(archive, Buffer.from(patched, 'latin1'))

    await expect(extractZip(archive, { dir: destination })).rejects.toThrow(/不安全路径|invalid relative path/)
    expect(await exists(join(directory, 'escape.txt'))).toBe(false)
  })

  it('在创建符号链接之前拒绝 Unix symlink 条目', async () => {
    const directory = await temporaryDirectory()
    const archive = join(directory, 'symlink.zip')
    const destination = join(directory, 'output')
    await createZip(archive, [{ name: 'game/link', content: '../../escape', mode: 0o120777 }])

    await expect(extractZip(archive, { dir: destination })).rejects.toThrow('符号链接')
    expect(await exists(join(destination, 'game', 'link'))).toBe(false)
  })

  it('拒绝绝对路径、反斜杠、ADS 与根路径条目', () => {
    const root = resolve('C:\\safe')
    expect(zipEntryTarget(root, 'folder/./file.txt')).toBe(resolve(root, 'folder', 'file.txt'))
    for (const name of ['../escape', '/absolute', 'C:/escape', 'folder\\escape', 'file.txt:stream', '']) {
      expect(() => zipEntryTarget(root, name)).toThrow('不安全路径')
    }
    expect(() => zipEntryTarget(root, './')).toThrow('路径越界')
    expect(isZipSymlink({ externalFileAttributes: 0o120777 << 16 })).toBe(true)
    expect(isZipSymlink({ externalFileAttributes: 0o100644 << 16 })).toBe(false)
  })
})
