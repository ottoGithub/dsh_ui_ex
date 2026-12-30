/**
 * GENERATED FILE — do not edit.
 *
 * Assembled by `node scripts/build.mjs` from `packages/dsh-ui-ex/src/client/`.
 * Edit the sources there and rebuild; `node scripts/check.mjs` fails on a stale artifact.
 */
/**
 * Client-half template for the browser artifact.
 *
 * `scripts/build.mjs` turns this file into `packages/dsh-ui-ex/client.js` by
 * replacing the two markers: the shared helpers land inside the factory, then
 * the suite object is created, then every feature module registers itself.
 *
 * The browser cannot import sibling files at runtime, which is why the artifact
 * is assembled ahead of time. Do not edit `client.js`; edit these sources and
 * run `node scripts/build.mjs`.
 *
 * @module ui-ex/client/entry
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-ui-ex',
  factory(require) {
    const React = require('react')
    /** Must match `ROUTE` in `src/host/runtime.js`; `scripts/check.mjs` enforces it. */
    const ROUTE = '/dsh-ui-ex/rpc'

    // ---- src/client/shared/core.js ----
/**
 * Client runtime: feature registry, activation, RPC, and per-feature isolation.
 *
 * The suite ships one browser artifact for all of its features, so this file is
 * the whole framework a feature author touches on the client side:
 *
 * - `uiEx.define({ id, defaultEnabled, locales, setup })` registers a feature.
 * - `start(ctx)` follows the Host's switched-on features and mounts each one in
 *   its own child fiber, so disabling one removes its slots, listeners and timers.
 * - `setup(ctx, api)` receives `api.rpc`, `api.t`, `api.icon`, `api.h`,
 *   `api.onDispose`, and `api.warn`.
 *
 * @module ui-ex/client/shared/core
 */

/**
 * Build the suite runtime.
 * @param options - `React` from the module table and the Host route.
 * @returns the suite object with `define` and `start`.
 */
