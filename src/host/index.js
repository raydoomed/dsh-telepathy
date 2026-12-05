/**
 * Host half of dsh-telepathy.
 *
 * The host owns the model call and the routes; the client half owns the hint
 * inside the composer. Nothing here touches the composer itself.
 */
import { createContextReader } from './context.js'
import { ownRoute } from './http.js'
import { PredictionRunner } from './predictor.js'
import { createRoutes } from './routes.js'
import { PACKAGE_VERSION } from './version.js'

export const name = 'dsh-telepathy'
export const inject = ['webServer', 'llm', 'sessions']

export function apply(ctx, config = {}) {
  const settings = config && typeof config === 'object' ? config : {}
  const state = {
    name,
    sessions: ctx.sessions,
    version: PACKAGE_VERSION,
    config: settings,
    runner: new PredictionRunner(
      ctx,
      settings,
      createContextReader({
        sessions: ctx.sessions,
        ...(typeof settings.memoryDb === 'string' && settings.memoryDb !== ''
          ? { memoryDb: settings.memoryDb }
          : {}),
        ...(Number.isFinite(settings.memoryLimit) && settings.memoryLimit > 0
          ? { memoryLimit: Math.trunc(settings.memoryLimit) }
          : {}),
        ...(Array.isArray(settings.memoryPaths)
          ? { memoryPaths: settings.memoryPaths.filter((path) => typeof path === 'string' && path !== '') }
          : {}),
      }),
    ),
    /** Mount heartbeats sent by the client entry, newest last. */
    mounts: [],
    diagnostics: [],
  }

  for (const route of createRoutes(state)) ownRoute(ctx, route)

  ctx.effect(() => () => {
    state.runner.dispose()
    state.mounts.length = 0
  })
}
