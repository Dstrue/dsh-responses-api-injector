# responses-api-inject

[English](README.md) | **中文**

> 在不修改 DeepSeek Harness 一行源码的前提下，改写它发出去的 Responses API 请求报文。

## 它解决什么问题

很多厂商把 `web_search` 这类能力做成了**服务端工具**——只有当请求体里明确写了，服务器才会真的去联网：

```json
{
  "tools": [{ "type": "web_search" }]
}
```

问题在于：这个请求体是 DeepSeek Harness 自己拼的，而 DSH 没有提供任何“发送前改一下报文”的插件钩子。你能改请求头，能换模型，但改不了 body。

于是出现一个尴尬的局面：**模型支持联网，你也在为它付费，但用不上。**

## 它怎么做到

在本地开一个端口，夹在 DSH 和真正的服务器之间：

```
   DSH                本插件               真正的服务器
    │                   │                      │
    │  发请求 ────────► │                      │
    │                   │ 按你的规则改写 body  │
    │                   │ ────────────────────►│
    │                   │ ◄────────────────────│
    │ ◄──────────────── │   原样回传响应       │
```

你只需要把某条路由的 `baseURL` 从厂商地址换成这个本地地址：

```yaml
# 改成这样
baseURL: http://127.0.0.1:8787/token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1
```

之后 DSH 发出去的每个请求都会带上你配置的字段，而 DSH 自己完全无感。

**一个端口可以服务多个厂商**——路径的第一段就是上游域名，插件据此判断该转发给谁、该套用哪套规则。

## 你可以在设置里改什么

打开 **设置 → Responses API 请求注入**，新增一个监听器，然后写规则：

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

`set` 里**写什么就注入什么**——`tools` 只是普通的一个键，没有特殊的专用通道。想加 `metadata`、`user`、`safety_identifier`，还是任何厂商自定义的字段，写法都一样。

合并规则简单可预期：

| 你写的值 | 实际效果 |
|---|---|
| `tools` 数组 | **追加**在 DSH 原有工具之后，自动去重 |
| 对象 | 合并一层，所以 `reasoning: {effort}` 不会冲掉原来的 `summary` |
| 数组或标量 | 直接替换 |

点 **保存**，立即生效。不用重启，不用重载插件。

## 实测效果

以阿里云千问的 `web_search` 为例，注入后服务器真的联网了：

```
output types: reasoning | web_search_call | reasoning | message
  query: 昆明天气 今天 2026年11月22日 | sources: 16
  tool_usage: {"web_search":{"num_requests":1}}

回答：今日昆明多云，气温约12～20℃，西风3~4级，早晚偏凉，注意添衣。
```

## 安装

```bash
# 在插件目录执行
pnpm pack
# 然后在 DSH 里安装生成的 .tgz
```

或直接把仓库目录作为本地 bundle 安装。

## 需要你知道的限制

**只改写 `/responses` 路径。** 其他路径原样转发，插件不碰。

**只能绑回环地址。** 绑定 `0.0.0.0` 会被直接拒绝——中转能看到你的 `Authorization` 头，暴露到网络等于泄露密钥。

**响应内容原样透传。** `web_search_call` 这类服务端返回的条目会原样交给 DSH。如果 DSH 的模型适配器不认识某个条目类型，你可能会看到报错——插件不做过滤或改写。

**配置存在一个 JSON 文件里**，不是 DSH 的配置系统：

```
~/.dsh/profiles/desktop/responses-api-inject.json
```

原因写在 [README.zh.md](README.zh.md) 里：DSH 的配置写入路径要求 volatile 字段，而它的深比较校验会让每次保存都被拒绝。用独立文件反而更可靠。监听器清空时这个文件会被删掉。

**管理端点（8786）没有鉴权。** 设置页靠它读写配置，它只绑回环地址。如果你的机器上有不受信任的进程，请知悉这一点。

## 适合谁

- 想让任何一家厂商的**服务端工具**（联网搜索、代码解释器、网页抓取）真正跑起来的 DSH 用户
- 需要往报文里塞厂商专属参数，但不想 fork DSH 的人
- 想给多个 API 统一套一层改写规则，又不希望每次 DSH 升级都重新打补丁的人

## 不适合谁

- 只想换个模型或改个温度——DSH 自带的设置就够了
- 需要改写**响应**内容——这个插件只动请求
- 不接受在本机多开两个端口的场景

## 开发者

66 项自动化测试，覆盖报文改写、转发、管理端点和配置持久化：

```bash
node tests/relay.test.mjs
node tests/e2e.test.mjs
node tests/admin.test.mjs
node tests/file-persist.test.mjs
```

详细的技术说明见 [README.zh.md](README.zh.md)。

## 许可证

MIT © Dstrue

在 AI 辅助下开发（DeepSeek Harness agent）。