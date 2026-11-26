/**
 * 本地请求中转的 Host 端。
 *
 * 每个监听器绑定一个回环端口。发往
 * `http://127.0.0.1:<端口>/<上游域名>/<原路径>` 的请求，会按 `match` 等于该域名的规则
 * 改写请求体，再转发到 `https://<上游域名>/<原路径>`，响应原样回传。
 *
 * 只允许绑定回环地址：中转能看到调用方的凭据，绝不能暴露到其他机器。
 *
 * @module dsh-responses-api-injector
 */

import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { readFile, writeFile, rename, mkdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import z from '@deepseek-ai/schemastery'
import {
  applyRule,
  forwardHeaders,
  isResponsesRequest,
  readBody,
  resolveUpstream,
  ruleFor,
  shouldRewriteBody,
  upstreamUrl,
} from './relay.js'

/** Cordis 插件名。 */
export const name = 'dsh-responses-api-injector'

/**
 * 管理端点端口。
 *
 * 它必须独立于转发监听器：没有监听器时仍要能保存第一个监听器，否则设置页
 * 无法初始化。因此这个端口总是绑定，与 `listeners` 的内容无关。
 *
 * 默认 8786；设置页与插件必须对同一个端口达成一致。需要变化时由环境变量
 * 显式覆盖（例如测试避让正在运行的实例），此时设置页需同步修改。
 */
const ADMIN_PORT = Number(process.env.RESPONSES_API_INJECT_ADMIN_PORT ?? 8786)

/** 管理端点只接受回环连接。 */
const ADMIN_HOST = '127.0.0.1'

/**
 * 解析配置文件的绝对路径。
 *
 * 不写死任何用户路径：优先取环境变量，其次放在本 profile 目录下，
 * 最后退回 DSH 主目录。换机器、换用户名、换 profile 都不需要改代码。
 *
 * @param ctx - 插件上下文，从中读取 profile 与 home 目录。
 * @returns 配置文件的绝对路径。
 */
function resolveConfigPath(ctx) {
  const override = process.env.RESPONSES_API_INJECT_CONFIG_PATH
  if (override !== undefined && override.length > 0) return override
  const profileDir = ctx.get('profileContext')?.dir
  if (typeof profileDir === 'string' && profileDir.length > 0) {
    return join(profileDir, 'dsh-responses-api-injector.json')
  }
  const home = process.env.DSH_HOME ?? join(homedir(), '.dsh')
  return join(home, 'dsh-responses-api-injector.json')
}

/** 单个请求体的上限，与模型请求的实际体量匹配。 */
const MAX_BODY_BYTES = 256 * 1024 * 1024

/** 允许绑定的主机；其他地址会把凭据暴露出去。 */
const ALLOWED_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])

/**
 * 插件配置。
 *
 * 这里只保留一个可选的初始值：真正的持久化配置在 profile 目录下的
 * `dsh-responses-api-injector.json` 里，由设置页写入、插件启动时读取。两者都不经过
 * DSH 的配置系统，因此不会触发 HMR 事务或 Loader 重载。
 */
export const Config = z.object({
  listeners: z.array(z.object({
    port: z.number().min(1).max(65535).default(8787).description('监听端口'),
    host: z.string().default('127.0.0.1').description('绑定地址，仅允许回环'),
    enabled: z.boolean().default(true).description('是否启用'),
    rules: z.array(z.object({
      match: z.string().description('上游域名'),
      set: z.dict(z.any()).description('合并到请求体顶层的任意字段；tools 为追加'),
    })).default([]).description('按上游域名匹配的改写规则'),
  })).default([]).description('初始监听器；配置文件存在时以文件为准'),
})

/**
 * 校验并归一化一个监听器条目。
 * @param raw - 配置中的监听器。
 * @param index - 序号，用于诊断信息。
 * @returns 归一化后的监听器。
 * @throws 当该条目无法安全绑定时。
 */
