/**
 * Host half of dsh-telepathy.
 *
 * The host owns the model call and the routes; the client half owns the hint
 * inside the composer. Nothing here touches the composer itself.
 */
import { Config, resolveConfig } from './config.js'
import { createContextReader } from './context.js'
import { ownRoute } from './http.js'
import { PredictionRunner } from './predictor.js'
import { createRoutes } from './routes.js'
import { PACKAGE_VERSION } from './version.js'

export const name = 'dsh-telepathy'
export const inject = ['webServer', 'llm', 'sessions']

export { Config }

export function apply(ctx, config = {}) {
  const build = (settings) =>
    new PredictionRunner(
      ctx,
      settings,
      createContextReader({
        sessions: ctx.sessions,
        ...(settings.memoryDb !== '' ? { memoryDb: settings.memoryDb } : {}),
        ...(settings.memoryPaths.length > 0 ? { memoryPaths: settings.memoryPaths } : {}),
        memoryLimit: settings.memoryLimit,
        memoryChars: settings.memoryLineChars,
        quota: settings.quota,
        messages: settings.conversationMessages,
        messageChars: settings.conversationMessageChars,
        cacheMs: settings.memoryCacheMs,
      }),
    )

  const state = {
    name,
    sessions: ctx.sessions,
    version: PACKAGE_VERSION,
    config: resolveConfig(config),
    runner: undefined,
    /** Mount heartbeats sent by the client entry, newest last. */
    mounts: [],
    diagnostics: [],
  }
  state.runner = build(state.config)

  /**
   * Re-read this entry's config after the settings page saved something. The
   * settings service writes the profile patch and validates, but it does not
   * restart the plugin, so the running instance keeps its old numbers until it
   * hears about the write. `configuration()` is the loader's merged view; using
   * it (instead of the boot-time argument) keeps a single source of truth.
   */
  const refresh = () => {
    const editor = ctx.get('configEditor')
    // The loader normally registers the bundle name as the id, but older hosts
    // prefix it; the settings page already tolerates that, so this does too.
    const row = editor?.configuration?.().find?.((item) => {
      const id = item?.entry?.options?.id
      return id === name || (typeof id === 'string' && id.endsWith(`/${name}`))
    })
    const raw = row?.entry?.options?.config
    if (raw === undefined) return
    const next = resolveConfig(raw)
    if (JSON.stringify(next) === JSON.stringify(state.config)) return
    state.runner.dispose()
    state.config = next
    state.runner = build(next)
  }

  ctx.effect(() => {
    const disposers = [
      ctx.on('settings/document-updated', (namespace) => {
        // Same prefix tolerance as the configuration() lookup below.
        if (typeof namespace === 'string' && (namespace === name || namespace.endsWith(`/${name}`))) refresh()
      }),
      ctx.on('app-boot/config-reload', () => refresh()),
    ]
    return () => {
      for (const dispose of disposers) dispose?.()
    }
  })

  for (const route of createRoutes(state)) ownRoute(ctx, route)

  ctx.effect(() => () => {
    state.runner.dispose()
    state.mounts.length = 0
  })
}
