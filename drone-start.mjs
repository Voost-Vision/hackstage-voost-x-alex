import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import { isIPv4 } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const loopback = '127.0.0.1'
const page = 'http://127.0.0.1:8797/?drone=1'
const root = import.meta.dirname
const mediaHash = 'ea4990b3082ac4fef9c1aca21f4da1933de9ef1816412c71f9c79812ebed2c7e'
const windows = {
  execFile: promisify(execFile), spawn, env: process.env, fs, home: homedir(), tmp: tmpdir(), log: console.log,
  events: process, platform: process.platform, get stdin() { return process.stdin },
  sha256: file => createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
}

class LaunchError extends Error {}

function mediaConfig(ip, path) {
  // JSON este un subset YAML. Nu încărcăm configurația publică cu all_others.
  return JSON.stringify({
    logLevel: 'error', logDestinations: ['stdout'], dumpPackets: false,
    rtsp: false, srt: false, hls: false, moq: false,
    playback: false, metrics: false, pprof: false,
    rtmp: true, rtmpAddress: `${ip}:19350`, rtmpEncryption: 'no',
    api: true, apiAddress: '127.0.0.1:19997',
    webrtc: true, webrtcAddress: '127.0.0.1:18889',
    webrtcAllowOrigins: [new URL(page).origin],
    webrtcLocalUDPAddress: '127.0.0.1:18189', webrtcLocalTCPAddress: '',
    webrtcIPsFromInterfaces: false, webrtcAdditionalHosts: [loopback], webrtcICEServers2: [],
    authMethod: 'internal',
    authInternalUsers: [
      { user: 'any', ips: [ip === loopback ? loopback : '100.64.0.0/10'],
        permissions: [{ action: 'publish', path }] },
      { user: 'any', ips: [loopback], permissions: [{ action: 'read', path }, { action: 'api' }] },
    ],
    paths: { [path]: { source: 'publisher', overridePublisher: false, record: false } },
  }, null, 2)
}

// Nu permitem suprascrierea configurației prin MTX_*, RTSP_* sau NODE_OPTIONS.
function childEnv(env) {
  const keys = ['SystemRoot', 'WINDIR', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'TEMP', 'TMP', 'APPDATA', 'LOCALAPPDATA']
  return Object.fromEntries(keys.filter(key => env[key] !== undefined).map(key => [key, env[key]]))
}

function preflight(io) {
  const media = join(io.home, 'Documents', 'VoostX-Drone', 'mediamtx-1.22.1', 'mediamtx.exe')
  let digest
  try {
    digest = io.sha256(media)
  } catch {
    throw new LaunchError('Lipsește mediamtx.exe 1.22.1 din Documents/VoostX-Drone sau nu poate fi citit.')
  }
  if (digest !== mediaHash) throw new LaunchError('MediaMTX 1.22.1 are altă amprentă SHA-256.')
  function available(name) {
    try {
      const file = join(root, name)
      io.fs.accessSync(file, fs.constants.R_OK)
      const info = io.fs.statSync(file)
      return info.isFile() && info.size > 0
    } catch {
      return false
    }
  }
  if (!available('pose.task') || !available('gesture_recognizer.task')) {
    throw new LaunchError('Verifică modelele Lite și Mâini live cu npm run setup.')
  }
  io.log(available('pose-heavy.task') ? 'Lite, Mâini live și Heavy disponibile.' : 'Lite și Mâini live disponibile.')
  return media
}

