/**
 * Host half of the English practice bundle — assembly only.
 *
 * The implementation lives under ./host/ (config, paths, json-store, text, pdf,
 * transcript, asr, lookup, vocab, senses, analysis, recall, graph, library, env, api, tools). This module only
 * declares the plugin identity/injections and wires the HTTP route + agent tools.
 */
import { API_PATH, createHost } from './host/api.js'
import { registerTools } from './host/tools.js'

export const name = 'english-practice'
export const inject = ['tools', 'workingDirectory', 'webServer']

export function apply(ctx) {
  const host = createHost(ctx)
  // DSH >= 0.3 gates WebServer routes by default. Keep the API on the authenticated
  // DSH session (same-origin browser cookie / desktop dsh-app proxy); host/api.js
  // still enforces its own loopback, header, Origin and live-session checks.
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: API_PATH,
    auth: 'required',
    handler: host.handleHttp,
  }), 'english-practice: http api')
  registerTools(ctx, host)
  ctx.effect(() => {
    host.startBackground()
    return () => host.dispose()
  }, 'english-practice: background analysis + dispose host')
}