function createUiEx({ React, ROUTE }) {
  /** Registered feature definitions, in build order. */
  const features = []
  /** Live feature id -> child fiber. */
  const active = new Map()
  const REFRESH_MS = 2000

  /**
   * Report one suite problem without breaking activation.
   * @param message - what failed.
   */
  const warn = message => {
    try {
      console.warn(`ui-ex: ${message}`)
    } catch {
      // A hostile console must not break the suite.
    }
  }

  /**
   * POST one request to the suite route.
   * @param request - `{ feature?, op, payload? }`.
   * @returns the Host `value`, or throws with the Host error.
   */
  const request = async request => {
    const response = await fetch(ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(request),
      cache: 'no-store',
    })
    let body
    try {
      body = await response.json()
    } catch {
      body = undefined
    }
    if (!response.ok || body === undefined || body === null || body.ok !== true) {
      const reason = body !== undefined && body !== null && typeof body.error === 'string' ? ` ${body.error}` : ''
      throw new Error(`${request.feature === undefined ? 'suite' : request.feature}.${request.op} failed (${response.status}${reason})`)
    }
    return body.value
  }

  /**
   * Activate one feature: its locale dictionaries, then its setup.
   * @param ctx - Client context of this plugin.
   * @param feature - the registered definition.
   * @param enabled - ids the Host reports, when known.
   */
  const activate = (ctx, feature, enabled) => {
    const ns = `ui-ex.${feature.id}`
    return ctx.plugin({
      name: `ui-ex/${feature.id}`,
      apply(inner) {
        for (const [locale, dictionary] of Object.entries(feature.locales ?? {})) {
          inner.effect(() => inner.locale.register(ns, locale, dictionary), `ui-ex: ${feature.id} ${locale}`)
        }
        const t = inner.locale.bind(ns)
        const disposers = []
        const api = {
          id: feature.id,
          /** Run one op of this feature on the Host. */
          rpc: (op, payload) => request({ feature: feature.id, op, payload }),
          /** Translate one key of this feature's namespace. */
          t,
          /** Shared glyphs (see `src/client/shared/icons.js`). */
          icon: uiExIcons,
          react: React,
          h: React.createElement,
          /** Register a cleanup that runs when this feature is disabled or unloads. */
          onDispose: fn => {
            if (typeof fn === 'function') disposers.push(fn)
          },
          warn: message => warn(`[${feature.id}] ${message}`),
          /** Ids the Host reports as enabled; undefined when unknown. */
          enabledFeatures: enabled,
        }
        try {
          const instance = feature.setup(inner, api)
          if (instance !== undefined && instance !== null && typeof instance.dispose === 'function') disposers.push(instance.dispose)
        } catch (error) {
          warn(`[${feature.id}] activation failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
          throw error
        } finally {
          inner.effect(() => () => {
            for (const dispose of disposers.splice(0).reverse()) {
              try {
                dispose()
              } catch (error) {
                warn(`[${feature.id}] cleanup failed: ${error instanceof Error ? error.message : String(error)}`)
              }
            }
          }, `ui-ex/${feature.id}: feature disposal`)
        }
      },
    })
  }

  /**
   * Register one feature definition.
   * @param definition - `{ id, defaultEnabled?, locales?, setup }`.
   */
  const define = definition => {
    if (definition === null || typeof definition !== 'object') throw new Error('ui-ex: a feature definition must be an object')
    if (typeof definition.id !== 'string' || definition.id === '') throw new Error('ui-ex: a feature needs a non-empty id')
    if (typeof definition.setup !== 'function') throw new Error(`ui-ex: feature '${definition.id}' needs a setup function`)
    features.push(definition)
  }

  /**
   * Start the suite: resolve switches, then activate isolated features.
   * @param ctx - Client context of this plugin.
   */
  const start = ctx => {
    let stopped = false
    let timer = null
    let refreshing = false
    let lastKey = null
    let queue = Promise.resolve()

    const reconcile = ids => {
      queue = queue.then(async () => {
        if (stopped) return
        const wanted = new Set(ids)
        for (const [id, fiber] of [...active]) {
          if (wanted.has(id)) continue
          active.delete(id)
          try {
            await fiber.dispose()
          } catch (error) {
            warn(`[${id}] disposal failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        for (const feature of features) {
          if (!wanted.has(feature.id) || active.has(feature.id)) continue
          let fiber
          try {
            fiber = activate(ctx, feature, ids)
            active.set(feature.id, fiber)
            await fiber
          } catch (error) {
            active.delete(feature.id)
            warn(`[${feature.id}] activation failed: ${error instanceof Error ? error.message : String(error)}`)
            if (fiber !== undefined) await fiber.dispose().catch(() => {})
          }
        }
      }).catch(error => {
        warn(`feature switch update failed: ${error instanceof Error ? error.message : String(error)}`)
      })
      return queue
    }

    const refresh = async () => {
      if (stopped || refreshing) return
      refreshing = true
      try {
        const value = await request({ op: '$features' })
        if (stopped || !Array.isArray(value?.features)) return
        const ids = value.features.map(String)
        const key = [...ids].sort().join('\n')
        if (key === lastKey) return
        lastKey = key
        void reconcile(ids)
      } catch (error) {
        if (lastKey === null && !stopped) {
          warn(`feature switches are unknown, using build defaults (${error instanceof Error ? error.message : String(error)})`)
          const defaults = features.filter(feature => feature.defaultEnabled !== false).map(feature => feature.id)
          lastKey = [...defaults].sort().join('\n')
          void reconcile(defaults)
        }
      } finally {
        refreshing = false
      }
    }

    const trigger = () => { void refresh() }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') trigger()
    }
    ctx.effect(() => {
      if (typeof window !== 'undefined') {
        window.addEventListener('ui-ex:config-changed', trigger)
        window.addEventListener('focus', trigger)
      }
      document.addEventListener('visibilitychange', onVisibility)
      timer = setInterval(trigger, REFRESH_MS)
      return () => {
        stopped = true
        if (timer !== null) clearInterval(timer)
        if (typeof window !== 'undefined') {
          window.removeEventListener('ui-ex:config-changed', trigger)
          window.removeEventListener('focus', trigger)
        }
        document.removeEventListener('visibilitychange', onVisibility)
        for (const fiber of active.values()) void fiber.dispose()
        active.clear()
      }
    }, 'ui-ex: feature activation and disposal')
    void refresh()
  }

  return { define, start }
}

    // ---- src/client/shared/icons.js ----
/**
 * Shared glyphs, so every feature draws the same marks the shipped UI draws.
 *
 * The pin geometry is the Fluent 16px pushpin the Session rows use; keeping one
 * copy here is what makes a workspace pin look exactly like a Session pin.
 *
 * @module ui-ex/client/shared/icons
 */

/** Fluent pushpin body, 16×16 viewBox. */
const UI_EX_PIN_BODY = 'M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z'

/** Fluent pushpin needle, 16×16 viewBox. */
const UI_EX_PIN_NEEDLE = 'M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z'

const uiExIcons = {
  /**
   * The pushpin, in the same two states the Session rows use.
   * @param options - `{ filled }`: filled marks a pinned target.
   * @param size - rendered edge length in pixels.
   * @returns the icon element.
   */
  pin(options, size = 16) {
    const filled = options !== undefined && options !== null && options.filled === true
    return React.createElement(
      'svg',
      {
        xmlns: 'http://www.w3.org/2000/svg',
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        fill: 'none',
        strokeWidth: 1,
        'aria-hidden': true,
        style: { display: 'block' },
      },
      React.createElement('path', {
        d: UI_EX_PIN_BODY,
        fill: filled ? 'currentColor' : 'none',
        stroke: 'currentColor',
        strokeLinejoin: 'round',
      }),
      React.createElement('path', { d: UI_EX_PIN_NEEDLE, fill: 'currentColor' }),
    )
  },
}

    // ---- src/client/shared/settings-page.js ----
