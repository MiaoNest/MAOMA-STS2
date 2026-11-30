import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createExtractorFromFile } from 'node-unrar-js'

/** Windows 自带的 bsdtar（libarchive 3.x）能读 RAR/RAR5，速度远快于 WASM 版 unrar */
function findSystemTar(): string | null {
  const candidate = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  return existsSync(candidate) ? candidate : null
}

/** 用子进程解压：不占用主进程事件循环，避免解压时窗口无响应 */
function runTar(tarPath: string, archivePath: string, dir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(tarPath, ['-xf', archivePath, '-C', dir], {
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'pipe']
    })
    let stderr = ''
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-4000)
    })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`tar 解压失败（退出码 ${code}）：${stderr.trim() || '无输出'}`))
    })
  })
}

/** WASM 版 unrar：逐条目处理并定期让出事件循环，避免长时间卡住主线程 */
async function extractWithWasm(archivePath: string, dir: string): Promise<void> {
  const extractor = await createExtractorFromFile({ filepath: archivePath, targetPath: dir })
  // node-unrar-js 是惰性的：迭代 files 生成器才会真正写盘
  const list = extractor.extract()
  let count = 0
  for (const file of list.files) {
    if (file.fileHeader.flags.directory) continue
    count += 1
    if (count % 8 === 0) await new Promise((resolve) => setImmediate(resolve))
  }
}

/** 优先系统 tar，失败（旧系统不支持 RAR）时回退 WASM 版 unrar */
export async function extractRar(archivePath: string, options: { dir: string }): Promise<void> {
  const tar = findSystemTar()
  if (tar) {
    try {
      await runTar(tar, archivePath, options.dir)
      return
    } catch {
      // 清掉可能写了一半的内容，再交给 WASM 重试
      await rm(options.dir, { recursive: true, force: true }).catch(() => undefined)
      await mkdir(options.dir, { recursive: true })
    }
  }
  await extractWithWasm(archivePath, options.dir)
}
