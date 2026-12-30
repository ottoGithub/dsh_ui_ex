/** Open a second client of the existing Host. Only a local owner can start an app. */
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { win32 } from 'node:path'

export const id = 'open-in-new-window'
export const platform = 'win32'
export const defaults = { enabled: true }

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const ENTRY = '/dsh-ui-ex/window'
const TTL = 30_000
// Wide enough for DSH's 1024px sidebar breakpoint even on 150% Windows scaling.
const WINDOW_SIZE = '1600,1000'

/** Never resolve an executable from the working directory, PATH or a request. */
export function browserApp(env, exists = existsSync) {
  if (!env.LOCALAPPDATA || !win32.isAbsolute(env.LOCALAPPDATA)) return
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA]
  for (const [name, file] of [['Chrome', 'Google/Chrome/Application/chrome.exe'], ['Edge', 'Microsoft/Edge/Application/msedge.exe']]) {
    for (const root of roots) {
      if (!root || !win32.isAbsolute(root)) continue
      const executable = win32.join(root, file)
      if (exists(executable)) return {
        executable,
        profileRoot: win32.join(env.LOCALAPPDATA, 'DeepSeekHarness', 'ui-ex', 'windows', name),
      }
    }
  }
}

/** Give the browser only normal Windows paths and login context, excluding Host configuration. */
export function browserEnvironment(parent) {
  const allowed = new Set([
    'systemroot', 'windir', 'systemdrive', 'temp', 'tmp', 'path', 'pathext', 'comspec',
    'appdata', 'localappdata', 'programdata', 'programfiles', 'programfiles(x86)', 'programw6432',
    'userprofile', 'username', 'userdomain', 'homedrive', 'homepath', 'public', 'computername',
  ])
  return Object.fromEntries(Object.entries(parent).filter(([name]) => allowed.has(name.toLowerCase())))
}

export function launchProfile(browser) {
  return win32.join(browser.profileRoot, randomUUID())
}

export function browserArguments(browser, profile, url) {
  return [
    `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    `--window-size=${WINDOW_SIZE}`, '--disable-background-mode', '--disable-translate', '--disable-sync',
    '--disable-features=msEdgeSync,msEdgeSignin,msEdgeIdentityFRE,msEdgeFirstRunExperience', `--app=${url}`,
  ]
}

function startApp(browser, url) {
  return new Promise((resolve, reject) => {
    const profile = launchProfile(browser)
    const child = spawn(browser.executable, browserArguments(browser, profile, url),
      { env: browserEnvironment(process.env), shell: false, detached: true, stdio: 'ignore', cwd: win32.dirname(browser.executable) })
    child.once('error', reject)
    child.once('spawn', () => { child.unref(); resolve() })
  })
}

/** Select only the official local browser entry. Never log, persist or spawn with this URL. */
function webEntry(ctx, origin) {
  const entries = []
  ctx.emit(ctx.webServer, 'webserver/entry-url', origin, entries)
  for (const entry of entries) {
    if (!entry.open || entry.label !== 'dsh web' || !URL.canParse(entry.url)) continue
    const url = new URL(entry.url)
    if (url.origin === origin && !url.username && !url.password && url.pathname === '/'
        && url.searchParams.get('token') && url.searchParams.size === 1) return url
  }
}

/** A single deadline covers process launch, DSH login and the new Client's acknowledgement. */
export function windowLauncher(ctx, browser, start = startApp) {
  const pending = new Map()
  let disposed = false
  let lastLaunch = -Infinity

  function complete(record, result) {
    pending.delete(record.key)
    clearTimeout(record.timer)
    record.resolve(result)
  }

  function lookup(key, phase) {
    const record = pending.get(key)
    if (record?.phase === phase && record.expires > Date.now()) return record
  }

  function localOrigin(request) {
    const url = new URL(ctx.webServer.getOrigin())
    if (!['127.0.0.1', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)) return
    if (!LOOPBACK.has(request?.socket?.remoteAddress) || request.headers.host !== url.host) return
    return url.origin
  }

  // This URL is a short-lived capability, never a permanent unauthenticated sign-in route.
  // WebServer still enforces its Host/Origin checks. The browser completes DSH's normal
  // root exchange. Its redirect to ./ preserves the non-login navigation fragment.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: ENTRY,
    auth: ({ method, url }) => method === 'GET' && lookup(url.searchParams.get('launch'), 'start')
      ? 'anonymous' : 'deny',
    handler(request, response) {
      const origin = localOrigin(request)
      const key = origin && new URL(request.url, origin).searchParams.get('launch')
      const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }
      const site = request.headers['sec-fetch-site']
      const record = key && lookup(key, 'start')
      if (record && request.method === 'GET' && (!site || site === 'none' || site === 'same-origin')) {
        pending.delete(key)
        const url = webEntry(ctx, origin)
        if (url) {
          record.key = randomBytes(24).toString('hex')
          record.phase = 'claim'
          pending.set(record.key, record)
          url.hash = `ui-ex-window=${record.key}`
          response.writeHead(303, { ...headers, location: url.href })
          response.end()
          return
        }
        complete(record, { error: 'unavailable' })
      }
      response.writeHead(410, headers)
      response.end('Window request expired. Open it again from DeepSeek Harness.')
    },
  }), 'ui-ex: one-use local window handoff')

  return {
    rpc: {
      async open({ kind, id }, _ctx, { request, peer }) {
        const origin = localOrigin(request)
        if (disposed || !origin || peer?.principal?.kind !== 'owner' || peer.signal?.aborted
            || peer.interactions !== 'answer' || request.headers['content-type']?.split(';')[0].trim() !== 'application/json') return { error: 'unavailable' }
        if (!['workspace', 'session'].includes(kind) || typeof id !== 'string' || !id || id.length > 256) return { error: 'invalid' }
        if (!browser) return { error: 'browser' }
        if (!webEntry(ctx, origin)) return { error: 'unavailable' }
        if (pending.size >= 12 || Date.now() - lastLaunch < 400) return { error: 'busy' }
        lastLaunch = Date.now()
        const key = randomBytes(24).toString('hex')
        const { promise, resolve } = Promise.withResolvers()
        const record = { key, phase: 'start', target: { kind, id }, expires: Date.now() + TTL, resolve }
        record.timer = setTimeout(() => complete(record, { error: 'expired' }), TTL)
        record.timer.unref()
        pending.set(key, record)
        try {
          await start(browser, `${origin}${ENTRY}?launch=${key}`)
        } catch {
          complete(record, { error: 'browser' })
        }
        return promise
      },
      claim({ key }, _ctx, { request, peer }) {
        const record = lookup(key, 'claim')
        if (!record || !localOrigin(request) || peer?.principal?.kind !== 'owner') return null
        complete(record, { opened: true })
        return record.target
      },
    },
    dispose() {
      disposed = true
      for (const record of pending.values()) complete(record, { error: 'unavailable' })
    },
  }
}

export function setup(ctx) {
  return windowLauncher(ctx, browserApp(process.env))
}
