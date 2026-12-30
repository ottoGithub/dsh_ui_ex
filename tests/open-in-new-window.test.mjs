import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import { browserApp, browserArguments, browserEnvironment, launchProfile, windowLauncher } from '../packages/dsh-ui-ex/src/host/features/open-in-new-window.js'

const origin = 'http://127.0.0.1:3011'
const entry = `${origin}/?token=fixture`
const local = {
  peer: { principal: { kind: 'owner' }, interactions: 'answer' },
  request: { socket: { remoteAddress: '127.0.0.1' }, headers: { host: new URL(origin).host, 'content-type': 'application/json' } },
}
const session = { kind: 'session', id: 'session-A' }
const workspace = { kind: 'workspace', id: 'workspace-B' }

// No browser process or real credentials. Drive the same Host contract as the installed server.
function host(t, { login = entry, browser = {}, launchError = false } = {}) {
  let route
  const urls = []
  const ctx = {
    webServer: { getOrigin: () => origin, register: spec => { route = spec } },
    effect: install => install(),
    emit(server, name, base, entries) {
      assert.equal(server, ctx.webServer)
      assert.equal(name, 'webserver/entry-url')
      assert.equal(base, origin)
      entries.push({ label: 'dsh web', url: login, open: true })
    },
  }
  const feature = windowLauncher(ctx, browser, async (_, url) => {
    urls.push(new URL(url))
    if (launchError) throw new Error('launch failed')
  })
  t.after(() => feature.dispose())
  const call = (op, body, source = local) => feature.rpc[op](body, ctx, source)
  const redeem = url => {
    assert.equal(url.origin, origin)
    assert.equal(url.pathname, route.path)
    assert.equal(route.auth({ method: 'GET', url }), 'anonymous')
    let destination
    route.handler({ ...local.request, method: 'GET', url: url.pathname + url.search }, {
      writeHead(status, headers) {
        assert.equal(status, 303)
        assert.equal(headers['cache-control'], 'no-store')
        destination = new URL(headers.location)
      },
      end() {},
    })
    assert.equal(destination.origin, origin)
    assert.equal(destination.search, '?token=fixture')
    assert.match(destination.hash, /^#ui-ex-window=[0-9a-f]{48}$/u)
    assert.equal(route.auth({ method: 'GET', url }), 'deny')
    return destination.hash.slice('#ui-ex-window='.length)
  }
  return { urls, route, call, redeem, dispose: feature.dispose }
}

test('known Windows app paths and environment isolation', () => {
  const env = { LOCALAPPDATA: 'C:\\Local', ProgramFiles: 'C:\\Program Files', Windir: 'C:\\Windows',
    DSH_HOME: 'omitted', ANTHROPIC_API_KEY: 'omitted', NODE_OPTIONS: 'omitted', CUSTOM: 'omitted' }
  const edge = browserApp(env, file => file.endsWith('msedge.exe'))
  assert.match(edge.executable, /msedge\.exe$/u)
  const chrome = browserApp(env, () => true)
  assert.match(chrome.executable, /chrome\.exe$/u)
  const first = launchProfile(chrome)
  const second = launchProfile(chrome)
  assert.equal(first.startsWith('C:\\Local\\DeepSeekHarness\\ui-ex\\windows\\Chrome\\'), true)
  assert.notEqual(first, second)
  assert.equal(browserApp(env, () => false), undefined)
  assert.deepEqual(Object.keys(browserEnvironment(env)).sort(), ['LOCALAPPDATA', 'ProgramFiles', 'Windir'])
  const args = browserArguments(chrome, first, 'http://127.0.0.1:3011/dsh-ui-ex/window?launch=probe')
  assert.equal(args.includes('--window-size=1600,1000'), true)
  assert.equal(args.includes(`--user-data-dir=${first}`), true)
  assert.equal(args.includes('--disable-background-mode'), true)
  assert.equal(args.includes('--disable-sync'), true)
  assert.equal(args.includes('--no-first-run'), true)
  assert.equal(args.includes('--no-default-browser-check'), true)
  assert.equal(args.filter(arg => arg === '--app=http://127.0.0.1:3011/dsh-ui-ex/window?launch=probe').length, 1)
})

test('only an interactive local owner can request a fixed local destination', async t => {
  const { call, route, urls } = host(t)
  for (const caller of [
    { request: local.request },
    { ...local, peer: { ...local.peer, principal: { kind: 'guest' } } },
    { ...local, peer: { ...local.peer, interactions: 'none' } },
    { ...local, request: { ...local.request, socket: { remoteAddress: '192.0.2.1' } } },
    { ...local, request: { ...local.request, headers: { ...local.request.headers, host: 'other.invalid' } } },
  ]) assert.equal((await call('open', session, caller)).error, 'unavailable')
  assert.equal((await call('open', { kind: 'url', id: 'https://other.invalid/' })).error, 'invalid')
  assert.equal(route.auth({ method: 'GET', url: new URL(origin) }), 'deny')
  assert.equal(urls.length, 0)
  assert.equal((await host(t, { login: 'https://other.invalid/?token=fixture' }).call('open', workspace)).error, 'unavailable')
  assert.equal((await host(t, { browser: null }).call('open', workspace)).error, 'browser')
})

test('two launches are claimed once in reverse order with no target or DSH token in arguments', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const { call, urls, redeem, route } = host(t)
  const first = call('open', session)
  assert.equal((await call('open', session)).error, 'busy')
  t.mock.timers.tick(500)
  const second = call('open', workspace)
  for (const url of urls) {
    assert.match(url.search, /^\?launch=[a-f0-9]{48}$/u)
    assert.equal(route.auth({ method: 'HEAD', url }), 'deny')
    assert.equal(call('claim', { key: url.searchParams.get('launch') }), null)
  }
  const key = redeem(urls[1])
  assert.equal(call('claim', { key }, { request: local.request }), null)
  assert.deepEqual(call('claim', { key }), workspace)
  assert.equal(call('claim', { key }), null)
  assert.deepEqual(call('claim', { key: redeem(urls[0]) }), session)
  assert.deepEqual(await Promise.all([first, second]), [{ opened: true }, { opened: true }])
})

