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
const phonePage = 'https://laptop.exemplu.ts.net/drone-copy.html'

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
    phoneUrl: async () => '',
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

test('căutarea folosește doar IP-ul și semnalul, iar URL-ul ajunge la pornire doar la serverul 8797', async () => {
  const { io, children, logs, files } = simulation()
  const calls = []
  io.phoneUrl = async (...args) => { calls.push(args); return phonePage }
  const spawn = io.spawn
  const envs = []
  io.spawn = (cmd, argv, options) => {
    envs.push({ ...options.env })
    const child = spawn(cmd, argv, options)
    if (children.length === 3) io.events.emit('SIGINT')
    return child
  }
  await runCli([], io)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].length, 2)
  assert.equal(calls[0][0], '100.70.12.45')
  assert.ok(calls[0][1] instanceof AbortSignal)
  assert.equal(envs[1].PORT, '8797')
  assert.deepEqual(envs.map(env => env.VOOST_X_DRONE_PHONE_URL), [undefined, phonePage, undefined])
  assert.ok(!logs.join('').includes(phonePage))
  assert.ok(![...files.values()].join('').includes(phonePage))
})

test('fără pagina de telefon sau la eroare păstrează QR-ul RTMP și nu afișează diagnosticul', async () => {
  for (const phoneUrl of [async () => '', async () => { throw Error('diagnostic privat') }]) {
    const { io, children, logs, stop } = simulation()
    io.env.VOOST_X_DRONE_PHONE_URL = 'https://vechi.exemplu.ts.net/'
    io.phoneUrl = phoneUrl
    io.log = line => {
      logs.push(line)
      if (line.includes('?drone=1')) stop.abort()
    }
    await receive(['--no-browser'], io, stop.signal)
    const env = children[1].options.env
    assert.equal(env.VOOST_X_DRONE_PHONE_URL, undefined)
    assert.match(env.VOOST_X_DRONE_PATH, /^live\/[0-9a-f]{32}$/)
    assert.doesNotMatch(logs.join(''), /privat|live\/|ts\.net/)
  }
})

test('la expirarea verificării telefonului, --compat pornește cu QR RTMP chiar fără răspuns', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { io, children, stop } = compatible()
  const lookup = Promise.withResolvers()
  io.phoneUrl = (ip, signal) => {
    lookup.resolve(signal)
    return new Promise(() => {})
  }
  io.log = line => { if (line.includes('?drone=1')) stop.abort() }
  const running = receive(['--compat', '--no-browser'], io, stop.signal)
  const signal = await lookup.promise
  assert.equal(signal.aborted, false)
  t.mock.timers.tick(1500)
  assert.equal(signal.aborted, true)
  await running
  const env = children[1].options.env
  assert.equal(env.VOOST_X_DRONE_COMPAT, '1')
  assert.equal(env.VOOST_X_DRONE_PHONE_URL, undefined)
  assert.match(env.VOOST_X_DRONE_PATH, /^live\/[0-9a-f]{32}$/)
})

test('Ctrl+C anulează verificarea telefonului chiar fără răspuns și oprește lansarea', async () => {
  const { io, children, files } = simulation()
  let probe
  io.phoneUrl = (ip, signal) => {
    probe = signal
    io.events.emit('SIGINT')
    return new Promise(() => {})
  }
  await runCli([], io)
  assert.equal(probe.aborted, true)
  assert.equal(children.length, 0)
  assert.equal(files.size, 0)
  assert.equal(io.events.listenerCount('SIGINT'), 0)
})

