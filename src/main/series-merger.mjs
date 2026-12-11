import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { link, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { mediaCompatible, normalizeMedia, probeMedia, runMediaProcess } from './series-media.mjs'

const VIDEO_EXTENSIONS = /\.(mp4|m4v|mov|mkv|ts)$/i

function concatPath(path) {
  return resolve(path).replaceAll('\\', '/').replaceAll("'", "'\\''")
}

export async function mergeSeriesVideos({
  files,
  dir,
  name,
  ffmpegPath,
  signal,
  spawnImpl = spawn,
  inspectImpl = probeMedia
}) {
  if (!ffmpegPath || !existsSync(ffmpegPath)) throw new Error('未找到 FFmpeg，无法合并系列视频')
  if (files.length < 2) throw new Error('至少需要两个已下载的视频才能合并')
  for (const file of files) {
    if (dirname(resolve(file)) !== resolve(dir)) throw new Error('系列视频必须保存在同一文件夹')
    if (!VIDEO_EXTENSIONS.test(file)) throw new Error(`不是支持的视频文件：${file}`)
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`视频文件不存在：${file}`)
  }
  let outputPath = join(dir, `${name}-合集.mp4`)
  for (let number = 2; existsSync(outputPath); number++)
    outputPath = join(dir, `${name}-合集 (${number}).mp4`)
  const token = randomUUID()
  const listPath = join(dir, `.series-${token}.ffconcat`)
  const tempPath = join(dir, `.series-${token}.mp4`)
  const normalizedPaths = []
  const ffprobePath = join(
    dirname(ffmpegPath),
    process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  )
  try {
    const first = await inspectImpl(files[0], ffprobePath, signal)
    const mergeFiles = [files[0]]
    for (let index = 1; index < files.length; index++) {
      signal?.throwIfAborted()
      const next = await inspectImpl(files[index], ffprobePath, signal)
      if (mediaCompatible(first, next)) {
        mergeFiles.push(files[index])
      } else {
        const normalized = join(dir, `.series-${token}-${index}.mp4`)
        normalizedPaths.push(normalized)
        await normalizeMedia(files[index], normalized, first, next, ffmpegPath, signal)
        const result = await inspectImpl(normalized, ffprobePath, signal)
        if (!mediaCompatible(first, result)) {
          throw new Error(`第 ${index + 1} 个视频转换后仍与系列参数不兼容`)
        }
        mergeFiles.push(normalized)
      }
    }
    await writeFile(
      listPath,
      `ffconcat version 1.0\n${mergeFiles.map((file) => `file '${concatPath(file)}'`).join('\n')}\n`,
      'utf8'
    )
    signal?.throwIfAborted()
    await runMediaProcess(
      ffmpegPath,
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        tempPath
      ],
      signal,
      spawnImpl
    )
    signal?.throwIfAborted()
    if (!existsSync(tempPath) || !statSync(tempPath).size) throw new Error('合并结果为空')
    await link(tempPath, outputPath)
    if (signal?.aborted) {
      await rm(outputPath, { force: true })
      signal.throwIfAborted()
    }
    return outputPath
  } finally {
    await Promise.all(
      [listPath, tempPath, ...normalizedPaths].map((file) => rm(file, { force: true }))
    )
  }
}
