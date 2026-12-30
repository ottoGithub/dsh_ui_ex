/** Validated live switches for every Host feature module. */
import z from '@deepseek-ai/schemastery'
import { FEATURES } from './features.generated.js'

function fieldSchema(value) {
  if (typeof value === 'boolean') return z.boolean().default(value)
  if (typeof value === 'number') return z.number().default(value)
  if (typeof value === 'string') return z.string().default(value)
  return z.any().default(value)
}

function featureSwitch(defaults = {}) {
  const options = z.object(Object.fromEntries(
    Object.entries(defaults).map(([name, value]) => [name, fieldSchema(value)]),
  ))
  return z.union([z.boolean(), options]).default(defaults.enabled !== false).volatile()
}

/** Profile switches stay live: changing one starts or stops that module without restarting the suite. */
export const Config = z.object({
  features: z.object(Object.fromEntries(
    FEATURES.map(feature => [feature.id, featureSwitch(feature.defaults)]),
  )).default({}),
})
