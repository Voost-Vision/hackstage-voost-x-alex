import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { basename, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { test } from 'node:test'

// Cele două fișiere pot fi verificate împreună și înainte de integrare.
const { receive, runCli } = await import(basename(import.meta.dirname) === 'test'
  ? '../drone-start.mjs' : './drone-start.mjs')

test('refuză un IP în afara Tailscale, rezultate multiple sau un argument de adresă', async () => {
  for (const stdout of ['100.63.255.255', '100.128.0.0', '127.0.0.1', '0.0.0.0',
    '100.65.1.1\n100.65.2.1', '100.80.1.256', '100.01.2.3', '::1', '']) {
    const calls = []
    const io = { execFile: async (...args) => { calls.push(args); return { stdout } } }
    await assert.rejects(receive([], io), /Tailscale/)
    assert.deepEqual(calls.map(([cmd, args]) => [cmd, args]), [['tailscale', ['ip', '-4']]])
  }
  await assert.rejects(receive(['--ip', '0.0.0.0'], {}), /--local/)
})

const sha = 'ea4990b3082ac4fef9c1aca21f4da1933de9ef1816412c71f9c79812ebed2c7e'

function simulation(ip = '100.70.12.45') {
  const logs = []
  const children = []
  const files = new Map()
  const removed = []
  const dir = join('C:/Temporar', 'voost-x-Simulat')
  const stop = new AbortController()
  const io = {
    home: 'C:/Simulat', tmp: 'C:/Temporar',
    stdin: new PassThrough(), events: new EventEmitter(), platform: 'win32',
    env: { SystemRoot: 'C:/Windows', USERPROFILE: 'C:/Simulat', MTX_RTSP: 'yes',
      RTSP_RTMPADDRESS: ':1935', NODE_OPTIONS: '--inspect', VOOST_X_DRONE_PATH: 'greșit' },
    log: line => logs.push(line),
    sha256: () => sha,
    fs: {
      accessSync() {},
      statSync: () => ({ size: 12, isFile: () => true }),
      mkdtempSync: () => dir,
      writeFileSync: (file, data) => files.set(file, data),
      rmSync: file => removed.push(file),
      rmdirSync: file => removed.push(file),
    },
    async execFile(cmd) {
      if (cmd === 'tailscale') return { stdout: ip + '\r\n' }
      assert.equal(basename(cmd), 'netstat.exe')
      let stdout = '  TCP 127.0.0.1:8797 127.0.0.1:50111 TIME_WAIT 0\r\n'
      if (children.length >= 1) {
        stdout += listener(19350, 50, ip) + listener(18189, 50)
        stdout += listener(18889, 50) + listener(19997, 50)
      }
      if (children.length >= 2) stdout += listener(8797, 51)
      return { stdout }
    },
    spawn(cmd, argv, options) {
      const child = Object.assign(new EventEmitter(), {
        pid: 50 + children.length, cmd, argv, options, kills: 0, exitCode: null, signalCode: null,
        exit(code) {
          this.exitCode = code
          this.emit('exit', code)
          this.emit('close', code)
        },
        kill() { this.kills++; this.exit(1); return true },
        unref() {},
      })
      children.push(child)
      return child
    },
  }
  return { io, logs, children, files, removed, dir, stop }
}

test('oprește lansarea dacă executabilul sau modelele obligatorii nu sunt disponibile', async () => {
  const { io } = simulation()
  let checked
  await assert.rejects(receive(['--local'], {
    ...io, sha256(file) { checked = file; return '0'.repeat(64) },
  }), /SHA-256/)
  assert.equal(checked, join(io.home, 'Documents', 'VoostX-Drone', 'mediamtx-1.22.1', 'mediamtx.exe'))
  for (const missing of ['pose.task', 'gesture_recognizer.task']) {
    io.fs.accessSync = file => { if (basename(file) === missing) throw Error('ENOENT') }
    await assert.rejects(receive(['--local'], io), /npm run setup/)
  }
})

const listener = (port, pid, host = '127.0.0.1') => port === 18189
  ? `  UDP    ${host}:${port}         *:*               ${pid}\r\n`
  : `  TCP    ${host}:${port}   0.0.0.0:0    LISTENING    ${pid}\r\n`

test('refuză altă sesiune sau un port ocupat inclusiv UDP și wildcard, fără a lansa procese', async () => {
  for (const port of [19350, 18889, 18189, 19997, 8797]) {
    const { io } = simulation()
    let launched = false
    io.execFile = async () => ({ stdout: listener(port, 444, port === 8797 ? '0.0.0.0' : undefined) })
    io.spawn = () => { launched = true }
    await assert.rejects(receive(['--local'], io), new RegExp(`portul ${port}`, 'i'))
    assert.equal(launched, false)
  }
})

test('o sesiune Tailscale permite un singur publisher, cu citire, ICE și API locale', async () => {
  const { io, children, logs, files, dir, removed, stop } = simulation()
  io.log = line => {
    logs.push(line)
    if (line.includes('http://127.0.0.1:8797/?drone=1')) stop.abort()
  }
  await receive(['--no-browser'], io, stop.signal)
  assert.equal(children.length, 2)
  const [media, app] = children
  const file = join(dir, 'mediamtx.yml')
  assert.equal(basename(media.cmd), 'mediamtx.exe')
  assert.deepEqual(media.argv, [file])
  assert.equal(media.options.cwd, dir)
  assert.equal(app.cmd, process.execPath)
  assert.deepEqual(app.argv, ['server.js'])
  for (const { options } of children) {
    assert.equal(options.stdio, 'ignore')
    assert.equal(options.env.MTX_RTSP, undefined)
    assert.equal(options.env.RTSP_RTMPADDRESS, undefined)
    assert.equal(options.env.NODE_OPTIONS, undefined)
  }
  const env = app.options.env
  assert.equal(env.PORT, '8797')
  assert.equal(env.VOOST_X_DRONE, '1')
  assert.equal(env.VOOST_X_DRONE_IP, '100.70.12.45')
  assert.ok(!('VOOST_X_TESTS_DIR' in env))
  const path = env.VOOST_X_DRONE_PATH
  assert.match(path, /^live\/[0-9a-f]{32}$/)
  assert.ok(!logs.join('').includes(path.slice(5)))
  assert.match(logs.join(''), /Heavy/)
  const config = JSON.parse(files.get(file))
  assert.deepEqual(config.paths, { [path]: { source: 'publisher', overridePublisher: false, record: false } })
  assert.deepEqual(config.authInternalUsers, [
    { user: 'any', ips: ['100.64.0.0/10'], permissions: [{ action: 'publish', path }] },
    { user: 'any', ips: ['127.0.0.1'], permissions: [{ action: 'read', path }, { action: 'api' }] },
  ])
  for (const enabled of ['rtmp', 'webrtc', 'api']) assert.equal(config[enabled], true)
  for (const disabled of ['rtsp', 'srt', 'hls', 'moq', 'metrics', 'pprof', 'playback', 'webrtcIPsFromInterfaces']) {
    assert.equal(config[disabled], false)
  }
  assert.equal(config.rtmpAddress, '100.70.12.45:19350')
  assert.equal(config.webrtcAddress, '127.0.0.1:18889')
  assert.equal(config.webrtcLocalUDPAddress, '127.0.0.1:18189')
  assert.equal(config.webrtcLocalTCPAddress, '')
  assert.equal(config.apiAddress, '127.0.0.1:19997')
  assert.deepEqual(config.webrtcAllowOrigins, ['http://127.0.0.1:8797'])
  assert.deepEqual(config.webrtcAdditionalHosts, ['127.0.0.1'])
  assert.deepEqual(config.webrtcICEServers2, [])
  assert.deepEqual(children.map(child => child.kills), [1, 1])
  assert.deepEqual(removed, [file, dir])
})

test('modul local deschide doar pagina pregătită și se oprește la linie goală', async () => {
  const { io, children, files, removed, logs } = simulation('127.0.0.1')
  io.env.VOOST_X_TESTS_DIR = 'C:/Simulat/Izolat'
  io.fs.statSync = file => ({ isFile: () => true, size: basename(file) === 'pose-heavy.task' ? 0 : 20 })
  const execute = io.execFile
  const commands = []
  io.execFile = async cmd => { commands.push(cmd); return execute(cmd) }
  const spawn = io.spawn
  io.spawn = (...args) => {
    const child = spawn(...args)
    if (children.length === 3) {
      io.stdin.write('continuă\r\n')
      assert.equal(children[0].kills, 0)
      io.stdin.write('\r\n')
    }
    return child
  }
  await runCli(['--local'], io)
  assert.ok(!commands.includes('tailscale'))
  assert.equal(children.length, 3)
  const [media, app, browser] = children
  assert.equal(app.options.env.VOOST_X_TESTS_DIR, io.env.VOOST_X_TESTS_DIR)
  assert.equal(app.options.env.VOOST_X_DRONE_IP, '127.0.0.1')
  assert.equal(browser.argv.at(-1), 'http://127.0.0.1:8797/?drone=1')
  assert.ok(!browser.options.env.VOOST_X_DRONE_PATH)
  assert.doesNotMatch(logs.join(''), /Heavy/)
  const config = JSON.parse(files.get(media.argv[0]))
  assert.equal(config.rtmpAddress, '127.0.0.1:19350')
  assert.deepEqual(config.authInternalUsers[0].ips, ['127.0.0.1'])
  assert.deepEqual(children.map(child => child.kills), [1, 1, 0])
  assert.equal(removed.length, 2)
})

test('Ctrl+C și închiderea consolei eliberează ambele procese și configurația o singură dată', async () => {
  const paths = new Set()
  for (const name of ['SIGINT', 'SIGHUP', 'SIGBREAK', 'SIGTERM']) {
    const { io, children, removed, dir } = simulation()
    io.log = line => {
      if (line.includes('?drone=1')) setImmediate(() => io.events.emit(name))
    }
    await runCli(['--no-browser'], io)
    paths.add(children[1].options.env.VOOST_X_DRONE_PATH)
    assert.deepEqual(children.map(child => child.kills), [1, 1])
    assert.deepEqual(removed, [join(dir, 'mediamtx.yml'), dir])
    assert.equal(io.events.listenerCount(name), 0)
  }
  assert.equal(paths.size, 4)
})

test('pierderea oricăruia dintre procese îl oprește pe celălalt și nu expune diagnosticul brut', async () => {
  for (const index of [0, 1]) {
    const { io, logs, children, removed } = simulation()
    io.log = line => {
      logs.push(line)
      if (line.includes('?drone=1')) setImmediate(() => children[index].exit(0))
    }
    await assert.rejects(runCli(['--no-browser'], io), index ? /Voost X s-a oprit/ : /MediaMTX s-a oprit/)
    assert.deepEqual(children.map(child => child.kills), index ? [1, 0] : [0, 1])
    assert.equal(removed.length, 2)
    assert.doesNotMatch(logs.join(''), /live\//)
  }
})

test('detectează o cursă pentru portul paginii sau un bind incorect și nu deschide browserul', async () => {
  for (const conflict of [listener(8797, 404), listener(8797, 51, '0.0.0.0'), listener(1935, 50)]) {
    const { io, children, removed, logs } = simulation()
    const execute = io.execFile
    io.execFile = async cmd => {
      const { stdout } = await execute(cmd)
      return { stdout: children.length === 2 ? stdout + conflict : stdout }
    }
    await assert.rejects(runCli([], io), /port/i)
    assert.deepEqual(children.map(child => child.kills), [1, 1])
    assert.equal(removed.length, 2)
    assert.doesNotMatch(logs.join(''), /drone=1/)
  }
})

test('Ctrl+C înainte de disponibilitatea MediaMTX nu mai pornește serverul', async () => {
  const { io, children, removed } = simulation()
  const execute = io.execFile
  io.execFile = async cmd => {
    if (children.length) io.events.emit('SIGINT')
    return execute(cmd)
  }
  await runCli([], io)
  assert.deepEqual(children.map(child => child.kills), [1])
  assert.equal(removed.length, 2)
})

test('eșecul lansării serverului curăță prima pornire și ascunde mesajele proceselor', async () => {
  const { io, children, removed, logs } = simulation()
  const spawn = io.spawn
  io.spawn = (...args) => {
    if (children.length) throw Error('conținut privat SDP')
    return spawn(...args)
  }
  await assert.rejects(runCli([], io), error => /Pornirea/.test(error.message) && !error.message.includes('SDP'))
  assert.deepEqual(children.map(child => child.kills), [1])
  assert.equal(removed.length, 2)
  assert.doesNotMatch(logs.join(''), /SDP|drone=1/)
})

test('reîncearcă ștergerea când Windows mai ține deschis fișierul temporar', async () => {
  const { io, removed, dir, children } = simulation()
  const remove = io.fs.rmSync
  let busy = true
  io.fs.rmSync = file => {
    if (busy) {
      busy = false
      throw Object.assign(Error('fișier ocupat'), { code: 'EBUSY' })
    }
    remove(file)
  }
  io.log = line => { if (line.includes('?drone=1')) io.events.emit('SIGINT') }
  await runCli(['--no-browser'], io)
  assert.deepEqual(children.map(child => child.kills), [1, 1])
  assert.deepEqual(removed, [join(dir, 'mediamtx.yml'), dir])
})

test('fără Tailscale sau fără verificarea porturilor nu alege altă rețea și nu creează configurația', async () => {
  for (const args of [[], ['--local']]) {
    const { io, files, children, logs } = simulation()
    io.execFile = async () => { throw Error('diagnostic privat') }
    await assert.rejects(runCli(args, io), args.length ? /netstat/ : /Tailscale/)
    assert.equal(files.size, 0)
    assert.equal(children.length, 0)
    assert.doesNotMatch(logs.join(''), /privat|drone=1/)
  }
})

test('o eroare asincronă de lansare MediaMTX nu lasă configurația pe disc', async () => {
  const { io, children, removed, dir } = simulation()
  const spawn = io.spawn
  io.spawn = (...args) => {
    const child = spawn(...args)
    child.pid = undefined
    queueMicrotask(() => child.emit('error', Error('diagnostic privat')))
    return child
  }
  await assert.rejects(runCli([], io), /MediaMTX nu a pornit/)
  assert.deepEqual(children.map(child => child.kills), [0])
  assert.deepEqual(removed, [join(dir, 'mediamtx.yml'), dir])
})
