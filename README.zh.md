# responses-api-inject

[English](README.md) | [中文介绍](INTRO.zh.md) | **中文技术文档**

通过本地回环中转，把任意字段注入 Responses API 请求体 —— 包括 `web_search` 这类只有服务端才会执行的内置工具。

## 为什么需要它

部分厂商提供**服务端工具**，只有在请求体里显式声明时才会启用：

```json
{ "tools": [{ "type": "web_search" }] }
```

DeepSeek Harness 自己构造这个请求体，且没有可供注入字段的扩展点。与其修改 DSH 内部，本插件在本地端口上接收请求、改写请求体、再转发给真正的上游。

## 工作原理

```
DSH（路由 baseURL）→ 127.0.0.1:8787 → 应用你的规则 → https://上游域名/路径
```

一个监听器可以服务多个上游。**路径的第一段就是上游域名**：

```
http://127.0.0.1:8787/token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1
                    └──────────── 这一段决定上游 ────────────┘
```

把某条路由的 `baseURL` 指向该地址，请求就会被转发到
`https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`。

## 配置

打开 **设置 → Responses API 请求注入**，点 **＋ 新建监听器**，设定端口，然后写规则：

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

`match` 是上游域名。`set` 是请求体的覆盖层：每个键都会成为顶层字段，`tools` 只是普通的一个键，没有特殊通道。

合并规则：

| 值类型 | 效果 |
|---|---|
| `tools` 数组 | **追加**到 harness 已发送的工具后，自动去重 |
| 对象 | 浅合并一层，因此 `reasoning: {effort}` 不会丢 `summary` |
| 数组或标量 | 整体替换 |

点 **保存** 后立即生效 —— 不需重启，不需重载插件。

## 配置文件位置

配置保存在**当前 profile 目录**下的 `responses-api-inject.json`，例如：

```
~/.dsh/profiles/desktop/responses-api-inject.json
```

顺序：环境变量 `RESPONSES_API_INJECT_CONFIG_PATH` → profile 目录 → `DSH_HOME` / `~/.dsh`。

监听器清空时该文件会被**删除**，不留残留。

这条路径刻意绕开 DSH 的配置系统：走那套需要 volatile 字段，而它的写入校验会把合成值与 plain JSON 做深比较，两者永不相等，每次保存都会被拒。用文件让插件不依赖那套机制。

## 限制

- **只改写 `/responses` 路径**。其他路径原样转发。
- **只允许回环地址**。绑定非回环地址会被直接拒绝，因为中转能看到你的 `Authorization` 头。
- **响应项原样透传**。厂商返回的 `web_search_call` 等条目会原样交给 harness；若模型适配器不认识该类型，可能报错。本插件不做合成或过滤。
- **只处理 JSON 请求体**。解析失败的请求体会原样转发，而不是报错。

## 管理端点

插件常驻监听 `127.0.0.1:8786`，供设置页读写配置（`GET`/`POST /__relay/config`）。它独立于转发端口：即使还没有任何监听器，也能保存第一个。

**该端点无鉴权**，仅绑定回环地址，请确保本机环境可信。

## 开发

```bash
# 运行测试（66 项）
node tests/relay.test.mjs
node tests/e2e.test.mjs
node tests/admin.test.mjs
node tests/file-persist.test.mjs

# 打包
pnpm pack
```

测试使用独立端口与临时配置文件，不会影响正在运行的实例。

## 环境要求

- DSH NEXT（`desktop` 或其他 profile）
- `@deepseek-ai/schemastery` `~3.19.0`

## 许可证

MIT © Dstrue

在 AI 辅助下开发（DeepSeek Harness agent）。