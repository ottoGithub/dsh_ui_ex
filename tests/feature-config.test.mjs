import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import vm from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import { Config } from '../packages/dsh-ui-ex/src/host/config.js'
import { FEATURES } from '../packages/dsh-ui-ex/src/host/features.generated.js'
import * as host from '../packages/dsh-ui-ex/index.js'

test('every feature has a live switch and existing boolean/object options still validate', () => {
  const defaults = Config({})
  for (const feature of FEATURES) {
    const schema = Config.dict.features.dict[feature.id]
    assert.equal(schema?.meta?.volatile, true, `${feature.id} must stay live`)
    const value = defaults.features[feature.id].get()
    assert.equal(typeof value === 'boolean' ? value : value.enabled, feature.defaults.enabled)
  }
  const object = Config({
    features: {
      'open-in-dsh': { enabled: true, autoInstall: false },
      'open-in-new-window': false,
      'workspace-recency': true,
    },
  })
  assert.equal(object.features['open-in-dsh'].get().autoInstall, false)
  assert.equal(object.features['open-in-dsh'].get().queueTtlHours, 24)
  assert.equal(object.features['open-in-new-window'].get(), false)
  assert.equal(object.features['workspace-recency'].get(), true)
  assert.throws(() => Config({ features: { 'open-in-new-window': 'invalid' } }))
})

test('Host starts and disposes individual feature fibers on volatile updates', async t => {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-ui-ex-config-'))
  const previous = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = temp
  t.after(async () => {
    if (previous === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = previous
    await rm(temp, { recursive: true, force: true })
  })
  const routes = new Map()
  const root = new Context()
  root.provide('webServer', {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
    getOrigin: () => 'http://127.0.0.1:14157',
  })
  const fiber = root.plugin(host, {
    features: {
      'open-in-dsh': { enabled: false, autoInstall: false },
      'open-in-new-window': false,
      'workspace-recency': false,
    },
  })
  await fiber
  t.after(async () => { await fiber.dispose() })
  assert.deepEqual([...routes.keys()], ['/dsh-ui-ex/rpc'])
  const rpc = routes.get('/dsh-ui-ex/rpc')
  const enabled = async () => {
    let body
    const request = {
      method: 'POST',
      socket: { remoteAddress: '127.0.0.1' },
      headers: { host: '127.0.0.1:14157', 'content-type': 'application/json' },
      async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ op: '$features' })) },
    }
    const response = { statusCode: 0, setHeader() {}, end(text) { body = JSON.parse(text) } }
    await rpc.handler(request, response, {
      principal: { kind: 'owner' }, interactions: 'answer', signal: new AbortController().signal,
    })
    return body.value.features
  }
  assert.deepEqual(await enabled(), [])
  const live = fiber.effectiveConfig.features
  const write = (id, value) => {
    const ref = live[id]
    const symbol = Object.getOwnPropertySymbols(ref)[0]
    ref[symbol](value)
  }
  write('open-in-dsh', { enabled: true, autoInstall: false })
  write('open-in-new-window', true)
  root.emit('loader/volatile-update')
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual([...routes.keys()].sort(), ['/dsh-ui-ex/rpc', '/dsh-ui-ex/window'])
  assert.deepEqual(await enabled(), ['open-in-dsh', 'open-in-new-window'])
  write('open-in-new-window', false)
  root.emit('loader/volatile-update')
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual([...routes.keys()], ['/dsh-ui-ex/rpc'])
  assert.deepEqual(await enabled(), ['open-in-dsh'])
})

