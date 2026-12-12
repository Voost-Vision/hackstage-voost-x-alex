import { execFile } from 'node:child_process';
import { get } from 'node:https';
import { isIPv4 } from 'node:net';
import { networkInterfaces } from 'node:os';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const system = {
  networkInterfaces,
  get,
  run(file, args, options) {
    // Nu transmite comenzii configurația sau credențialele aplicației.
    const env = { PATH: process.env.PATH };
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
    return execute(file, args, { ...options, env });
  },
};
const port = 8843;
const path = '/drone-copy.html';
const magicDNS = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){2}ts\.net\.?$/i;

function tailscaleIPv4(ip) {
  if (typeof ip !== 'string' || !isIPv4(ip)) return false;
  const [first, second] = ip.split('.').map(Number);
  return first === 100 && second >= 64 && second <= 127;
}

async function checkPage(response, ip) {
  if (response.statusCode !== 200 || response.socket?.authorized !== true ||
      response.socket.remoteAddress !== ip) {
    response.destroy();
    return false;
  }
  let html = '';
  response.setEncoding('utf8');
  for await (const chunk of response) {
    if (html.length + chunk.length > 128 * 1024) return false;
    html += chunk;
  }
  return response.complete &&
    /(?:^|[\s"'=/])drone-copy\.js(?=[\s"'?#>]|$)/.test(html) &&
    /(?:^|[\s"'=/])drone-copy\.css(?=[\s"'?#>]|$)/.test(html);
}

async function discover(ip, signal, io) {
  const { stdout } = await io.run('tailscale', ['status', '--json'], {
    windowsHide: true, signal, maxBuffer: 1024 * 1024,
  });
  if (signal.aborted) return '';
  const { Self } = JSON.parse(stdout);
  if (!Array.isArray(Self?.TailscaleIPs) || !Self.TailscaleIPs.includes(ip)) return '';
  if (typeof Self.DNSName !== 'string' || !magicDNS.test(Self.DNSName)) return '';
  const host = Self.DNSName.replace(/\.$/, '').toLowerCase();
  const authority = `${host}:${port}`;
  // IP-ul fixează destinația TCP. MagicDNS rămâne identitatea TLS și HTTP.
  const valid = await new Promise((resolve, reject) => {
    io.get({
      hostname: ip, localAddress: ip, port, path, agent: false, signal,
      servername: host, rejectUnauthorized: true, headers: { Host: authority },
    }, response => checkPage(response, ip).then(resolve, reject)).on('error', reject);
  });
  return valid ? `https://${authority}${path}` : '';
}

export async function phoneUrl(ip, signal, io = system) {
  if (!tailscaleIPv4(ip) || signal?.aborted) return '';
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 2800);
  try {
    const active = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
    const local = Object.values(io.networkInterfaces()).some(entries =>
      entries?.some(entry => entry.family === 'IPv4' && !entry.internal && entry.address === ip));
    if (!local || active.aborted) return '';
    const cancelled = new Promise(resolve => {
      active.addEventListener('abort', () => resolve(''), { once: true });
    });
    return await Promise.race([cancelled, discover(ip, active, io)]);
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
    deadline.abort();
  }
}
