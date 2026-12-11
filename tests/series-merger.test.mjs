import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mergeSeriesVideos } from '../src/main/series-merger.mjs'

const ffmpegPath = fileURLToPath(new URL('../resources/bin/win32/ffmpeg.exe', import.meta.url))

test(
  '系列视频按指定顺序合并为可播放 MP4，原文件保留且不覆盖已有合集',
  { skip: process.platform !== 'win32' || !existsSync(ffmpegPath), timeout: 30000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'mod-series-'))
    const dir = join(root, "剧集's")
    mkdirSync(dir)
    const files = ['A.mp4', "B's.mp4", 'C.mp4'].map((name) => join(dir, name))
    for (let i = 0; i < files.length; i++) {
      const result = spawnSync(
        ffmpegPath,
        [
          '-y',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=c=${['red', 'green', 'blue'][i]}:s=64x64:d=0.5:r=10`,
          '-f',
          'lavfi',
          '-i',
          `sine=frequency=${440 + i * 110}:duration=0.5`,
          '-c:v',
          'mpeg4',
          '-c:a',
          'aac',
          '-shortest',
          files[i]
        ],
        { timeout: 10000 }
      )
      assert.equal(result.status, 0, result.stderr?.toString())
    }
    const originals = files.map((file) => readFileSync(file))
    const output = await mergeSeriesVideos({ files, dir, name: '测试系列', ffmpegPath })
    assert.equal(output, join(dir, '测试系列-合集.mp4'))
    const frames = spawnSync(
      ffmpegPath,
      ['-v', 'error', '-i', output, '-map', '0:v:0', '-f', 'framemd5', '-'],
      { timeout: 10000 }
    )
    assert.equal(frames.status, 0, frames.stderr?.toString())
    assert.equal(
      frames.stdout
        .toString()
        .split('\n')
        .filter((line) => line && !line.startsWith('#')).length,
      15
    )
    files.forEach((file, index) => assert.deepEqual(readFileSync(file), originals[index]))
    const secondOutput = await mergeSeriesVideos({ files, dir, name: '测试系列', ffmpegPath })
    assert.equal(secondOutput, join(dir, '测试系列-合集 (2).mp4'))
    assert.equal(existsSync(output), true)
  }
)

test('取消系列合并会停止 FFmpeg 并清理临时文件', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mod-series-cancel-'))
  const files = ['A.mp4', 'B.mp4'].map((name) => join(dir, name))
  files.forEach((file) => writeFileSync(file, 'source'))
  const controller = new AbortController()
  let started
  const startedPromise = new Promise((resolve) => {
    started = resolve
  })
  const promise = mergeSeriesVideos({
    files,
    dir,
    name: '系列',
    ffmpegPath: process.execPath,
    signal: controller.signal,
    inspectImpl: async () => ({
      video: {
        codec_name: 'h264',
        width: 64,
        height: 64,
        pix_fmt: 'yuv420p',
        r_frame_rate: '10/1',
        time_base: '1/90000'
      },
      audio: null
    }),
    spawnImpl: () => {
      const child = new EventEmitter()
      child.stderr = new EventEmitter()
      child.kill = () => queueMicrotask(() => child.emit('close', 1))
      started()
      return child
    }
  })
  await startedPromise
  controller.abort()
  await assert.rejects(promise, /取消/)
  assert.deepEqual(readdirSync(dir).sort(), ['A.mp4', 'B.mp4'])
})

test(
  '分集分辨率和音频采样率不同会先转换再合并，音画时长一致',
  { skip: process.platform !== 'win32' || !existsSync(ffmpegPath), timeout: 30000 },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mod-series-mismatch-'))
    const files = ['first.mp4', 'second.mp4'].map((name) => join(dir, name))
    for (let index = 0; index < 2; index++) {
      const result = spawnSync(
        ffmpegPath,
        [
          '-y',
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          `color=s=${index ? '48x48' : '64x64'}:d=1:r=30`,
          '-f',
          'lavfi',
          '-i',
          `sine=d=1:r=${index ? 48000 : 44100}`,
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-c:a',
          'aac',
          '-shortest',
          files[index]
        ],
        { timeout: 10000 }
      )
      assert.equal(result.status, 0, result.stderr?.toString())
    }
    const output = await mergeSeriesVideos({ files, dir, name: '混合参数', ffmpegPath })
    const ffprobePath = fileURLToPath(
      new URL('../resources/bin/win32/ffprobe.exe', import.meta.url)
    )
    const result = spawnSync(
      ffprobePath,
      [
        '-v',
        'error',
        '-show_entries',
        'stream=codec_type,duration,width,height,sample_rate',
        '-of',
        'json',
        output
      ],
      { timeout: 10000 }
    )
    assert.equal(result.status, 0, result.stderr?.toString())
    const streams = JSON.parse(result.stdout).streams
    const video = streams.find((stream) => stream.codec_type === 'video')
    const audio = streams.find((stream) => stream.codec_type === 'audio')
    assert.equal(video.width, 64)
    assert.equal(video.height, 64)
    assert.equal(audio.sample_rate, '44100')
    assert.ok(Math.abs(Number(video.duration) - Number(audio.duration)) < 0.1)
    assert.ok(Math.abs(Number(video.duration) - 2) < 0.1)
    assert.deepEqual(readdirSync(dir).sort(), ['first.mp4', 'second.mp4', '混合参数-合集.mp4'])
  }
)