/**
 * Plugin-page switches shown above the component list. The page stays
 * available even when every feature is off; each change is written through the
 * Host's live settings form.
 */
function registerUiExSettings(ctx, React) {
  const NS = 'ui-ex.settings'
  const h = React.createElement
  const PACKAGE_NAME = '@local/dsh-ui-ex'
  const locales = {
    zh: {
      summary: '管理工作区排序置顶、资源管理器入口和新窗口打开。',
      title: '功能开关',
      intro: '选择要启用的功能。修改会立即保存并生效。',
      loading: '正在读取配置…',
      unavailable: '当前配置暂不可用，请确认插件已启用并重新打开此页面。',
      readonly: '当前配置不可写，请检查是否有更高优先级配置覆盖。',
      failed: '保存失败，配置未修改。请稍后重试。',
      on: '已开启',
      off: '已关闭',
      windowsOnly: '仅 Windows 可用',
      autoInstall: '首次使用时自动注册资源管理器右键菜单',
      autoInstallHint: '关闭后，仍可在启用该功能时手动运行安装脚本。',
      'feature.workspace-recency.title': '工作区排序与置顶',
      'feature.workspace-recency.description': '按最近会话活动自动排序工作区，并允许在右键菜单或「⋯」菜单中置顶。',
      'feature.open-in-dsh.title': '资源管理器右键打开文件夹',
      'feature.open-in-dsh.description': '在 Windows 资源管理器右键菜单中打开当前 DSH 的工作区。',
      'feature.open-in-new-window.title': '在新窗口打开',
      'feature.open-in-new-window.description': '在独立的本机应用窗口中打开工作区或会话，并与原窗口共用 DSH 后端。',
    },
    en: {
      summary: 'Choose which DSH UI enhancements are active.',
      title: 'Feature switches',
      intro: 'Choose which features to enable. Changes save and apply immediately.',
      loading: 'Reading configuration…',
      unavailable: 'Configuration is unavailable. Make sure the plugin is enabled, then reopen this page.',
      readonly: 'This configuration is read-only because a higher-priority layer overrides it.',
      failed: 'Could not save. The configuration was not changed. Try again.',
      on: 'On',
      off: 'Off',
      windowsOnly: 'Windows only',
      autoInstall: 'Register the Explorer context menu automatically on first use',
      autoInstallHint: 'When off, you can still run the installer manually while the feature is enabled.',
      'feature.workspace-recency.title': 'Workspace sorting and pinning',
      'feature.workspace-recency.description': 'Sort workspaces by recent session activity and pin them from the context or more menu.',
      'feature.open-in-dsh.title': 'Open folders from Explorer',
      'feature.open-in-dsh.description': 'Open a folder as a DSH workspace from the Windows Explorer context menu.',
      'feature.open-in-new-window.title': 'Open in new window',
      'feature.open-in-new-window.description': 'Open a workspace or session in a separate local app window connected to the same DSH Host.',
    },
  }
  const featureRows = {
    'workspace-recency': { windowsOnly: false },
    'open-in-dsh': { windowsOnly: true },
    'open-in-new-window': { windowsOnly: true },
  }
  let formController
  const unavailableController = {
    getSnapshot: () => ({ status: 'unavailable', value: undefined, revision: undefined, writable: false }),
    subscribe: () => () => {},
    mutate: async () => false,
  }
  const platform = typeof navigator === 'undefined' ? '' : navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || ''
  const windows = /^Win/u.test(platform) || /Windows/u.test(platform)

  for (const [locale, dict] of Object.entries(locales)) {
    ctx.effect(() => ctx.locale.register(NS, locale, dict), `ui-ex: settings ${locale}`)
  }
  const t = ctx.locale.bind(NS)

  const style = [
    '.ui-ex-settings { color: var(--dsw-alias-label-primary); max-width: 680px; padding: 4px 0 12px; }',
    '.ui-ex-settings h4 { font-size: 15px; font-weight: 600; line-height: 22px; margin: 0 0 4px; }',
    '.ui-ex-settings__intro, .ui-ex-settings__hint { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; margin: 0; }',
    '.ui-ex-settings__list { margin-top: 16px; border-top: 1px solid var(--dsw-alias-border-l1); }',
    '.ui-ex-settings__row { display: flex; align-items: flex-start; justify-content: space-between; gap: 24px; padding: 14px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }',
    '.ui-ex-settings__copy { min-width: 0; }',
    '.ui-ex-settings__title { display: block; font-size: 13px; font-weight: 600; line-height: 20px; }',
    '.ui-ex-settings__desc { display: block; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; margin-top: 3px; }',
    '.ui-ex-settings__meta { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; margin-top: 4px; display: block; }',
    '.ui-ex-settings__sub { padding: 10px 0 12px 18px; border-bottom: 1px solid var(--dsw-alias-border-l1); }',
    '.ui-ex-settings__sub .ui-ex-settings__title { font-weight: 500; }',
    '.ui-ex-settings__switch { position: relative; flex: 0 0 auto; width: 36px; height: 20px; border: 0; border-radius: 10px; padding: 0; margin-top: 1px; background: var(--dsw-alias-border-l2); cursor: pointer; transition: background .15s ease; }',
    '.ui-ex-settings__switch[aria-checked="true"] { background: var(--dsw-alias-brand-primary); }',
    '.ui-ex-settings__switch:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }',
    '.ui-ex-settings__switch:disabled { opacity: .5; cursor: default; }',
    '.ui-ex-settings__thumb { position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 50%; background: var(--dsw-alias-bg-base); transition: transform .15s ease; }',
    '.ui-ex-settings__switch[aria-checked="true"] .ui-ex-settings__thumb { transform: translateX(16px); }',
    '.ui-ex-settings__status { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 18px; margin: 12px 0 0; }',
    '.ui-ex-settings__error { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 18px; margin: 12px 0 0; }',
    '.ui-ex-settings__sub .ui-ex-settings__switch { width: 30px; height: 18px; margin-top: 0; }',
    '.ui-ex-settings__sub .ui-ex-settings__thumb { width: 12px; height: 12px; }',
    '.ui-ex-settings__sub .ui-ex-settings__switch[aria-checked="true"] .ui-ex-settings__thumb { transform: translateX(12px); }',
    '@media (prefers-reduced-motion: reduce) { .ui-ex-settings__switch, .ui-ex-settings__thumb { transition: none; } }',
  ].join('\n')

  function featureValue(value, id) {
    const entries = value?.features
    const entry = entries?.[id]
    return entry === undefined ? true : entry
  }

  function enabledOf(value) {
    return typeof value === 'boolean' ? value : value && typeof value === 'object' ? value.enabled !== false : true
  }

  function autoInstallOf(value) {
    return value && typeof value === 'object' && typeof value.autoInstall === 'boolean' ? value.autoInstall : true
  }

  function Switch({ checked, disabled, label, onToggle }) {
    return h('button', {
      type: 'button', role: 'switch', className: 'ui-ex-settings__switch',
      'aria-checked': checked, 'aria-label': label, disabled, onClick: () => onToggle(!checked),
    }, h('span', { className: 'ui-ex-settings__thumb', 'aria-hidden': true }))
  }

  function SettingsForm({ state, mutate: send }) {
    const [busy, setBusy] = React.useState(null)
    const [error, setError] = React.useState(false)
    const ready = state?.status === 'ready' && state.value !== undefined
    const writable = ready && state.writable === true && typeof state.revision === 'number'
    const featureIds = ready
      ? [
          ...Object.keys(featureRows),
          ...Object.keys(state.value.features ?? {}).filter(id => !Object.hasOwn(featureRows, id)),
        ].filter(id => Object.hasOwn(state.value.features ?? {}, id))
      : []

    const mutate = async (id, next) => {
      if (!writable || busy !== null) return
      setBusy(id)
      setError(false)
      try {
        const accepted = await send([{ op: 'set', path: ['features', id], value: next }], state.revision)
        if (!accepted) {
          setError(true)
          return
        }
        if (typeof window !== 'undefined') window.dispatchEvent(new Event('ui-ex:config-changed'))
      } catch {
        setError(true)
      } finally {
        setBusy(null)
      }
    }

    const toggleFeature = (id, enabled) => {
      const current = featureValue(state.value, id)
      const next = current !== null && typeof current === 'object' && !Array.isArray(current)
        ? { ...current, enabled }
        : enabled
      return mutate(id, next)
    }

    const toggleAutoInstall = (enabled) => {
      const current = featureValue(state.value, 'open-in-dsh')
      const next = current !== null && typeof current === 'object' && !Array.isArray(current)
        ? { ...current, enabled: true, autoInstall: enabled }
        : { enabled: true, autoInstall: enabled }
      return mutate('open-in-dsh', next)
    }

    let status = null
    if (!ready) status = t(state?.status === 'unavailable' ? 'unavailable' : 'loading')
    else if (!writable) status = t('readonly')

    return h('section', { className: 'ui-ex-settings', 'aria-labelledby': 'ui-ex-settings-title' },
      h('style', null, style),
      h('h4', { id: 'ui-ex-settings-title' }, t('title')),
      h('p', { className: 'ui-ex-settings__intro' }, t('intro')),
      ready && h('div', { className: 'ui-ex-settings__list' }, featureIds.map((id) => {
        const row = { id, windowsOnly: featureRows[id]?.windowsOnly === true, known: Object.hasOwn(featureRows, id) }
        const raw = featureValue(state.value, row.id)
        const enabled = enabledOf(raw)
        const supported = !row.windowsOnly || windows
        const disabled = !writable || busy !== null || !supported
        const title = row.known ? t(`feature.${row.id}.title`) : row.id
        const description = row.known ? t(`feature.${row.id}.description`) : ''
        const sub = row.id === 'open-in-dsh' && enabled && supported
        const nodes = [
          h('div', { className: 'ui-ex-settings__row', key: row.id },
            h('div', { className: 'ui-ex-settings__copy' },
              h('span', { className: 'ui-ex-settings__title' }, title),
              description !== '' && h('span', { className: 'ui-ex-settings__desc' }, description),
              !supported && h('span', { className: 'ui-ex-settings__meta' }, t('windowsOnly')),
            ),
            h(Switch, {
              checked: enabled, disabled, label: `${title} (${t(enabled ? 'on' : 'off')})`,
              onToggle: value => { void toggleFeature(row.id, value) },
            }),
          ),
        ]
        if (sub) {
          const auto = autoInstallOf(raw)
          nodes.push(h('div', { className: 'ui-ex-settings__sub', key: `${row.id}-auto` },
            h('div', { className: 'ui-ex-settings__row', style: { borderBottom: 0, paddingBottom: 0 } },
              h('div', { className: 'ui-ex-settings__copy' },
                h('span', { className: 'ui-ex-settings__title' }, t('autoInstall')),
                h('span', { className: 'ui-ex-settings__hint' }, t('autoInstallHint')),
              ),
              h(Switch, {
                checked: auto, disabled: !writable || busy !== null,
                label: `${t('autoInstall')} (${t(auto ? 'on' : 'off')})`,
                onToggle: value => { void toggleAutoInstall(value) },
              }),
            ),
          ))
        }
        return nodes
      })),
      status !== null && h('p', { className: 'ui-ex-settings__status', role: 'status' }, status),
      error && h('p', { className: 'ui-ex-settings__error', role: 'alert' }, t('failed')),
    )
  }

  function SettingsView({ t: translate, view }) {
    const controller = formController ?? unavailableController
    const [state, setState] = React.useState(() => controller.getSnapshot())
    React.useEffect(() => controller.subscribe(() => { setState(controller.getSnapshot()) }), [])
    if (view === 'summary') return translate('summary')
    return h(SettingsForm, {
      state,
      mutate: (ops, revision) => controller.mutate(ops, revision),
      t: translate,
    })
  }

  ctx.inject(['configForms'], (inner) => {
    const controller = inner.configForms.get('ui-ex')
    formController = controller
    inner.slots.inject('plugins.bundle.config', () => inner.slots.register({
      name: 'plugins.bundle.config', key: PACKAGE_NAME, locale: NS,
      inject: () => ({ t }),
    }, SettingsView))
  })
}

    const uiEx = createUiEx({ React, ROUTE })

    // ---- src/client/features/open-in-dsh.js ----
