/**
 * Host entry of the suite.
 *
 * The suite is one DSH bundle with one Host row. Everything it contributes is a
 * *feature module* under `features/`: this file only reads the row's config,
 * decides which features are enabled, gives each one a small runtime api, and
 * dispatches the shared RPC route to it.
 *
 * The feature table is generated (`features.generated.js`) from the directory, so
 * adding a feature is: write `features/<id>.js`, write `src/client/features/<id>.js`,
 * run `node scripts/build.mjs`. See `docs/adding-a-feature.md`.
 *
 * @module @local/dsh-ui-ex
 */
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ROUTE,
  createStateStore,
  readJsonBody,
  sendJson,
} from './runtime.js'
import { FEATURES } from './features.generated.js'
import { Config } from './config.js'

export const name = 'ui-ex'
export { Config }

/**
 * The route needs the web server, which exists in every browser-capable profile.
 * The route keeps Web Server's `required` admission: the authenticated
 * same-origin page calls it, so the Host/Origin fence and Peer authentication
 * have already run before the handler is invoked. Features that need more
 * services look them up with `ctx.get()` and degrade to a logged no-op instead
 * of blocking activation.
 */
export const inject = ['webServer']

/**
 * Resolve one feature's effective switches: defaults, then row overrides.
 * A bare boolean in `config.features[id]` means `{ enabled: <boolean> }`.
 * @param defaults - the feature's declared defaults.
 * @param override - the row's value for this feature.
 * @returns the merged switches.
 */
function valueOf(value) {
  return typeof value?.get === 'function' ? value.get() : value
}

function resolveOptions(defaults, override) {
  const value = valueOf(override)
  if (value === false) return { ...defaults, enabled: false }
  if (value === true || value === undefined || value === null) return { ...defaults }
  if (typeof value !== 'object') return { ...defaults }
  return { ...defaults, ...value }
}

/**
 * Activate the enabled feature modules and serve their RPC ops on one route.
 * @param ctx - Host context with webServer and connection.
 * @param config - the row's config; `config.features` switches features.
 */
export async function apply(ctx, config) {
  const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const home = process.env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  const rowConfig = config !== null && typeof config === 'object' ? config : {}
  const warn = message => {
    try {
      ctx.logger?.warn?.(`ui-ex: ${message}`)
    } catch {
      // Logging must never break the suite.
    }
  }

  const state = createStateStore({ directory: join(home, 'dsh-ui-ex'), warn })

  /** id -> feature API value for every module that activated successfully. */
  const active = new Map()
  /** ids the browser half should activate; the source of truth for switches. */
  const enabled = []
  /** id -> { fiber, signature } for running feature modules. */
  const running = new Map()
  let disposed = false
  let queue = Promise.resolve()

  const desired = () => {
    const features = rowConfig.features !== null && typeof rowConfig.features === 'object' ? rowConfig.features : {}
    return FEATURES.flatMap(feature => {
      if (feature.platform && feature.platform !== process.platform) return []
      const options = resolveOptions(feature.defaults ?? {}, features[feature.id])
      if (options.enabled === false) return []
      return [{ feature, options, signature: JSON.stringify(options) }]
    })
  }

  const stop = async id => {
    const record = running.get(id)
    if (record === undefined) return
    running.delete(id)
    active.delete(id)
    const index = enabled.indexOf(id)
    if (index >= 0) enabled.splice(index, 1)
    try {
      await record.fiber.dispose()
    } catch (error) {
      warn(`[${id}] dispose failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const start = async ({ feature, options, signature }) => {
    let instance
    const api = {
      ctx,
      options,
      packageRoot,
      state: {
        read: () => state.read(feature.id),
        write: value => state.write(feature.id, value),
      },
      warn: message => warn(`[${feature.id}] ${message}`),
    }
    const fiber = ctx.plugin({
      name: `ui-ex-${feature.id}`,
      apply(inner) {
        try {
          const value = feature.setup(inner, { ...api, ctx: inner })
          instance = value ?? {}
          if (typeof instance.dispose === 'function') {
            inner.effect(() => () => instance.dispose(), `ui-ex/${feature.id}: instance disposal`)
          }
        } catch (error) {
          warn(`[${feature.id}] setup failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
          throw error
        }
      },
    })
    try {
      await fiber
    } catch (error) {
      warn(`[${feature.id}] setup failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
    }
    if (instance !== undefined && !disposed) {
      running.set(feature.id, { fiber, signature })
      active.set(feature.id, instance)
      if (!enabled.includes(feature.id)) enabled.push(feature.id)
    } else {
      await fiber.dispose().catch(error => warn(`[${feature.id}] failed to clean up: ${String(error)}`))
    }
  }

  const reconcile = async () => {
    if (disposed) return
    const next = desired()
    for (const feature of FEATURES) {
      const target = next.find(item => item.feature.id === feature.id)
      const current = running.get(feature.id)
      if (current !== undefined && (target === undefined || target.signature !== current.signature)) {
        await stop(feature.id)
      }
    }
    for (const target of next) {
      if (!running.has(target.feature.id)) await start(target)
    }
  }

  const schedule = () => {
    queue = queue.then(reconcile).catch(error => {
      warn(`feature switch update failed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return queue
  }

  ctx.on('loader/volatile-update', () => { void schedule() })

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE,
    auth: 'required',
    handler: async (req, res, peer) => {
      if (req.method !== 'POST') {
        res.statusCode = 405
        res.setHeader('allow', 'POST')
        res.end()
        return
      }
      const body = await readJsonBody(req)
      if (!body.ok) {
        sendJson(res, body.status, { ok: false, error: body.status === 413 ? 'too-large' : 'bad-json' })
        return
      }
      const request = body.value
      if (request === null || typeof request !== 'object') {
        sendJson(res, 400, { ok: false, error: 'bad-request' })
        return
      }
      // Suite-level op: the browser half asks which features are on.
      if (request.op === '$features') {
        sendJson(res, 200, { ok: true, value: { features: enabled } })
        return
      }
      const feature = active.get(String(request.feature ?? ''))
      if (feature === undefined) {
        sendJson(res, 404, { ok: false, error: 'unknown-feature', value: { features: enabled } })
        return
      }
      const handler = typeof request.op === 'string' && Object.hasOwn(feature.rpc ?? {}, request.op)
        ? feature.rpc[request.op] : undefined
      if (typeof handler !== 'function') {
        sendJson(res, 400, { ok: false, error: 'unknown-op' })
        return
      }
      try {
        const value = await handler(request.payload ?? {}, ctx, { peer, request: req })
        sendJson(res, 200, { ok: true, value: value ?? null })
      } catch (error) {
        warn(`[${String(request.feature)}] op '${String(request.op)}' failed: ${error instanceof Error ? error.message : String(error)}`)
        sendJson(res, 500, { ok: false, error: 'operation-failed', message: error instanceof Error ? error.message : String(error) })
      }
    },
  }), `ui-ex: POST ${ROUTE}`)

  ctx.effect(() => () => {
    disposed = true
    for (const record of running.values()) void record.fiber.dispose()
    running.clear()
    active.clear()
    void state.flushAll()
  }, 'ui-ex: feature disposal')

  await schedule()
}
