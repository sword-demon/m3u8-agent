// Local AES-128 HLS fixture for m3u8-agent.
// Direct run serves master.m3u8 until Ctrl-C; import { startFixture } to script it.
import { spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'

const KEY = Buffer.alloc(16, 0x42)

function run(bin, args) {
  const result = spawnSync(bin, args, { stdio: ['ignore', 'ignore', 'inherit'] })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`${bin} exited with status ${result.status}`)
  }
}

export async function startFixture() {
  const dir = await mkdtemp(join(tmpdir(), 'm3u8-skill-fixture-'))

  const server = createServer(async (request, response) => {
    try {
      const requestUrl = new URL(request.url || '/', 'http://127.0.0.1')
      const relative = decodeURIComponent(requestUrl.pathname).replace(/^\/+/, '')
      const filePath = normalize(join(dir, relative))
      if (!filePath.startsWith(dir)) {
        response.writeHead(403).end('forbidden')
        return
      }
      const info = await stat(filePath)
      if (!info.isFile()) {
        response.writeHead(404).end('not found')
        return
      }
      const contentTypes = {
        '.m3u8': 'application/vnd.apple.mpegurl',
        '.ts': 'video/mp2t',
        '.aac': 'audio/aac',
        '.bin': 'application/octet-stream'
      }
      response.writeHead(200, {
        'Content-Length': String(info.size),
        'Content-Type': contentTypes[extname(filePath)] || 'application/octet-stream'
      })
      createReadStream(filePath).pipe(response)
    } catch {
      response.writeHead(404).end('not found')
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`

  await writeFile(join(dir, 'key.bin'), KEY)
  await writeFile(
    join(dir, 'key_info.txt'),
    `${baseUrl}/key.bin\n${join(dir, 'key.bin')}\n${KEY.toString('hex')}\n`
  )

  run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30',
    '-t', '5', '-an',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '60',
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
    '-hls_key_info_file', join(dir, 'key_info.txt'),
    '-hls_segment_filename', join(dir, 'v%03d.ts'),
    join(dir, 'video.m3u8')
  ])

  run('ffmpeg', [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
    '-t', '5', '-vn',
    '-c:a', 'aac', '-b:a', '128k',
    '-f', 'hls', '-hls_time', '2', '-hls_playlist_type', 'vod',
    '-hls_key_info_file', join(dir, 'key_info.txt'),
    '-hls_segment_filename', join(dir, 'a%03d.aac'),
    join(dir, 'audio.m3u8')
  ])

  await writeFile(
    join(dir, 'master.m3u8'),
    `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="English",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2",AUDIO="aud"
video.m3u8
`
  )

  return {
    url: `${baseUrl}/master.m3u8`,
    dir,
    close: async () => {
      server.close()
      await rm(dir, { recursive: true, force: true })
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = await startFixture()
  console.log(
    JSON.stringify(
      {
        url: fixture.url,
        fixtureDir: fixture.dir,
        suggestedOutput: join(fixture.dir, 'out.mp4')
      },
      null,
      2
    )
  )
  console.log('Serving until Ctrl-C...')
  const shutdown = async () => {
    await fixture.close()
    process.exit(0)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
