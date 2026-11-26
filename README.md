# dsh-responses-api-injector

Inject arbitrary fields into Responses API request bodies — including provider-side tools such as `web_search` — through a loopback relay you configure in Settings.

**English** | [中文介绍](INTRO.zh.md) | [中文技术文档](README.zh.md)

<sub>Developed with AI assistance (DeepSeek Harness agent).</sub>

## Why

Some providers expose server-side tools that only activate when the request body names them:

```json
{ "tools": [{ "type": "web_search" }] }
```

DeepSeek Harness builds that body itself, and it has no hook for adding fields. Rather than patching DSH internals, this plugin listens on a local port, rewrites the body on its way through, and forwards it to the real endpoint.

## How it works

```
DSH (route baseURL) → 127.0.0.1:8787 → your rule is applied → https://upstream-host/path
```

One listener can serve many upstreams. The first path segment names the upstream host:

```
http://127.0.0.1:8787/token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1
                    └────────── this segment selects the upstream ──────────┘
```

Point one route's `baseURL` at that address and the request is forwarded to
`https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`.

## Configure

Open **Settings → Responses API 请求注入**, click **＋ 新建监听器**, set the port, then write rules:

```json
[
  {
    "match": "token-plan.cn-beijing.maas.aliyuncs.com",
    "set": {
      "tools": [{ "type": "web_search" }],
      "enable_thinking": true,
      "search_options": { "search_strategy": "max" }
    }
  }
]
```

`match` is the upstream host. `set` is a plain overlay of the request body: every key becomes a top-level field, so `tools` is an ordinary key rather than a special channel.

Merge behaviour:

| Value | Effect |
|---|---|
| `tools` array | **Appended** to the tools the harness sent, without duplicates |
| object | Merged one level deep, so `reasoning: {effort}` keeps `summary` |
| array or scalar | Replaces the existing value |

Click **保存**. Changes take effect immediately — no restart, no plugin reload.

## Where configuration lives

```
~/.dsh/profiles/<profile>/dsh-responses-api-injector.json
```

Resolution order: `RESPONSES_API_INJECT_CONFIG_PATH` → the active profile directory → `DSH_HOME` or `~/.dsh`.

A plain JSON file the plugin reads and writes directly. It is deleted when you save an empty listener list, so nothing is left behind when the plugin is unused.

This deliberately bypasses DSH's configuration system: writing through that system requires a volatile schema field, and its write path compares the composed value against plain JSON, which never matches — every save is rejected. A file keeps the plugin independent of that machinery.

## Admin endpoint

The plugin always listens on `127.0.0.1:8786` for the Settings page to read and write its configuration (`GET`/`POST` `/__relay/config`). It is independent of the forwarding ports, so the first listener can be saved before any of them exist.

**That endpoint has no authentication.** It binds loopback only; keep it to a machine whose local processes you trust.

The port can be overridden with `RESPONSES_API_INJECT_ADMIN_PORT`, but the Settings page is built against 8786 — change one and the page stops finding the plugin.

## Limitations

- **Only `/responses` paths are rewritten.** Anything else forwards untouched.
- **Loopback only.** Binding to a non-loopback address is refused outright, because the relay sees your `Authorization` header on every request.
- **Response items are passed through unchanged.** Provider-emitted items such as `web_search_call` reach the harness as-is; a provider that emits item types the model adapter does not know may surface a parse error. This plugin does not synthesize or filter them.
- **JSON bodies only.** A body that fails to parse is forwarded unchanged rather than rejected.

## Requirements

- DSH NEXT with the `desktop` (or another) profile
- `@deepseek-ai/schemastery` — resolved from the host at runtime and declared as an optional peer dependency (`^3.19.0`)

## Licence

MIT