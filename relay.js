/**
 * Transport-neutral relay core: path→upstream resolution, request rewriting, and
 * SSE passthrough.
 *
 * Kept free of Cordis types so it can be unit-tested directly. `index.js` owns
 * the HTTP servers, configuration, and lifecycle.
 *
 * Path convention (one listener can serve many upstreams):
 *
 *   http://127.0.0.1:8787/{upstreamHost}/{originalPath...}
 *      → https://{upstreamHost}/{originalPath...}
 *
 * The first path segment is the upstream host, which is why DSH's route
 * `baseURL` reads `http://127.0.0.1:8787/token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`.
 *
 * @module @local/responses-api-inject/relay
 */

/** Hop-by-hop headers that must not be forwarded (RFC 7230 §6.1). */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
])

/**
 * Split an inbound path into its upstream host and the path to request.
 *
 * The segment may carry an explicit port (`127.0.0.1:8080`) so a caller can
 * point at a local upstream during testing; production use names a plain host
 * and the relay connects over HTTPS on 443.
 *
 * @param rawPath - the request path, query excluded.
 * @returns the host (with port when given) and remaining path, or undefined when no host segment exists.
 */
export function resolveUpstream(rawPath) {
  const trimmed = rawPath.replace(/^\/+/, '')
  if (trimmed.length === 0) return undefined
  const slash = trimmed.indexOf('/')
  const host = slash === -1 ? trimmed : trimmed.slice(0, slash)
  const rest = slash === -1 ? '' : trimmed.slice(slash)
  // A host segment must look like a DNS name, or an IPv4 literal with an
  // optional port. This rejects stray paths such as `/health` instead of
  // forwarding them to `https://health`.
  const hostname = /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$|^(\d{1,3})(\.\d{1,3}){3}$/i
  const withPort = /^(.+):(\d{1,5})$/.exec(host)
  const bare = withPort === null ? host : withPort[1]
  const port = withPort === null ? undefined : Number(withPort[2])
  if (!hostname.test(bare)) return undefined
  if (withPort !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) return undefined
  return { host, path: rest === '' ? '/' : rest }
}

/**
 * Build the absolute upstream URL for one inbound request.
 * A host carrying an explicit port is reached over HTTP, which is what a local
 * stand-in upstream needs; a plain host is reached over HTTPS on 443.
 * @param host - upstream host from {@link resolveUpstream}.
 * @param path - remaining path, beginning with `/`.
 * @param search - the inbound query string, including `?` when present.
 * @returns the upstream URL.
 */
export function upstreamUrl(host, path, search) {
  const scheme = host.includes(':') ? 'http' : 'https'
  return `${scheme}://${host}${path}${search ?? ''}`
}

/**
 * Find the rule that governs one upstream host.
 * @param rules - configured rules, matched by exact host (case-insensitive).
 * @param host - the upstream host.
 * @returns the matching rule, or undefined when the host passes through untouched.
 */
export function ruleFor(rules, host) {
  const wanted = host.toLowerCase()
  return rules.find(rule => String(rule.match ?? '').toLowerCase() === wanted)
}

/**
 * Whether a request body looks like a JSON object we may rewrite.
 * Only JSON bodies are touched; anything else is forwarded byte-for-byte.
 * @param contentType - the inbound Content-Type header.
 * @returns whether the body should be parsed and rewritten.
 */
export function shouldRewriteBody(contentType) {
  if (typeof contentType !== 'string') return false
  return /^application\/json\b/i.test(contentType.trim())
}

/**
 * Whether an upstream URL ends at the Responses endpoint, whose payload carries
 * the `tools` array this plugin injects into.
 * @param path - the upstream request path.
 * @returns whether this is a Responses-API request.
 */
export function isResponsesRequest(path) {
  return /\/responses\/?$/.test(path)
}

/**
 * Merge one rule's `set` map into a parsed request body.
 *
 * `set` is a plain overlay of the request body: every key becomes a top-level
 * field, and `tools` is an ordinary key rather than a special channel. An
 * object value merges one level deep so a rule can extend `reasoning` without
 * discarding what the harness sent; every other value replaces whatever was
 * there.
 *
 * `tools` additionally appends instead of replacing, because the harness sends
 * its own function tools and a rule that named one server tool must not delete
 * them. Entries already present are not duplicated.
 *
 * @param body - the parsed request body.
 * @param rule - the matched rule.
 * @returns a new body; the input is not mutated.
 */
export function applyRule(body, rule) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return body
  const overlay = rule?.set
  if (overlay === null || typeof overlay !== 'object' || Array.isArray(overlay)) return body
  const next = { ...body }

  for (const [key, value] of Object.entries(overlay)) {
    const existing = next[key]

    if (key === 'tools' && Array.isArray(value)) {
      const merged = Array.isArray(existing) ? [...existing] : []
      for (const candidate of value) {
        if (candidate === null || typeof candidate !== 'object') continue
        const already = merged.some(entry => (candidate.type === undefined
          ? entry?.name !== undefined && entry.name === candidate.name
          : entry?.type === candidate.type && (candidate.name === undefined || entry?.name === candidate.name)))
        if (!already) merged.push(candidate)
      }
      next.tools = merged
      continue
    }

    if (value !== null && typeof value === 'object' && !Array.isArray(value)
      && existing !== null && typeof existing === 'object' && !Array.isArray(existing)) {
      next[key] = { ...existing, ...value }
    } else {
      next[key] = value
    }
  }
  return next
}

/**
 * Read a whole request body.
 * @param stream - the inbound request stream.
 * @param limitBytes - maximum accepted size.
 * @returns the body bytes.
 * @throws when the body exceeds `limitBytes`.
 */
export async function readBody(stream, limitBytes) {
  const chunks = []
  let total = 0
  for await (const chunk of stream) {
    total += chunk.length
    if (total > limitBytes) throw new Error(`request body exceeded ${limitBytes} bytes`)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/**
 * Copy inbound headers for the upstream request, dropping hop-by-hop fields.
 * @param headers - node's inbound headers object.
 * @returns a fresh headers object safe to send upstream.
 */
export function forwardHeaders(headers) {
  const out = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    if (HOP_BY_HOP.has(name.toLowerCase())) continue
    out[name] = value
  }
  return out
}