test('client runtime follows switch changes and disposes removed feature resources', async t => {
  const source = await readFile(new URL('../packages/dsh-ui-ex/src/client/shared/core.js', import.meta.url), 'utf8')
  let hostFeatures = ['first']
  const eventListeners = new Map()
  const window = {
    addEventListener(type, fn) { (eventListeners.get(type) ?? eventListeners.set(type, new Set()).get(type)).add(fn) },
    removeEventListener(type, fn) { eventListeners.get(type)?.delete(fn) },
    dispatchEvent(event) { for (const fn of [...(eventListeners.get(event.type) ?? [])]) fn(event) },
  }
  const document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
  }
  const sandbox = {
    window, document, console, setInterval, clearInterval, setTimeout, clearTimeout, Promise,
    uiExIcons: {},
    React: { createElement() { return {} } },
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, value: { features: hostFeatures } }) }),
  }
  vm.createContext(sandbox)
  vm.runInContext(`${source}\nglobalThis.__createUiEx = createUiEx`, sandbox)
  const uiEx = sandbox.__createUiEx({ React: sandbox.React, ROUTE: '/dsh-ui-ex/rpc' })
  const log = []
  for (const id of ['first', 'second']) {
    uiEx.define({
      id,
      locales: { en: { label: id } },
      setup(inner, api) {
        log.push(`start ${id}`)
        inner.effect(() => {
          log.push(`effect ${id}`)
          return () => { log.push(`stop effect ${id}`) }
        })
        api.onDispose(() => { log.push(`dispose api ${id}`) })
        return { dispose() { log.push(`dispose instance ${id}`) } }
      },
    })
  }
  const rootCleanups = []
  const rootCtx = {
    locale: { register() { return () => {} }, bind() { return key => key } },
    effect(execute) {
      const cleanup = execute()
      if (typeof cleanup === 'function') rootCleanups.push(cleanup)
      return cleanup
    },
    plugin(definition) {
      const disposers = []
      const inner = {
        locale: rootCtx.locale,
        effect(execute) {
          const cleanup = execute()
          if (typeof cleanup === 'function') disposers.push(cleanup)
          return cleanup
        },
      }
      definition.apply(inner)
      let disposed = false
      return {
        async dispose() {
          if (disposed) return
          disposed = true
          for (const cleanup of disposers.splice(0).reverse()) await cleanup()
        },
      }
    },
  }
  t.after(() => { for (const cleanup of rootCleanups) cleanup() })
  uiEx.start(rootCtx)
  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve))
  }
  await settle()
  assert.deepEqual(log, ['start first', 'effect first'])
  hostFeatures = ['second']
  window.dispatchEvent({ type: 'ui-ex:config-changed' })
  await settle()
  assert.equal(log.includes('stop effect first'), true)
  assert.equal(log.includes('dispose api first'), true)
  assert.equal(log.includes('dispose instance first'), true)
  assert.equal(log.includes('start second'), true)
  assert.equal(log.filter(entry => entry === 'start first').length, 1)
  hostFeatures = []
  window.dispatchEvent({ type: 'ui-ex:config-changed' })
  await settle()
  assert.equal(log.includes('stop effect second'), true)
  for (const cleanup of rootCleanups.splice(0)) cleanup()
})

test('plugin configuration page renders switches and writes live field paths', async () => {
  const source = await readFile(new URL('../packages/dsh-ui-ex/src/client/shared/settings-page.js', import.meta.url), 'utf8')
  const dictionaries = {}
  let registration
  let refreshEvents = 0
  const calls = []
  const snapshot = {
    status: 'ready',
    writable: true,
    revision: 7,
    value: {
      features: {
        'workspace-recency': true,
        'open-in-dsh': { enabled: true, autoInstall: false },
        'open-in-new-window': true,
      },
    },
  }
  const controller = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    async mutate(ops, revision) { calls.push([ops, revision]); return true },
  }
  const React = {
    createElement(type, props, ...children) {
      const resolved = props ?? {}
      const flat = children.flat(Infinity)
      if (typeof type === 'function') {
        return type({ ...resolved, children: children.length === 0 ? resolved.children : flat })
      }
      return { type, props: resolved, children: flat }
    },
    useState(initial) { return [typeof initial === 'function' ? initial() : initial, () => {}] },
    useEffect(execute) { execute() },
  }
  const ctx = {
    effect(execute) { return execute() },
    inject(_, install) { install(ctx) },
    configForms: { get(ns) { assert.equal(ns, 'ui-ex'); return controller } },
    locale: {
      register(ns, locale, dict) { dictionaries[locale] = dict; return () => {} },
      bind() { return key => dictionaries.zh[key] ?? key },
    },
    slots: {
      inject(name, install) { install() },
      register(options, component) { registration = { options, component }; return () => {} },
    },
  }
  const sandbox = {
    React, navigator: { platform: 'Win32' },
    window: { dispatchEvent(event) { if (event.type === 'ui-ex:config-changed') refreshEvents++ } },
    Event: class { constructor(type) { this.type = type } },
  }
  vm.createContext(sandbox)
  vm.runInContext(`${source}\nglobalThis.__register = registerUiExSettings`, sandbox)
  sandbox.__register(ctx, React)
  assert.equal(registration.options.name, 'plugins.bundle.config')
  assert.equal(registration.options.key, '@local/dsh-ui-ex')
  const View = registration.component
  assert.equal(typeof View({ view: 'summary', t: ctx.locale.bind() }), 'string')
  const tree = View({ view: 'page', t: ctx.locale.bind() })
  const switches = []
  const walk = node => {
    if (node === null || typeof node !== 'object') return
    if (node.props?.role === 'switch') switches.push(node)
    for (const child of node.children ?? []) walk(child)
  }
  walk(tree)
  assert.equal(switches.length, 4)
  const find = label => switches.find(node => node.props['aria-label'].startsWith(label))
  find('工作区排序与置顶').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify([[{ op: 'set', path: ['features', 'workspace-recency'], value: false }], 7]))
  find('资源管理器右键打开文件夹 (').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify([[{
    op: 'set', path: ['features', 'open-in-dsh'], value: { enabled: false, autoInstall: false },
  }], 7]))
  find('首次使用时自动注册资源管理器右键菜单 (已关闭)').props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(JSON.stringify(calls.at(-1)), JSON.stringify([[{
    op: 'set', path: ['features', 'open-in-dsh'], value: { enabled: true, autoInstall: true },
  }], 7]))
  assert.equal(refreshEvents, 3)
})