function normalizeListener(raw, index) {
  const label = `监听器 #${index + 1}`
  if (raw === null || typeof raw !== 'object') throw new Error(`${label}：不是对象`)
  const port = Number(raw.port)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${label}：端口必须是 1-65535`)
  const host = typeof raw.host === 'string' && raw.host.length > 0 ? raw.host : '127.0.0.1'
  if (!ALLOWED_HOSTS.has(host)) {
    throw new Error(`${label}：只能绑定回环地址（127.0.0.1、::1、localhost），拒绝 "${host}"`)
  }
  const rules = Array.isArray(raw.rules) ? raw.rules.filter(rule => rule !== null && typeof rule === 'object') : []
  for (const rule of rules) {
    if (typeof rule.match !== 'string' || rule.match.trim().length === 0) {
      throw new Error(`${label}：每条规则都需要非空的 match 域名`)
    }
  }
  return { port, host, enabled: raw.enabled !== false, rules }
}

/**
 * 按协议选择上游传输。
 * @param url - 绝对上游地址。
 * @param options - 方法与请求头；请求体另行写入。
 * @returns 出站请求对象。
 */
function openUpstream(url, options) {
  const parsed = new globalThis.URL(url)
  const transport = parsed.protocol === 'http:' ? httpRequest : httpsRequest
  return transport(parsed, options)
}

/**
 * 挂载配置好的监听器。
 * @param ctx - 插件上下文。
 * @param config - 已解析的配置。
 */
export function apply(ctx, config) {
  const listeners = new Map()

  /** 本次运行使用的配置文件路径，按 profile 推导得出。 */
  const CONFIG_PATH = resolveConfigPath(ctx)

  /** 运行期生效的监听器列表；启动时从配置文件读入，保存时更新。 */
  let active = Array.isArray(config?.listeners) ? config.listeners : []

  /**
   * 读取配置文件。
   * @returns 文件中的监听器数组；文件不存在或损坏时返回空数组。
   */
  const loadConfigFile = async () => {
    try {
      const text = await readFile(CONFIG_PATH, 'utf8')
      const parsed = JSON.parse(text)
      return Array.isArray(parsed?.listeners) ? parsed.listeners : []
    } catch (error) {
      if (error?.code === 'ENOENT') return []
      ctx.logger.warn('dsh-responses-api-injector：配置文件读取失败（%s），按空配置启动', error?.message ?? error)
      return []
    }
  }

  /**
   * 把监听器列表写入配置文件。
   *
   * 用临时文件 + 重命名保证原子性：中途失败不会留下半截文件。
   *
   * @param next - 完整的监听器数组。
   * @returns 保存结果与给用户看的说明。
   */
  const saveListeners = async next => {
    const sanitized = Array.isArray(next) ? next : []
    try {
      for (const item of sanitized) {
        if (item === null || typeof item !== 'object') throw new Error('监听器必须是对象')
        if (!Number.isInteger(item.port) || item.port < 1 || item.port > 65535) throw new Error('端口必须是 1-65535 的整数')
        if (!ALLOWED_HOSTS.has(item.host ?? '127.0.0.1')) throw new Error('绑定地址只能是回环地址')
      }
    } catch (error) {
      return { ok: false, message: `写入失败：${error.message}` }
    }

    // 空配置不保留文件：删除它，磁盘上不留任何残留。
    if (sanitized.length === 0) {
      try {
        await rm(CONFIG_PATH, { force: true })
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return { ok: false, message: `写入失败：${detail}` }
      }
      active = []
      reconcile()
      return { ok: true, message: '已清空配置，监听器全部停止，配置文件已删除。' }
    }

    try {
      await mkdir(dirname(CONFIG_PATH), { recursive: true })
      const temporary = join(dirname(CONFIG_PATH), `.dsh-responses-api-injector.${Date.now()}.tmp`)
      await writeFile(temporary, `${JSON.stringify({ listeners: sanitized }, null, 2)}\n`, 'utf8')
      await rename(temporary, CONFIG_PATH)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `写入失败：${detail}` }
    }

    // 就地生效：无需重载插件，端口按新配置增删。
    active = sanitized
    reconcile()
    return { ok: true, message: `已保存到 ${CONFIG_PATH}，共 ${sanitized.length} 个监听器，端口已生效。` }
  }

  /** 读取当前配置（供设置页初始化表单）。 */
  const readListeners = () => ({ ok: true, listeners: active })

  /** 管理端点只处理 /__relay/config，其余路径一律 404。 */
  const handleAdmin = async (req, res) => {
    res.setHeader('access-control-allow-origin', '*')
    res.setHeader('access-control-allow-headers', 'content-type')
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS')
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://relay.local')
    if (url.pathname !== '/__relay/config') {
      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: '未知的管理路径' }))
      return
    }
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(readListeners()))
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: '仅支持 GET 与 POST' }))
      return
    }
    let raw
    try {
      raw = await readBody(req, 8 * 1024 * 1024)
    } catch (error) {
      res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: `请求体过大：${error.message}` }))
      return
    }
    let payload
    try {
      payload = JSON.parse(raw.toString('utf8'))
    } catch (error) {
      res.writeHead(400, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: `JSON 解析失败：${error.message}` }))
      return
    }
    const result = await saveListeners(payload?.listeners)
    res.writeHead(result.ok ? 200 : 400, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(result))
  }

  /**
   * 处理一个入站请求：解析上游、按规则改写、转发并把响应流回传。
   */
  const handle = async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://relay.local')
    const target = resolveUpstream(url.pathname)
    if (target === undefined) {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('dsh-responses-api-injector：路径应为 /<上游域名>/<路径>\n')
      return
    }
    const rule = ruleFor(active.flatMap(entry => (entry.rules ?? [])), target.host)
    const absolute = upstreamUrl(target.host, target.path, url.search)

    let body
    try {
      body = await readBody(req, MAX_BODY_BYTES)
    } catch (error) {
      res.writeHead(413, { 'content-type': 'text/plain; charset=utf-8' })
      res.end(`dsh-responses-api-injector：${error.message}\n`)
      return
    }

    let payload = body
    const rewritable = rule !== undefined
      && shouldRewriteBody(req.headers['content-type'])
      && isResponsesRequest(target.path)
      && body.length > 0
    if (rewritable) {
      try {
        const parsed = JSON.parse(body.toString('utf8'))
        payload = Buffer.from(JSON.stringify(applyRule(parsed, rule)), 'utf8')
      } catch (error) {
        // 解析失败的请求体原样转发：中转不该制造上游本来能处理的失败。
        ctx.logger.warn('dsh-responses-api-injector：无法改写 %s（%s），按原样转发', absolute, error.message)
      }
    }

    const headers = forwardHeaders(req.headers)
    if (payload.length > 0) headers['content-length'] = String(payload.length)
    if (rule !== undefined) ctx.logger.info('dsh-responses-api-injector：%s %s%s', req.method, absolute, rewritable ? '（已改写）' : '')

    // 响应原样流回，不做任何解析或记录：中转只负责改写请求体。
    await new Promise(resolve => {
      const upstream = openUpstream(absolute, { method: req.method, headers })
      upstream.on('response', answer => {
        res.writeHead(answer.statusCode ?? 502, answer.statusMessage, forwardHeaders(answer.headers))
        answer.pipe(res)
        answer.on('end', resolve)
        answer.on('error', () => resolve())
      })
      upstream.on('error', error => {
        ctx.logger.warn('dsh-responses-api-injector：上游请求失败 %s：%s', absolute, error.message)
        if (!res.headersSent) {
          res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(`dsh-responses-api-injector：上游请求失败：${error.message}\n`)
        } else res.end()
        resolve()
      })
      if (payload.length > 0) upstream.write(payload)
      upstream.end()
    })
  }

  /** 绑定一个监听器。 */
  const bind = (entry) => {
    const key = `${entry.host}:${entry.port}`
    if (listeners.has(key)) return
    const server = createServer((req, res) => {
      handle(req, res).catch(error => {
        ctx.logger.error('dsh-responses-api-injector：请求处理失败 %s', error?.stack ?? error)
        if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('dsh-responses-api-injector：内部错误\n')
      })
    })
    server.on('error', error => {
      ctx.logger.error('dsh-responses-api-injector：无法监听 %s：%s', key, error.message)
      listeners.delete(key)
    })
    server.listen(entry.port, entry.host, () => {
      ctx.logger.info('dsh-responses-api-injector：已监听 http://%s:%d → /<上游域名>/<路径>', entry.host, entry.port)
    })
    listeners.set(key, server)
  }

  /** 关闭全部转发监听器。 */
  const close = () => {
    for (const [key, server] of listeners) {
      server.close()
      ctx.logger.info('dsh-responses-api-injector：已关闭 %s', key)
    }
    listeners.clear()
  }

  /**
   * 启动管理端点。
   *
   * 它总是绑定 ADMIN_PORT，与 `listeners` 无关：没有转发监听器时，设置页仍需
   * 读配置、保存第一个监听器。绑定失败不影响转发功能，只记日志。
   */
  const adminServer = createServer((req, res) => {
    handleAdmin(req, res).catch(error => {
      ctx.logger.error('dsh-responses-api-injector：管理端点处理失败 %s', error?.stack ?? error)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, message: '管理端点内部错误' }))
    })
  })
  adminServer.on('error', error => {
    ctx.logger.error('dsh-responses-api-injector：管理端点无法监听 %s:%d：%s', ADMIN_HOST, ADMIN_PORT, error.message)
  })
  adminServer.listen(ADMIN_PORT, ADMIN_HOST, () => {
    ctx.logger.info('dsh-responses-api-injector：管理端点 http://%s:%d/__relay/config', ADMIN_HOST, ADMIN_PORT)
  })

  /** 让已绑定的监听器与配置保持一致。 */
  const reconcile = () => {
    const wanted = new Map()
    active.forEach((entry, index) => {
      try {
        const normalized = normalizeListener(entry, index)
        if (!normalized.enabled) return
        const key = `${normalized.host}:${normalized.port}`
        if (wanted.has(key)) {
          ctx.logger.error('dsh-responses-api-injector：端口 %s 被重复配置，保留第一个', key)
          return
        }
        wanted.set(key, normalized)
      } catch (error) {
        ctx.logger.error('dsh-responses-api-injector：%s', error.message)
      }
    })
    for (const [key, server] of listeners) {
      if (!wanted.has(key)) {
        server.close()
        listeners.delete(key)
        ctx.logger.info('dsh-responses-api-injector：已关闭 %s', key)
      }
    }
    for (const entry of wanted.values()) bind(entry)
  }

  // 配置文件优先。启动时先读出文件再绑定一次，避免"按初始值绑定→再拆掉重建"的
  // 两次端口抖动：代价是端口比纯同步路径晚一个 tick 就绪。
  void (async () => {
    const fromFile = await loadConfigFile()
    // 文件存在则以它为准；文件缺失（首次使用）时保留配置里给的初始值。
    if (fromFile.length > 0 || active.length === 0) {
      active = fromFile
      ctx.logger.info('dsh-responses-api-injector：已从 %s 载入 %d 个监听器', CONFIG_PATH, fromFile.length)
    }
    reconcile()
  })()

  ctx.effect(() => () => {
    close()
    adminServer.close()
  })
}