/**
 * Feature: open a folder from the Windows Explorer context menu (browser half).
 *
 * The browser has no file system, so this half asks the Host for a queued
 * hand-off, registers the folder as a Workspace, and opens it in the current
 * window. Polling is cheap: the Host op reads one small directory and answers
 * `null` while the queue is empty.
 *
 * @module ui-ex/client/features/open-in-dsh
 */
uiEx.define({
  id: 'open-in-dsh',
  setup(ctx, api) {
    // Secondary app windows must never win the race for Explorer's main-window queue.
    if (window.location.hash === '#ui-ex-window' || window.location.hash.startsWith('#ui-ex-window=')) return

    /** Hand-off polling period; the route costs one directory read. */
    const POLL_MS = 800

    const workspaces = ctx.get('workspaces')
    const uiWorkspace = ctx.get('uiWorkspace')
    if (workspaces === undefined || uiWorkspace === undefined) {
      api.warn('workspace services are unavailable here, so Explorer hand-offs stay inactive')
      return {}
    }

    let inFlight = false
    /** Consume at most one queued hand-off per tick. */
    const consume = async () => {
      if (inFlight) return
      inFlight = true
      try {
        const value = await api.rpc('next')
        const path = value !== null && typeof value === 'object' ? value.path : undefined
        if (typeof path !== 'string' || path.length === 0) return
        const workspace = await workspaces.create({ path })
        await uiWorkspace.openWorkspace(workspace.workspaceId)
      } catch {
        // A failed open (missing folder, refused creation) is not retried for
        // this hand-off; the Host already consumed the queue entry.
      } finally {
        inFlight = false
      }
    }

    ctx.effect(() => {
      const timer = setInterval(consume, POLL_MS)
      consume()
      return () => clearInterval(timer)
    }, 'ui-ex/open-in-dsh: consume Explorer hand-offs')

    return {}
  },
})

    // ---- src/client/features/open-in-new-window.js ----
