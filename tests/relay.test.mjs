/**
 * Test the relay core in isolation: path resolution, rule matching, body rewriting.
 * Run: node relay.test.mjs
 */

import {
  resolveUpstream,
  upstreamUrl,
  ruleFor,
  shouldRewriteBody,
  isResponsesRequest,
  applyRule,
  forwardHeaders,
} from '../relay.js'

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

console.log('path → upstream')
check(
  'host + remaining path',
  resolveUpstream('/token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/responses'),
  { host: 'token-plan.cn-beijing.maas.aliyuncs.com', path: '/compatible-mode/v1/responses' },
)
check('host only', resolveUpstream('/api.deepseek.com'), { host: 'api.deepseek.com', path: '/' })
check('ipv4 host', resolveUpstream('/127.0.0.1/v1'), { host: '127.0.0.1', path: '/v1' })
check('host with port', resolveUpstream('/127.0.0.1:8080/v1'), { host: '127.0.0.1:8080', path: '/v1' })
check('bad port rejected', resolveUpstream('/127.0.0.1:0/v1'), undefined)
check('bare word rejected', resolveUpstream('/health'), undefined)
check('empty rejected', resolveUpstream('/'), undefined)

console.log('upstream url')
check(
  'keeps query',
  upstreamUrl('token-plan.cn-beijing.maas.aliyuncs.com', '/compatible-mode/v1/responses', '?a=1'),
  'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1/responses?a=1',
)
check(
  'explicit port uses http',
  upstreamUrl('127.0.0.1:8080', '/v1/responses', ''),
  'http://127.0.0.1:8080/v1/responses',
)

console.log('rule matching')
const rules = [
  { match: 'token-plan.cn-beijing.maas.aliyuncs.com', set: { tools: [{ type: 'web_search' }] } },
  { match: 'API.DEEPSEEK.COM', set: { foo: 1 } },
]
check('exact host', ruleFor(rules, 'token-plan.cn-beijing.maas.aliyuncs.com')?.set?.tools, [{ type: 'web_search' }])
check('case-insensitive', ruleFor(rules, 'api.deepseek.com')?.set?.foo, 1)
check('unknown host passes through', ruleFor(rules, 'example.com'), undefined)

console.log('body guards')
check('json rewritten', shouldRewriteBody('application/json; charset=utf-8'), true)
check('non-json untouched', shouldRewriteBody('text/plain'), false)
check('responses endpoint', isResponsesRequest('/compatible-mode/v1/responses'), true)
check('not responses', isResponsesRequest('/compatible-mode/v1/chat/completions'), false)

console.log('rule application')
const base = { model: 'deepseek-v4-pro', input: [], store: false, tools: [{ type: 'function', name: 'read' }] }
const merged = applyRule(base, { set: { tools: [{ type: 'web_search' }, { type: 'web_extractor' }], enable_thinking: true } })
check('tools appended', merged.tools.map(t => t.type ?? t.name), ['function', 'web_search', 'web_extractor'])
check('custom field injected', merged.enable_thinking, true)
check('input not mutated', base.tools.length, 1)
check('input lacks field', 'enable_thinking' in base, false)

const twice = applyRule(merged, { set: { tools: [{ type: 'web_search' }] } })
check('no duplicate tool', twice.tools.length, 3)

const nested = applyRule({ reasoning: { effort: 'low', summary: 'auto' } }, { set: { reasoning: { effort: 'high' } } })
check('nested merge keeps siblings', nested.reasoning, { effort: 'high', summary: 'auto' })

const deep = applyRule({}, { set: { search_options: { search_strategy: 'max', forced_search: true } } })
check('arbitrary nested field', deep.search_options, { search_strategy: 'max', forced_search: true })

const arr = applyRule({ stop: ['a'] }, { set: { stop: ['b'] } })
check('array replaced not merged', arr.stop, ['b'])

const noRule = applyRule(base, {})
check('empty rule is identity', noRule, base)

console.log('headers')
const fwd = forwardHeaders({
  'content-type': 'application/json',
  'content-length': '42',
  'accept-encoding': 'gzip',
  'x-api-key': 'secret',
})
check('drops content-length', 'content-length' in fwd, false)
check('keeps content-type', fwd['content-type'], 'application/json')
check('keeps credential header', fwd['x-api-key'], 'secret')

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)