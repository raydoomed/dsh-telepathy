/**
 * Build both halves into `dist/`.
 *
 * - host: ESM for Node, shipped as the package entry point
 * - client: one IIFE the DSH client module loader can evaluate; `react` stays
 *   external because the loader supplies it through the factory's `require`
 */
import { rm } from 'node:fs/promises'
import { build } from 'esbuild'

await rm('dist', { recursive: true, force: true })

const shared = {
  bundle: true,
  legalComments: 'none',
  logLevel: 'info',
  sourcemap: false,
}

await build({
  ...shared,
  entryPoints: ['src/host/index.js'],
  outfile: 'dist/host/index.js',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // The settings schema comes from the host's own copy; bundling a second one
  // would make the form and the loader disagree about which schema is live.
  external: ['@deepseek-ai/schemastery'],
})

await build({
  ...shared,
  entryPoints: ['src/client/entry.js'],
  outfile: 'dist/client/client.js',
  platform: 'browser',
  format: 'iife',
  target: 'es2022',
  external: ['react'],
})