/** Menu actions capture the clicked row. Only the receiving window navigates. */
uiEx.define({
  id: 'open-in-new-window',
  defaultEnabled: false,
  locales: {
    zh: {
      open: '在新窗口打开',
      opening: '正在打开新窗口…',
      browser: '无法启动独立窗口，请确认已安装 Microsoft Edge 或 Google Chrome。',
      unavailable: '当前连接无法打开本机窗口，请从本机 DSH 桌面端重试。',
      invalid: '工作区或会话已不可用，请检查是否已删除或归档。',
      expired: '开窗请求已失效，请从原窗口重试。',
      busy: '正在打开窗口，请稍后再试。',
      failed: '无法在新窗口打开，请稍后重试。',
    },
    en: {
      open: 'Open in new window',
      opening: 'Opening a new window…',
      browser: 'Could not launch an app window. Check that Microsoft Edge or Google Chrome is installed.',
      unavailable: 'This connection cannot open a local window. Try again from DSH Desktop on this computer.',
      invalid: 'The workspace or session is unavailable. Check whether it was deleted or archived.',
      expired: 'The window request expired. Try again from the original window.',
      busy: 'A window is opening. Try again in a moment.',
      failed: 'Could not open in a new window. Try again.',
    },
  },
  setup(ctx, api) {
    const { protocol, hostname, hash } = window.location
    const desktop = protocol === 'dsh-app:' && hostname === 'app'
    const localWeb = ['http:', 'https:'].includes(protocol) && ['127.0.0.1', '[::1]'].includes(hostname)
    if (!desktop && !localWeb) return

    function register(scope) {
      const contextMenus = scope.get('contextMenus')
      const workspaces = scope.get('workspaces')
      const sessions = scope.get('sessions')
      const uiWorkspace = scope.get('uiWorkspace')
      const iconKey = 'ui-ex.open-in-new-window'
      const icon = () => api.h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.15, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      }, api.h('path', { d: 'M7 2.5H3.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1V9M8 8l5.5-5.5m-4 0h4v4' }))

      function available(kind, id) {
        if (typeof id !== 'string' || !id) return false
        const list = workspaces.list.getSnapshot()
        if (kind === 'workspace') return list.items.some(item => item.workspaceId === id)
        return kind === 'session' && Object.hasOwn(sessions.list.getSnapshot().byId, id) && !list.archivedSessionIds.includes(id)
      }
      const notice = key => contextMenus.notify(api.t(key), false)
      const waiting = new Set()
      scope.effect(() => () => {
        for (const timer of waiting) clearTimeout(timer)
        waiting.clear()
      }, 'ui-ex: release pending window notifications')
      for (const [target, order] of [['workspace', 180], ['session', 275]]) {
        scope.effect(() => contextMenus.register({
          id: `ui-ex.${target}.open-in-new-window`, target, order,
          observe: () => [scope.locale, workspaces.list],
          resolve(value) {
            const id = target === 'workspace' ? value.workspaceId : value.sessionId
            if (!available(target, id)) return []
            return [{
              id: 'open', label: api.t('open'), icon: { key: iconKey }, failureLabel: api.t('failed'),
              async run() {
                if (!available(target, id)) return notice('invalid')
                const timer = setTimeout(() => contextMenus.notify(api.t('opening'), true), 1200)
                waiting.add(timer)
                try {
                  const result = await api.rpc('open', { kind: target, id })
                  if (waiting.has(timer) && !result?.opened) notice(result?.error ?? 'failed')
                } finally {
                  clearTimeout(timer)
                  waiting.delete(timer)
                }
              },
            }]
          },
        }), `ui-ex: open ${target} in new window`)
      }
      scope.slots.inject('contextMenu.icon', () => scope.slots.register({ name: 'contextMenu.icon', key: iconKey }, icon))

      const key = localWeb && /^#ui-ex-window=([0-9a-f]{48})$/u.exec(hash)?.[1]
      if (!key || window.location.hash !== hash) return
      // Keep only a window-role marker across reloads. Never replay the original target.
      window.history.replaceState(window.history.state, '', '#ui-ex-window')
      scope.effect(() => {
        let done = false
        let target
        const cleanups = []
        const finish = () => {
          done = true
          for (const cleanup of cleanups.splice(0)) cleanup()
        }
        const fail = reason => {
          if (done) return
          finish()
          notice(reason)
        }
        const navigate = () => {
          if (done || !target || workspaces.list.getSnapshot().phase !== 'ready' || sessions.list.getSnapshot().phase !== 'ready') return
          const { kind, id } = target
          if (!available(kind, id)) return fail('invalid')
          finish()
          try {
            if (kind === 'session') uiWorkspace.openSession(id)
            else void uiWorkspace.openWorkspace(id).catch(() => notice('failed'))
          } catch { notice('failed') }
        }
        const timeout = setTimeout(() => fail('expired'), 30_000)
        cleanups.push(() => clearTimeout(timeout), workspaces.list.subscribe(navigate), sessions.list.subscribe(navigate))
        void api.rpc('claim', { key }).then(value => {
          if (!value) return fail('expired')
          target = value
          navigate()
        }, () => fail('failed'))
        return finish
      }, 'ui-ex: navigate once after both catalogs arrive')
    }

    // The row menu services normally exist when the suite receives its switches. On a cold
    // start defer installation until all dependencies have mounted, without polling the DOM.
    const services = ['contextMenus', 'workspaces', 'sessions', 'uiWorkspace']
    if (services.every(key => ctx.get(key) !== undefined)) register(ctx)
    else ctx.inject(services, register)
  },
})

    // ---- src/client/features/workspace-recency.js ----
