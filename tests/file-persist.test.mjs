/**
 * 验证配置文件读写：保存后文件真的出现在磁盘上，内容可重新载入，非法输入不落盘。
 *
 * 使用独立端口与临时配置文件，避免与正在运行的实例冲突。
 * Run: node file-persist.test.mjs
 */

// 必须在导入插件之前设置环境变量：插件在模块求值时读取这两个路径。
const ADMIN_PORT = 18786
const CONFIG_PATH = process.env.TEMP + '\\responses-api-inject-test-config.json'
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

// 从干净状态开始
await rm(CONFIG_PATH, { force: true })

const cleanups = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  on() { return () => {} },
  effect(fn) { cleanups.push(fn()) },
  get() { return undefined },
  fiber: { entry: { id: 'responses-api-inject' } },
}

apply(ctx, { listeners: [] })
await new Promise(r => setTimeout(r, 300))

const base = `http://127.0.0.1:${ADMIN_PORT}/__relay/config`

console.log('初始状态')
const initial = await (await fetch(base)).json()
check('配置为空', initial.listeners, [])
check('返回配置文件路径', initial.configPath, CONFIG_PATH)

console.log('保存一个监听器')
const wanted = [{
  port: 18990,
  host: '127.0.0.1',
  enabled: true,
  rules: [{ match: 'example.com', set: { tools: [{ type: 'web_search' }], enable_thinking: true } }],
}]
const saveRes = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: wanted }),
})
const saveBody = await saveRes.json()
check('保存成功', saveBody.ok, true)
check('提示包含路径', String(saveBody.message).includes(CONFIG_PATH), true)

console.log('文件确实写到了磁盘')
let onDisk
try {
  onDisk = JSON.parse(await readFile(CONFIG_PATH, 'utf8'))
} catch (e) {
  onDisk = { error: e.message }
}
check('文件存在且可解析', onDisk.error, undefined)
check('文件内容与保存值一致', onDisk.listeners, wanted)

console.log('保存后立即生效')
const bound = await (await fetch(base)).json()
check('GET 返回新值', bound.listeners, wanted)

console.log('再保存空数组')
const clearRes = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: [] }),
})
check('清空成功', (await clearRes.json()).ok, true)

console.log('空配置不保留文件')
let existsAfterClear = true
try {
  await readFile(CONFIG_PATH, 'utf8')
} catch (e) {
  if (e.code === 'ENOENT') existsAfterClear = false
}
check('配置文件已删除', existsAfterClear, false)

const afterClearBody = await (await fetch(base)).json()
check('内存配置也为空', afterClearBody.listeners, [])

console.log('非法输入不落盘')
const bad = await fetch(base, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ listeners: [{ port: 70000, host: '127.0.0.1' }] }),
})
check('非法端口被拒', (await bad.json()).ok, false)

let existsAfterBad = true
try {
  await readFile(CONFIG_PATH, 'utf8')
} catch (e) {
  if (e.code === 'ENOENT') existsAfterBad = false
}
check('非法输入未创建文件', existsAfterBad, false)

// 清理
for (const off of cleanups) { try { off() } catch {} }
await new Promise(r => setTimeout(r, 200))
await rm(CONFIG_PATH, { force: true })

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)