test('modul local deschide doar pagina pregătită și se oprește la linie goală', async () => {
  const { io, children, files, removed, logs } = simulation('127.0.0.1')
  let lookups = 0
  io.phoneUrl = async () => { lookups++; return phonePage }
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
  assert.equal(lookups, 0)
  assert.equal(children.length, 3)
  const [media, app, browser] = children
  assert.equal(app.options.env.VOOST_X_TESTS_DIR, io.env.VOOST_X_TESTS_DIR)
  assert.equal(app.options.env.VOOST_X_DRONE_IP, '127.0.0.1')
  assert.equal(app.options.env.VOOST_X_DRONE_PHONE_URL, undefined)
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

test('doar serverul primește calea Python pentru QR, fără aliasul WindowsApps sau restul PATH', async () => {
  const { io, children } = simulation()
  const python = String.raw`C:\Simulat\AppData\Local\Programs\Python\Python313`
  io.env.Path = `.;C:\\Greșit;C:\\Simulat\\AppData\\Local\\Microsoft\\WindowsApps;${python};C:\\ffmpeg\\bin`
  io.env.PYTHONPATH = 'privat'
  io.env.VOOST_X_DRONE_COMPAT = '1'
  io.log = line => { if (line.includes('?drone=1')) setImmediate(() => io.events.emit('SIGINT')) }
  await runCli([], io)
  const [media, app, browser] = children
  assert.equal(app.options.env.PATH, python)
  for (const child of [media, browser]) assert.equal(child.options.env.PATH, undefined)
  for (const child of children) {
    assert.equal(child.options.env.Path, undefined)
    assert.equal(child.options.env.PYTHONPATH, undefined)
    assert.equal(child.options.env.VOOST_X_DRONE_COMPAT, undefined)
  }
})

function compatible(ip) {
  const sim = simulation(ip)
  const { io, children } = sim
  io.env.PATH = String.raw`.;..\bin;\\server\partaj;C:\Program Files\ffmpeg\bin`
  const execute = io.execFile
  io.execFile = async cmd => {
    const result = await execute(cmd)
    if (children.length) result.stdout += listener(18554, children[0].pid)
    return result
  }
  return sim
}

test('--compat adaugă doar RTSP TCP pe loopback și drepturi locale pentru normalized', async () => {
  for (const local of [false, true]) {
    const ip = local ? '127.0.0.1' : '100.70.12.45'
    const { io, children, files, stop } = compatible(ip)
    io.log = line => { if (line.includes('?drone=1')) stop.abort() }
    await receive(['--compat', '--no-browser', ...(local ? ['--local'] : [])], io, stop.signal)
    const [media, app] = children
    assert.equal(children.length, 2)
    assert.equal(media.options.env.VOOST_X_DRONE_COMPAT, undefined)
    assert.equal(app.options.env.VOOST_X_DRONE_COMPAT, '1')
    assert.match(app.options.env.PATH, /Python313$/)
    const path = app.options.env.VOOST_X_DRONE_PATH
    assert.match(path, /^live\/[0-9a-f]{32}$/)
    const config = JSON.parse(files.get(media.argv[0]))
    assert.equal(config.rtmpAddress, `${ip}:19350`)
    assert.equal(config.rtsp, true)
    assert.equal(config.rtspAddress, '127.0.0.1:18554')
    assert.deepEqual(config.rtspTransports, ['tcp'])
    assert.equal(config.webrtcLocalUDPAddress, '127.0.0.1:18189')
    const stream = { source: 'publisher', overridePublisher: false, record: false }
    assert.deepEqual(config.paths, { [path]: stream, normalized: stream })
    assert.deepEqual(config.authInternalUsers, [
      { user: 'any', ips: [local ? ip : '100.64.0.0/10'], permissions: [{ action: 'publish', path }] },
      { user: 'any', ips: ['127.0.0.1'], permissions: [
        { action: 'read', path }, { action: 'api' },
        { action: 'publish', path: 'normalized' }, { action: 'read', path: 'normalized' },
      ] },
    ])
  }
})

test('--compat verifică proprietarul RTSP înainte și după lansare și refuză orice UDP suplimentar', async () => {
  for (const [phase, conflict] of [
    [0, listener(18554, 444)], [1, listener(18554, 450)], [1, listener(18554, 50, '0.0.0.0')],
    [2, listener(18554, 51)], [2, '  UDP 127.0.0.1:8000 *:* 50\r\n'],
  ]) {
    const { io, children, removed } = compatible()
    const execute = io.execFile
    io.execFile = async cmd => {
      const result = await execute(cmd)
      if (cmd !== 'tailscale' && children.length === phase) result.stdout += conflict
      return result
    }
    await assert.rejects(runCli(['--compat'], io), /port/i)
    assert.equal(children.length, phase)
    assert.ok(children.every(child => child.kills === 1))
    assert.equal(removed.length, phase ? 2 : 0)
  }
})

test('refuză adresele din CLI și oprește --compat înainte de lansare dacă lipsește ffmpeg.exe din PATH', async () => {
  const { io, children, files } = compatible()
  await assert.rejects(runCli(['--compat', 'rtsp://altul'], io), /Utilizare/)
  io.fs.accessSync = file => {
    if (file.endsWith('ffmpeg.exe')) throw Error('diagnostic privat')
  }
  await assert.rejects(runCli(['--compat'], io), /ffmpeg\.exe.*PATH/i)
  assert.equal(children.length, 0)
  assert.equal(files.size, 0)
})

function sourceList(children, id) {
  const name = children[1].options.env.VOOST_X_DRONE_PATH
  const items = [
    { name: 'normalized', ready: true, source: { type: 'rtspSession' } },
    { name: 'live/altul', ready: true, source: { type: 'rtmpConn' } },
    { name, ready: Boolean(id), source: id ? { type: 'rtmpConn', id } : null },
  ]
  return { ok: true, json: async () => ({ items }) }
}

test('--compat convertește doar sursa activă, o singură dată pe conectare și oprește FFmpeg la Ctrl+C', async () => {
  const { io, children, logs, removed, dir } = compatible()
  io.phoneUrl = async () => phonePage
  const requests = []
  const states = [null, 'A', 'A', null, 'B']
  const active = []
  io.fetch = async (url, options) => {
    requests.push({ url, options })
    return sourceList(children, states.shift())
  }
  io.delay = async () => {
    active.push(children.slice(2).filter(child => !child.kills).map(child => child.pid))
    if (!states.length) io.events.emit('SIGINT')
  }
  await runCli(['--compat', '--no-browser'], io)
  assert.deepEqual(active, [[], [52], [52], [], [53]])
  assert.deepEqual(children.map(child => child.options.env.VOOST_X_DRONE_PHONE_URL),
    [undefined, phonePage, undefined, undefined])
  assert.equal(requests.length, 5)
  for (const { url, options } of requests) {
    assert.equal(url, 'http://127.0.0.1:19997/v3/paths/list')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal.aborted)
  }
  const path = children[1].options.env.VOOST_X_DRONE_PATH
  for (const { cmd, argv, options } of children.slice(2)) {
    assert.equal(cmd, String.raw`C:\Program Files\ffmpeg\bin\ffmpeg.exe`)
    assert.equal(options.stdio, 'ignore')
    assert.equal(options.windowsHide, true)
    assert.equal(options.shell, false)
    assert.equal(options.cwd, dir)
    assert.deepEqual(options.env, children[0].options.env)
    assert.equal(options.env.PATH, undefined)
    assert.equal(options.env.VOOST_X_DRONE_PATH, undefined)
    assert.deepEqual(argv.filter(arg => arg.includes('://')), [
      `rtsp://127.0.0.1:18554/${path}`, 'rtsp://127.0.0.1:18554/normalized',
    ])
    const input = argv.indexOf('-i')
    assert.ok(input > 0)
    assert.equal(argv[input + 1], `rtsp://127.0.0.1:18554/${path}`)
    assert.equal(argv.at(-1), 'rtsp://127.0.0.1:18554/normalized')
    for (const part of [argv.slice(0, input), argv.slice(input + 2)]) {
      assert.equal(part[part.indexOf('-rtsp_transport') + 1], 'tcp')
    }
    assert.ok(argv.includes('-an') && argv.includes('-nostdin'))
    for (const [option, value] of Object.entries({
      '-map': '0:v:0', '-c:v': 'libx264', '-preset': 'veryfast', '-tune': 'zerolatency',
      '-profile:v': 'baseline', '-pix_fmt': 'yuv420p', '-bf': '0', '-g': '30',
      '-x264-params': 'scenecut=0', '-crf': '18', '-threads': '4', '-f': 'rtsp',
    })) {
      assert.ok(argv.indexOf(option) > input)
      assert.equal(argv[argv.indexOf(option) + 1], value)
    }
  }
  assert.deepEqual(children.map(child => child.kills), [1, 1, 1, 1])
  assert.deepEqual(removed, [join(dir, 'mediamtx.yml'), dir])
  assert.ok(!logs.join('').includes(path.slice(5)))
})

test('schimbarea publicatorului așteaptă ieșirea FFmpeg, iar o cădere a API-ului oprește conversia', async () => {
  const { io, children, logs } = compatible('127.0.0.1')
  let step = 0
  const snapshots = []
  io.fetch = async () => {
    step++
    if (step === 3) throw Error('diagnostic privat')
    if (step === 4) return { ok: false }
    const data = await sourceList(children, step === 1 ? 'A' : 'B').json()
    const item = data.items.at(-1)
    item.online = true
    delete item.ready
    if (step === 5) item.source.type = 'rtspSession'
    return { ok: true, json: async () => data }
  }
  let overlapping = false
  const spawn = io.spawn
  io.spawn = (...args) => {
    if (children.slice(2).some(child => child.exitCode === null)) overlapping = true
    const child = spawn(...args)
    if (child.pid === 52) child.kill = () => { child.kills++; setImmediate(() => child.exit(0)) }
    return child
  }
  io.delay = async () => {
    snapshots.push(children.slice(2).filter(child => child.exitCode === null).map(child => child.pid))
    if (step >= 6) io.stdin.write('\r\n')
  }
  await runCli(['--local', '--no-browser', '--compat'], io)
  assert.deepEqual(snapshots, [[52], [53], [], [], [], [54]])
  assert.equal(overlapping, false)
  assert.ok(children.every(child => child.kills === 1))
  assert.doesNotMatch(logs.join(''), /privat|live\//)
})

test('Ctrl+C în timpul citirii stării ignoră răspunsul întârziat și nu lansează alt proces', async () => {
  const { io, children, removed } = compatible()
  let polls = 0
  io.fetch = async () => {
    if (++polls === 2) io.events.emit('SIGINT')
    return sourceList(children, String(polls))
  }
  io.delay = async () => {}
  await runCli(['--compat', '--no-browser'], io)
  assert.equal(polls, 2)
  assert.deepEqual(children.map(child => child.kills), [1, 1, 1])
  assert.equal(removed.length, 2)
  assert.equal(io.events.listenerCount('SIGINT'), 0)
})

test('FFmpeg se poate reconecta după o ieșire spontană, iar pierderea serverului oprește și conversia', async () => {
  const { io, children, removed } = compatible()
  io.fetch = async () => sourceList(children, 'A')
  let tick = 0
  io.delay = async () => {
    if (++tick === 1) children[2].exit(1)
    else children[1].exit(1)
  }
  await assert.rejects(runCli(['--compat', '--no-browser'], io), /Voost X s-a oprit/)
  assert.deepEqual(children.map(child => child.kills), [1, 0, 0, 1])
  assert.equal(removed.length, 2)
})

test('o eroare de pornire FFmpeg nu divulgă URL-ul sau cheia și închide toți copiii', async () => {
  const { io, children, removed, logs } = compatible()
  io.fetch = async () => sourceList(children, 'A')
  const spawn = io.spawn
  io.spawn = (...args) => {
    const child = spawn(...args)
    if (child.pid === 52) {
      child.pid = undefined
      queueMicrotask(() => child.emit('error', Error(child.argv.join(' '))))
    }
    return child
  }
  await assert.rejects(runCli(['--compat', '--no-browser'], io), error => {
    const text = logs.join('') + error.message
    assert.doesNotMatch(text, /rtsp:|live\//)
    assert.ok(!text.includes(children[1].options.env.VOOST_X_DRONE_PATH.slice(5)))
    return /FFmpeg/.test(error.message)
  })
  assert.deepEqual(children.map(child => child.kills), [1, 1, 0])
  assert.equal(removed.length, 2)
})

test('refuză să transmită cheia către un port RTSP preluat înainte de pornirea FFmpeg', async () => {
  const { io, children, removed } = compatible()
  const execute = io.execFile
  io.fetch = async () => {
    io.execFile = async cmd => {
      const { stdout } = await execute(cmd)
      return { stdout: stdout.replace(listener(18554, 50), listener(18554, 999)) }
    }
    return sourceList(children, 'A')
  }
  await assert.rejects(runCli(['--compat', '--no-browser'], io), /18554/)
  assert.deepEqual(children.map(child => child.kills), [1, 1])
  assert.equal(removed.length, 2)
})

test('la ieșirea procesului lansator oprește sincron inclusiv FFmpeg și șterge configurația o dată', async () => {
  const { io, children, removed, dir } = compatible()
  io.fetch = async () => sourceList(children, 'A')
  let atExit
  io.delay = async () => {
    io.events.emit('exit')
    atExit = children.map(child => child.kills)
  }
  await assert.rejects(runCli(['--compat', '--no-browser'], io), /MediaMTX s-a oprit/)
  assert.deepEqual(atExit, [1, 1, 1])
  assert.deepEqual(children.map(child => child.kills), atExit)
  assert.deepEqual(removed, [join(dir, 'mediamtx.yml'), dir])
  assert.equal(io.events.listenerCount('exit'), 0)
})