/**
 * Feature: workspace recency order and pinning (browser half).
 *
 * The Host keeps the durable order; this half contributes what the Host cannot
 * reach from a browser:
 *
 * - the workspace context-menu action that pins and unpins a workspace, drawn
 *   with the same pushpin glyph the Session rows use, and
 * - the recency feed: the browser already holds every Session summary the
 *   sidebar sorts by, including Sessions the Host never activated.
 *
 * @module ui-ex/client/features/workspace-recency
 */
uiEx.define({
  id: 'workspace-recency',
  locales: {
    en: {
      pin: 'Pin workspace',
      unpin: 'Unpin workspace',
      pinned: 'Workspace pinned',
      unpinned: 'Workspace unpinned',
      failed: 'The workspace pin could not be updated. Try again.',
    },
    zh: {
      pin: '置顶工作区',
      unpin: '取消置顶工作区',
      pinned: '工作区已置顶',
      unpinned: '已取消置顶',
      failed: '无法更新工作区置顶，请稍后重试。',
    },
  },
  setup(ctx, api) {
    /** Menu icon keys this feature owns inside `contextMenu.icon`. */
    const ICON_OUTLINE = 'ui-ex.workspace-pin.outline'
    const ICON_FILLED = 'ui-ex.workspace-pin.filled'
    /** How long activity bursts are collected before one recency push. */
    const SYNC_DELAY_MS = 1200

    const contextMenus = ctx.get('contextMenus')
    const sessions = ctx.get('sessions')
    const workspaces = ctx.get('workspaces')
    if (contextMenus === undefined || sessions === undefined || workspaces === undefined) {
      api.warn('the sidebar services are unavailable here, so workspace pins stay inactive')
      return {}
    }

    /** Pinned workspace ids, replaced (never mutated) on every publish. */
    let pinned = new Set()
    const listeners = new Set()
    /** Snapshot source the menu observes so a toggle re-resolves it. */
    const pinStore = {
      getSnapshot: () => pinned,
      subscribe: listener => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
    }

    /**
     * Subscribe to a store handle when it exposes one.
     * @param source - snapshot source.
     * @param listener - change listener.
     * @returns the unsubscribe function, or undefined when not subscribable.
     */
    const subscribe = (source, listener) => {
      if (source === null || typeof source !== 'object') return undefined
      if (typeof source.subscribe !== 'function') return undefined
      try {
        const dispose = source.subscribe(listener)
        return typeof dispose === 'function' ? dispose : () => {}
      } catch {
        return undefined
      }
    }

    /**
     * Publish one pin set from a Host answer.
     * @param value - `pinned` field of the Host value.
     */
    const publish = value => {
      const next = new Set(Array.isArray(value) ? value.map(String) : [])
      if (next.size === pinned.size) {
        let same = true
        for (const workspaceId of next) {
          if (!pinned.has(workspaceId)) {
            same = false
            break
          }
        }
        if (same) return
      }
      pinned = next
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch {
          // One broken observer must not stop the others.
        }
      }
    }

    /**
     * Call one op and adopt the pin set it returns.
     * @param op - feature op name.
     * @param payload - op payload.
     * @returns the Host value.
     */
    const call = async (op, payload) => {
      const value = await api.rpc(op, payload)
      if (value !== null && typeof value === 'object' && value.pinned !== undefined) publish(value.pinned)
      return value
    }

    let refreshing = false
    /** Re-read the pin set from the Host, coalescing concurrent calls. */
    const refresh = () => {
      if (refreshing) return
      refreshing = true
      void call('state')
        .catch(() => {})
        .finally(() => {
          refreshing = false
        })
    }

    let syncTimer = null
    let lastPushed = ''
    /** Send the Session recency map the sidebar already sorts by. */
    const pushRecency = async () => {
      const snapshot = sessions.list.getSnapshot()
      const byId = snapshot !== null && typeof snapshot === 'object' ? snapshot.byId : undefined
      if (byId === null || typeof byId !== 'object') return
      const entries = []
      for (const [sessionId, row] of Object.entries(byId)) {
        const updatedAt = Number(row?.updatedAt)
        if (!Number.isFinite(updatedAt) || updatedAt <= 0) continue
        entries.push([sessionId, updatedAt])
      }
      if (entries.length === 0) return
      const signature = JSON.stringify(entries)
      if (signature === lastPushed) return
      lastPushed = signature
      try {
        await call('sync', { entries })
      } catch {
        lastPushed = ''
      }
    }

    /** Defer one recency push so a burst of activity costs one request. */
    const schedulePush = () => {
      if (syncTimer !== null) return
      syncTimer = setTimeout(() => {
        syncTimer = null
        void pushRecency()
      }, SYNC_DELAY_MS)
    }

    ctx.effect(() => {
      const unsubscribe = subscribe(sessions.list, schedulePush)
      schedulePush()
      // A handle without a subscription still needs a periodic push.
      const timer = unsubscribe === undefined ? setInterval(schedulePush, 5000) : null
      return () => {
        if (unsubscribe !== undefined) unsubscribe()
        if (timer !== null) clearInterval(timer)
        if (syncTimer !== null) {
          clearTimeout(syncTimer)
          syncTimer = null
        }
      }
    }, 'ui-ex/workspace-recency: recency feed')

    ctx.effect(() => {
      const unsubscribe = subscribe(workspaces.list, refresh)
      refresh()
      const timer = unsubscribe === undefined ? setInterval(refresh, 5000) : null
      const onVisibility = () => {
        if (document.visibilityState === 'visible') refresh()
      }
      document.addEventListener('visibilitychange', onVisibility)
      return () => {
        if (unsubscribe !== undefined) unsubscribe()
        if (timer !== null) clearInterval(timer)
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }, 'ui-ex/workspace-recency: pin state feed')

    api.onDispose(() => {
      if (syncTimer !== null) {
        clearTimeout(syncTimer)
        syncTimer = null
      }
    })

    ctx.slots.inject('contextMenu.icon', function* registerMenuIcons() {
      yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_OUTLINE }, () => api.icon.pin({ filled: false }))
      yield ctx.slots.register({ name: 'contextMenu.icon', key: ICON_FILLED }, () => api.icon.pin({ filled: true }))
    })

    /**
     * Resolve one menu target payload to a workspace id.
     * @param value - context menu target payload.
     * @returns the workspace id, or an empty string.
     */
    const workspaceIdOf = value => {
      if (value === null || typeof value !== 'object') return ''
      return typeof value.workspaceId === 'string' ? value.workspaceId : ''
    }

    /**
     * Whether this peer may reorder workspaces, mirroring the access the shipped
     * drag gesture needs. An unknown answer keeps the action available.
     * @param workspaceId - target workspace.
     * @returns false only when access was explicitly refused.
     */
    const canReorder = workspaceId => {
      const remoteAccess = ctx.get('remoteAccess')
      try {
        const source = remoteAccess?.source?.('workspace', workspaceId, 'workspace/insertBefore')
        if (source === undefined || typeof source.getSnapshot !== 'function') return true
        return source.getSnapshot() !== false
      } catch {
        return true
      }
    }

    ctx.effect(() => contextMenus.register({
      id: 'workspace.pin',
      target: 'workspace',
      order: 200,
      observe: value => {
        const workspaceId = workspaceIdOf(value)
        const sources = [pinStore, ctx.locale, workspaces.list]
        if (workspaceId !== '') {
          try {
            const access = ctx.get('remoteAccess')?.source?.('workspace', workspaceId, 'workspace/insertBefore')
            if (access !== undefined) sources.push(access)
          } catch {
            // An unreadable access source must not hide the action.
          }
        }
        return sources
      },
      resolve: value => {
        const workspaceId = workspaceIdOf(value)
        if (workspaceId === '') return []
        if (!canReorder(workspaceId)) return []
        const isPinned = pinStore.getSnapshot().has(workspaceId)
        return [{
          id: 'toggle',
          label: api.t(isPinned ? 'unpin' : 'pin'),
          icon: { key: isPinned ? ICON_FILLED : ICON_OUTLINE },
          failureLabel: api.t('failed'),
          run: async () => {
            const result = await call('toggle', { workspaceId })
            const nowPinned = Array.isArray(result?.pinned) && result.pinned.includes(workspaceId)
            try {
              // A pinned workspace moves, but not always visibly; confirm it.
              contextMenus.notify?.(api.t(nowPinned ? 'pinned' : 'unpinned'), true)
            } catch {
              // Feedback is optional; the reorder already happened.
            }
          },
        }]
      },
    }), 'ui-ex/workspace-recency: workspace menu action')

    return {}
  },
})

    return {
      // Hard dependencies of the runtime itself. Every other service is looked
      // up with `ctx.get()` by the feature that needs it, so a profile without
      // one degrades that feature instead of the whole suite.
      inject: ['slots', 'locale'],
      apply(ctx) {
        registerUiExSettings(ctx, React)
        uiEx.start(ctx)
      },
    }
  },
})
