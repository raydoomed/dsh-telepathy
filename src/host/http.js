/**
 * Small HTTP helpers for the plugin's own routes.
 */
import { LIMITS } from '../shared/protocol.js'

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
}

/** Read a JSON request body, rejecting anything larger than `limit` bytes. */
export function readJson(req, limit = LIMITS.bodyBytes) {
  return new Promise((resolve, reject) => {
    const parts = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        fail(new Error('body too large'))
        req.destroy()
        return
      }
      parts.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      try {
        resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'))
      } catch (error) {
        reject(error)
      }
    })
    // A client that goes away mid-body must settle this promise too, or the
    // route handler waits forever.
    req.on('aborted', () => fail(new Error('request aborted')))
    req.on('error', fail)
  })
}

export function writeJson(res, status, payload) {
  const body = JSON.stringify(payload)
  try {
    res.writeHead(status, { ...JSON_HEADERS, 'content-length': Buffer.byteLength(body) })
    res.end(body)
  } catch {
    // The client may be gone already; a closed socket is not a route error.
  }
}

/**
 * Register one route inside this plugin's own namespace.
 *
 * `webServer.register` returns a disposer and keeps the registration until that
 * disposer runs, so a reload happens before the old one is gone would collide
 * on the path. `/dsh-telepathy/*` belongs to this plugin alone: drop any stale
 * entry for the same path, then register through `ctx.effect` so a normal
 * dispose still removes it.
 */
export function ownRoute(ctx, route) {
  try {
    const table = ctx.webServer.exact
    if (table instanceof Map && table.has(route.path)) table.delete(route.path)
  } catch {
    // Fall through: register below still reports a real conflict.
  }
  return ctx.effect(() => ctx.webServer.register(route))
}
