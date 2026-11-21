/**
 * 管理端点测试：GET 读取、POST 保存到文件、非法输入被拒、CORS 预检。
 *
 * 使用独立端口与临时配置文件，避免与正在运行的实例冲突。
 * Run: node admin.test.mjs
 */

// 必须在导入插件之前设置：插件在模块求值时读取这两个值。
const ADMIN_PORT = 18787
const CONFIG_PATH = process.env.TEMP + '\\responses-api-inject-admin-test.json'
process.env.RESPONSES_API_INJECT_ADMIN_PORT = String(ADMIN_PORT)
process.env.RESPONSES_API_INJECT_CONFIG_PATH = CONFIG_PATH

import { register } from 'node:module'
import { pathToFileURL } from 'node:url'
import { readFile, rm } from 'node:fs/promises'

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

let pass = 0
let fail = 0
/**
 * @param label - 检查项。
 * @param actual - 实际值。
 * @param expected - 期望值。
 */
function check(label, actual, expected) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) { pass += 1; console.log(`  ok   ${label}`) }
  else { fail += 1; console.log(`  FAIL ${label}\n       expected ${e}\n       actual   ${a}`) }
}

/** 判断配置文件是否存在于磁盘。 */
async function fileExists() {
  try {
    await readFile(CONFIG_PATH, 'utf8')
    return true
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
}

await rm(CONFIG_PATH, { force: true })

const cleanups = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  on() { return () => {} },
  // effect 只登记清理函数，不立即执行——真实 Cordis 语义如此。
  effect(fn) { cleanups.push(fn()) },
  get() { return undefined },
  fiber: { entry: { id: 'responses-api-inject' } },
}

apply(ctx, { listeners: [] })
await new Promise(r => setTimeout(r, 300))

const base = `http://127.0.0.1:${ADMIN_PORT}/__relay/config`

console.log('管理端点：读取当前配置')
const read = await fetch(base)
const readBody = await read.json()
check('GET 200', read.status, 200)
check('返回 listeners 数组', Array.isArray(readBody.listeners), true)
check('空配置时返回空数组', readBody.listeners.length, 0)
check('初始无配置文件', await fileExists(), false)

console.log('管理端点：保存合法配置')
const wanted = [{ port: 18888, host: '127.0.0.1', enabled: true, rules: [{ match: 'a.com', set: { tools: [{ type: 'web_search' }] } }] }]
const saveRes = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: wanted }),
})
const saveBody = await saveRes.json()
check('POST 200', saveRes.status, 200)
check('ok 为 true', saveBody.ok, true)
check('文件已创建', await fileExists(), true)
const written = JSON.parse(await readFile(CONFIG_PATH, 'utf8'))
check('文件内容正确', written.listeners, wanted)

console.log('管理端点：拒绝非法端口')
const badPort = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: [{ port: 99999, host: '127.0.0.1' }] }),
})
const badPortBody = await badPort.json()
check('非法端口被拒', badPort.status, 400)
check('给出原因', badPortBody.ok, false)
const afterBadPort = JSON.parse(await readFile(CONFIG_PATH, 'utf8'))
check('文件未被破坏', afterBadPort.listeners, wanted)

console.log('管理端点：拒绝非回环地址')
const badHost = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: [{ port: 18888, host: '0.0.0.0' }] }),
})
check('非回环被拒', badHost.status, 400)

console.log('管理端点：拒绝坏 JSON')
const badJson = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: '{not json',
})
check('坏 JSON 400', badJson.status, 400)

console.log('管理端点：未知路径 404')
const unknown = await fetch(`http://127.0.0.1:${ADMIN_PORT}/nope`)
check('未知路径 404', unknown.status, 404)

console.log('管理端点：CORS 预检')
const pre = await fetch(base, { method: 'OPTIONS' })
check('OPTIONS 204', pre.status, 204)

console.log('管理端点：清空后删除文件')
const clearRes = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: [] }),
})
check('清空成功', (await clearRes.json()).ok, true)
check('文件已删除', await fileExists(), false)

for (const off of cleanups) { try { off() } catch {} }
await new Promise(r => setTimeout(r, 200))
await rm(CONFIG_PATH, { force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)