// Verificăm proprietarul local, fără conexiuni de probă la servere străine.
// netstat -ano arată destinația 0.0.0.0:0 sau [::]:0 pentru TCP în ascultare.
async function checkPorts(io, signal, ip, mediaPid, appPid) {
  const expected = new Map([
    ['TCP:19350', [ip, mediaPid]],
    ['TCP:18889', [loopback, mediaPid]],
    ['UDP:18189', [loopback, mediaPid]],
    ['TCP:19997', [loopback, mediaPid]],
    ['TCP:8797', [loopback, appPid]],
  ])
  let stdout
  try {
    const cmd = join(io.env.SystemRoot, 'System32', 'netstat.exe')
    const result = await io.execFile(cmd, ['-ano'], {
      windowsHide: true, timeout: 4000, maxBuffer: 8 * 1024 * 1024, signal,
    })
    stdout = result.stdout
  } catch {
    throw new LaunchError('Nu pot verifica porturile locale cu netstat.')
  }
  const ready = new Set()
  for (const line of stdout.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/)
    const [protocol, local, remote] = fields
    if (protocol !== 'UDP' && !(protocol === 'TCP' && ['0.0.0.0:0', '[::]:0'].includes(remote))) continue
    const pid = Number(fields.at(-1))
    const port = local.slice(local.lastIndexOf(':') + 1)
    const key = `${protocol}:${port}`
    const target = expected.get(key)
    if (target) {
      const [address, owner] = target
      if (!owner || owner !== pid) throw new LaunchError(`Portul ${port} este ocupat de alt proces.`)
      if (local !== `${address}:${port}`) throw new LaunchError(`Adresă greșită pe portul ${port}.`)
      ready.add(key)
    } else if (pid === mediaPid || pid === appPid) {
      throw new LaunchError('Un proces a deschis un port neașteptat.')
    }
  }
  return ready.size === (appPid ? 5 : 4)
}

async function tailscale(io, signal) {
  try {
    const { stdout } = await io.execFile('tailscale', ['ip', '-4'], {
      windowsHide: true, timeout: 5000, maxBuffer: 1024, signal,
    })
    const ip = stdout.trim()
    const [a, b] = ip.split('.').map(Number)
    if (isIPv4(ip) && a === 100 && b >= 64 && b < 128) return ip
  } catch {
    // Nu retransmitem ieșirea CLI.
  }
  throw new LaunchError('Lipsește o adresă IPv4 Tailscale validă. Verifică Tailscale.')
}

async function waitReady(io, signal, ip, mediaPid, appPid) {
  const deadline = performance.now() + 12000
  while (performance.now() < deadline) {
    signal.throwIfAborted()
    if (await checkPorts(io, signal, ip, mediaPid, appPid)) return
    await delay(120, undefined, { signal })
  }
  throw new LaunchError('Pornirea a expirat. Verifică porturile locale și versiunea serverului.')
}

function openPage(io) {
  const manual = () => io.log('Deschide manual pagina Voost X din terminal.')
  try {
    const handler = join(io.env.SystemRoot, 'System32', 'rundll32.exe')
    const browser = io.spawn(handler, ['url.dll,FileProtocolHandler', page], {
      windowsHide: true, stdio: 'ignore', env: childEnv(io.env),
    })
    browser.once('error', manual)
    browser.once('exit', code => { if (code) manual() })
    browser.unref()
  } catch {
    manual()
  }
}