test('timeouts, disposal and failed spawn revoke outstanding handoffs', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const { call, urls, route, dispose, redeem } = host(t)
  const first = call('open', session)
  t.mock.timers.tick(30_001)
  assert.equal((await first).error, 'expired')
  assert.equal(route.auth({ method: 'GET', url: urls[0] }), 'deny')
  const next = call('open', workspace)
  const key = redeem(urls[1])
  dispose()
  assert.equal((await next).error, 'unavailable')
  assert.equal(call('claim', { key }), null)
  const bad = host(t, { launchError: true })
  assert.equal((await bad.call('open', session)).error, 'browser')
  assert.equal(bad.route.auth({ method: 'GET', url: bad.urls[0] }), 'deny')
})

// Exercise menu callbacks and navigation services without a DOM, renderer or personal data.
const source = name => readFile(new URL(`../packages/dsh-ui-ex/src/client/features/${name}.js`, import.meta.url), 'utf8')
const clientSource = await source('open-in-new-window')
const explorerSource = await source('open-in-dsh')
function client(t, rpc, child = false) {
  const location = child ? { protocol: 'http:', hostname: '127.0.0.1', hash: `#ui-ex-window=${'a'.repeat(48)}` }
    : { protocol: 'dsh-app:', hostname: 'app', hash: '' }
  const history = { replaceState(_, __, hash) { location.hash = hash } }
  const menus = {}, calls = [], listeners = new Set(), disposers = []
  const catalog = { phase: 'pending', items: [{ workspaceId: workspace.id }], archivedSessionIds: [], byId: { [session.id]: {} } }
  const list = { getSnapshot: () => catalog, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) } }
  const ctx = {
    get: name => ctx[name], inject: (_, install) => install(ctx), effect: init => disposers.push(init()), slots: { inject() {} },
    sessions: { list }, workspaces: { list }, contextMenus: {
      register(menu) { menus[menu.target] = menu; return () => delete menus[menu.target] },
      notify(key) { calls.push(key) },
    },
    uiWorkspace: { openSession(id) { calls.push(id) }, async openWorkspace(id) { calls.push(id) } },
  }
  const api = { rpc, t: key => key }
  const scope = { uiEx: { define: feature => feature.setup(ctx, api) }, window: { location, history }, setTimeout, clearTimeout }
  if (child) runInNewContext(explorerSource, scope)
  runInNewContext(clientSource, scope)
  const dispose = () => { for (const fn of disposers.splice(0)) fn?.() }
  t.after(dispose)
  return { menus, calls, catalog, listeners, location, dispose }
}

test('both menus capture their own row, keep the source unchanged and skip archived sessions', async t => {
  const requests = []
  const { menus, calls, catalog } = client(t, async (op, target) => { requests.push([op, { ...target }]); return { opened: true } })
  const [action] = menus.session.resolve({ sessionId: session.id })
  await action.run()
  await menus.workspace.resolve({ workspaceId: workspace.id })[0].run()
  assert.deepEqual(requests, [['open', session], ['open', workspace]])
  assert.deepEqual(calls, [])
  catalog.archivedSessionIds.push(session.id)
  assert.equal(menus.session.resolve({ sessionId: session.id }).length, 0)
  await action.run()
  assert.deepEqual(calls, ['invalid'])
})

for (const target of [session, workspace]) {
  test(`child waits for catalogs, navigates once to ${target.kind} and skips Explorer`, async t => {
    const { calls, catalog, listeners, location } = client(t, async op => { assert.equal(op, 'claim'); return target }, true)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(location.hash, '#ui-ex-window')
    assert.deepEqual(calls, [])
    catalog.phase = 'ready'
    for (const listener of [...listeners]) listener()
    assert.deepEqual(calls, [target.id])
    assert.equal(listeners.size, 0)
  })
}

test('a late claim cannot navigate after plugin disposal', async t => {
  const { calls, catalog, dispose } = client(t, async () => session, true)
  catalog.phase = 'ready'
  dispose()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, [])
})
