import { spawn } from 'node:child_process'

export function runMediaProcess(exe, args, signal, spawnImpl = spawn) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawnImpl(exe, args, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    let settled = false
    const onAbort = () => child.kill()
    const finish = (error) => {
      if (settled) {
        return
      }
      settled = true
      signal?.removeEventListener('abort', onAbort)
      if (error) {
        reject(error)
      } else {
        resolve(stdout)
      }
    }
    child.stdout?.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr?.on('data', (chunk) => {
      stderr = (stderr + chunk).slice(-4000)
    })
    child.once('error', (error) => finish(new Error(`媒体工具无法启动：${error.message}`)))
    child.once('close', (code) => {
      if (signal?.aborted) {
        finish(new Error('系列合并已取消'))
      } else if (code !== 0) {
        finish(new Error(`系列合并失败：${stderr.trim() || `退出码 ${code}`}`))
      } else {
        finish()
      }
    })
    signal?.addEventListener('abort', onAbort, { once: true })
    if (signal?.aborted) {
      onAbort()
    }
  })
}

export async function probeMedia(file, ffprobePath, signal) {
  const output = await runMediaProcess(
    ffprobePath,
    [
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,time_base,sample_rate,channels',
      '-of',
      'json',
      file
    ],
    signal
  )
  const streams = JSON.parse(output).streams || []
  const video = streams.find((stream) => stream.codec_type === 'video')
  const audio = streams.find((stream) => stream.codec_type === 'audio')
  if (!video) {
    throw new Error(`视频文件缺少画面：${file}`)
  }
  return { video, audio }
}

export function mediaCompatible(first, next) {
  const videoKeys = ['codec_name', 'width', 'height', 'pix_fmt', 'r_frame_rate', 'time_base']
  const audioKeys = ['codec_name', 'sample_rate', 'channels', 'time_base']
  return (
    videoKeys.every((key) => first.video[key] === next.video[key]) &&
    Boolean(first.audio) === Boolean(next.audio) &&
    (!first.audio || audioKeys.every((key) => first.audio[key] === next.audio[key]))
  )
}

export async function normalizeMedia(file, output, first, next, ffmpegPath, signal) {
  if (Boolean(first.audio) !== Boolean(next.audio)) {
    throw new Error('系列视频的音轨数量不一致，无法安全合并')
  }
  const encoders = { h264: 'libx264', hevc: 'libx265', mpeg4: 'mpeg4' }
  const encoder = encoders[first.video.codec_name]
  if (!encoder || (first.audio && first.audio.codec_name !== 'aac')) {
    throw new Error('系列视频编码参数不一致，当前编码无法自动转换')
  }
  const width = first.video.width
  const height = first.video.height
  const args = [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    file,
    '-map',
    '0:v:0',
    ...(first.audio ? ['-map', '0:a:0'] : []),
    '-vf',
    `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,
    '-r',
    first.video.r_frame_rate,
    '-c:v',
    encoder,
    '-pix_fmt',
    first.video.pix_fmt || 'yuv420p',
    ...(encoder === 'mpeg4' ? [] : ['-preset', 'veryfast', '-crf', '20']),
    ...(first.video.time_base?.startsWith('1/')
      ? ['-video_track_timescale', first.video.time_base.slice(2)]
      : []),
    ...(first.audio
      ? [
          '-c:a',
          'aac',
          '-b:a',
          '160k',
          '-ar',
          first.audio.sample_rate,
          '-ac',
          String(first.audio.channels)
        ]
      : []),
    '-f',
    'mp4',
    output
  ]
  await runMediaProcess(ffmpegPath, args, signal)
}
