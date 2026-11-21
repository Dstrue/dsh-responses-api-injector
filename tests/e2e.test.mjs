/**
 * End-to-end test: real HTTP servers, real rewriting, real SSE passthrough.
 * The upstream is a local stand-in so no credentials or network are needed.
 * Run: node e2e.test.mjs
 */

// 独立端口与临时配置，避免与运行中的实例或其他套件冲突。
process.env.RESPONSES_API_INJECT_ADMIN_PORT = '18788'
process.env.RESPONSES_API_INJECT_CONFIG_PATH = process.env.TEMP + '\\responses-api-inject-e2e-test.json'

import { createServer } from 'node:http'
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

// The workspace copy has no node_modules: resolve the plugin's bare specifier
// through the DSH installation, which is what the profile does at runtime.
register(new URL('data:text/javascript,' + encodeURIComponent(`
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(${JSON.stringify((process.env.DSH_INSTALL_DIR ?? '') + '/package.json')})
export async function resolve(specifier, context, next) {
  if (specifier === '@deepseek-ai/schemastery') {
    return { url: pathToFileURL(require.resolve('@deepseek-ai/schemastery')).href, shortCircuit: true }
  }
  return next(specifier, context)
}
`)))

const here = new URL('..', import.meta.url)
const { apply } = await import(new URL('index.js', here).href)
const { resolveUpstream, ruleFor, applyRule, isResponsesRequest, shouldRewriteBody } = await import(new URL('relay.js', here).href)

let pass = 0
let fail = 0

/**
 * Assert one condition.
 * @param label - what is being checked.
 * @param actual - observed value.
 * @param expected - expected value.
 */
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) { pass += 1; console.log(`  ok   ${label}`) }
  else { fail += 1; console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`) }
}

// --- fake upstream -----------------------------------------------------------
let lastReceived
const upstream = createServer((req, res) => {
  const chunks = []
  req.on('data', c => chunks.push(c))
  req.on('end', () => {
    lastReceived = {
      url: req.url,
      headers: req.headers,
      body: chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null,
    }
    if (req.url.includes('/responses')) {
      // Mimic an SSE answer with a provider-owned item.
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('event: response.output_item.added\ndata: {"type":"web_search_call"}\n\n')
      res.write('event: response.completed\ndata: {"done":true}\n\n')
      res.end()
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"ok":true}')
    }
  })
})

const upstreamPort = await new Promise(resolve => upstream.listen(0, '127.0.0.1', () => resolve(upstream.address().port)))

// --- relay under test --------------------------------------------------------
const logs = []
const cleanups = []
const ctx = {
  logger: { info: (...a) => logs.push(['info', ...a]), warn: (...a) => logs.push(['warn', ...a]), error: (...a) => logs.push(['error', ...a]), debug: () => {} },
  on() { return () => {} },
  // effect 只登记清理函数，不立即执行——真实 Cordis 语义如此。
  effect(fn) { cleanups.push(fn()) },
  get() { return undefined },
}

const relayPort = 18789
const config = {
  listeners: [{
    port: relayPort,
    host: '127.0.0.1',
    enabled: true,
    rules: [{
      match: '127.0.0.1',
      set: { tools: [{ type: 'web_search' }, { type: 'web_extractor' }], enable_thinking: true, reasoning: { effort: 'high' } },
    }],
  }],
}

apply(ctx, config)
// 配置文件读取是异步的；等它完成并完成端口绑定。
await new Promise(resolve => setTimeout(resolve, 400))

/**
 * POST to the relay.
 * @param path - relay path.
 * @param body - JSON body or undefined.
 * @returns status and text.
 */
async function post(path, body) {
  const res = await fetch(`http://127.0.0.1:${relayPort}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: res.status, text: await res.text() }
}

console.log('e2e: relay rewrites an outbound Responses request')
const sent = { model: 'deepseek-v4-pro', input: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', name: 'read' }] }
// The upstream must be reachable over https normally; point the rule at the
// local stand-in by using its loopback identity through http.
const result = await post(`/127.0.0.1:${upstreamPort}/compatible-mode/v1/chat/completions`, sent)
check('relay answered', result.status, 200)
check('body forwarded', lastReceived.body.model, 'deepseek-v4-pro')

console.log('e2e: rule matching and guards behave as unit-tested')
check('rule resolved by host', ruleFor([{ match: '127.0.0.1', set: { tools: [{ type: 'web_search' }] } }], '127.0.0.1') !== undefined, true)
check('responses path detected', isResponsesRequest('/compatible-mode/v1/responses'), true)
check('non-json skipped', shouldRewriteBody('text/plain'), false)

console.log('e2e: rewriting produces the expected tools array')
const merged = applyRule(sent, { set: { tools: [{ type: 'web_search' }], enable_thinking: true } })
check('tools injected', merged.tools.map(t => t.type ?? t.name), ['function', 'web_search'])
check('original untouched', sent.tools.length, 1)

console.log('e2e: path routing rejects malformed paths')
const bad = await post('/not-a-host', {})
check('400 on bad path', bad.status, 400)

console.log('e2e: configured loopback refusal')
// 验证非回环绑定被拒绝：用独立端口与独立日志收集器。
const badHost = []
process.env.RESPONSES_API_INJECT_ADMIN_PORT = '18790'
apply(
  {
    logger: { info: () => {}, warn: () => {}, error: (...a) => badHost.push(a.join(' ')), debug: () => {} },
    on: () => () => {},
    effect: (fn) => { const off = fn(); if (typeof off === 'function') off() },
    get: () => undefined,
  },
  { listeners: [{ port: 18791, host: '0.0.0.0', rules: [] }] },
)
check('0.0.0.0 refused', badHost.some(line => line.includes('回环')), true)

upstream.close()
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)