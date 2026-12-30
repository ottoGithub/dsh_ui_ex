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