export async function receive(args, io = windows, quit = new AbortController().signal) {
  if (args.some(arg => arg !== '--local' && arg !== '--no-browser')) {
    throw new LaunchError('Utilizare: node drone-start.mjs [--local] [--no-browser]')
  }
  const failed = new AbortController()
  const signal = AbortSignal.any([quit, failed.signal])
  const events = io.events ?? process
  const children = []
  let dir, file

  function start(label, cmd, argv, cwd, env) {
    signal.throwIfAborted()
    const child = io.spawn(cmd, argv, { cwd, env, windowsHide: true, stdio: 'ignore' })
    const fail = () => failed.abort(new LaunchError(`${label} s-a oprit. Verifică instalarea și porturile.`))
    child.on('error', fail)
    if (!child.pid) throw new LaunchError(`${label} nu a pornit.`)
    const exited = new Promise(resolve => child.once('exit', () => {
      resolve()
      fail()
    }))
    children.push({ child, exited })
    return child.pid
  }

  function terminate(force = false) {
    for (const { child } of children) {
      if (child.exitCode !== null || child.signalCode !== null) continue
      try {
        child.kill(force ? 'SIGKILL' : 'SIGTERM')
      } catch {
        // Încercăm și celălalt proces. Confirmarea este evenimentul exit.
      }
    }
  }

  async function closeChildren() {
    if (!children.length) return
    const exited = Promise.all(children.map(entry => entry.exited)).then(() => true)
    for (const force of [false, true]) {
      terminate(force)
      if (await Promise.race([exited, delay(1500, false, { ref: false })])) return
    }
    throw new LaunchError('Nu s-a confirmat oprirea proceselor Voost X.')
  }

  function removeConfig() {
    if (!dir) return
    io.fs.rmSync(file, { force: true })
    io.fs.rmdirSync(dir)
    dir = undefined
  }

  async function cleanup() {
    for (let attempt = 0; ; attempt++) {
      try {
        return removeConfig()
      } catch (error) {
        if (attempt >= 3 || !['EPERM', 'EBUSY', 'ENOTEMPTY', 'EACCES'].includes(error.code)) {
          throw new LaunchError('Nu s-a putut șterge configurația temporară Voost X.')
        }
        await delay(80 * (attempt + 1))
      }
    }
  }

  function onExit() {
    terminate()
    try { removeConfig() } catch { /* Închiderea forțată poate opri curățarea. */ }
  }

  events.once('exit', onExit)
  try {
    signal.throwIfAborted()
    const ip = args.includes('--local') ? loopback : await tailscale(io, signal)
    const media = preflight(io)
    await checkPorts(io, signal, ip)
    signal.throwIfAborted()
    const path = 'live/' + randomBytes(16).toString('hex')
    dir = io.fs.mkdtempSync(join(io.tmp, 'voost-x-'))
    file = join(dir, 'mediamtx.yml')
    io.fs.writeFileSync(file, mediaConfig(ip, path), { flag: 'wx', mode: 0o600 })
    const env = childEnv(io.env)
    const mediaPid = start('MediaMTX', media, [file], dir, env)
    await waitReady(io, signal, ip, mediaPid)
    const appEnv = { ...env, PORT: '8797', VOOST_X_DRONE: '1', VOOST_X_DRONE_IP: ip, VOOST_X_DRONE_PATH: path }
    if (io.env.VOOST_X_TESTS_DIR !== undefined) appEnv.VOOST_X_TESTS_DIR = io.env.VOOST_X_TESTS_DIR
    const appPid = start('Voost X', process.execPath, ['server.js'], root, appEnv)
    await waitReady(io, signal, ip, mediaPid, appPid)
    signal.throwIfAborted()
    io.log(`Voost X · ${page} · Enter sau Ctrl+C pentru oprire.`)
    if (!args.includes('--no-browser') && !signal.aborted) openPage(io)
    if (!signal.aborted) await once(signal, 'abort')
    signal.throwIfAborted()
  } catch (error) {
    if (signal.aborted && signal.reason === quit.reason) return
    if (failed.signal.aborted) throw failed.signal.reason
    if (error instanceof LaunchError) throw error
    throw new LaunchError('Pornirea a eșuat. Verifică directorul temporar și instalarea locală.')
  } finally {
    try {
      await closeChildren()
    } finally {
      try {
        await cleanup()
      } finally {
        events.off('exit', onExit)
      }
    }
  }
}

export async function runCli(args, io = windows) {
  if (io.platform !== 'win32') throw new LaunchError('Lansatorul Voost X necesită Windows.')
  const quit = new AbortController()
  const stop = () => quit.abort()
  const signals = ['SIGINT', 'SIGBREAK', 'SIGHUP', 'SIGTERM']
  const input = createInterface({ input: io.stdin, terminal: false, crlfDelay: Infinity })
  input.on('line', line => { if (line === '') stop() })
  input.on('error', stop)
  if (io.stdin.isTTY) input.on('close', stop)
  for (const name of signals) io.events.on(name, stop)
  try {
    await receive(args, io, quit.signal)
  } finally {
    input.close()
    for (const name of signals) io.events.off(name, stop)
  }
}

if (import.meta.main) {
  try {
    await runCli(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof LaunchError ? error.message : 'Verifică procesele Voost X și directorul temporar.')
    process.exitCode = 1
  }
}
