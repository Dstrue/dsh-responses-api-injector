/**
 * 「Responses API 请求注入」设置页（浏览器端）。
 *
 * 页面直接与 Host 插件的管理端点通信：GET 读取当前监听器，POST 保存。
 *
 * 保存由 Host 侧写入 responses-api-inject.json 并就地重建端口，
 * 不经过 DSH 的配置系统，因此不触发 HMR 事务或插件重载。
 *
 * @module responses-api-inject/client
 */

window.__ModuleLoader__.load({
  id: 'responses-api-inject',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 管理端点固定端口，与转发监听器无关。 */
    const ADMIN_PORT = 8786

    /** 配置文件位置提示；真实路径由 Host 在保存结果里返回。 */
    const CONFIG_PATH_HINT = 'profile 目录下的 responses-api-inject.json'

    /** 输入框通用样式。 */
    const fieldStyle = {
      padding: '6px 8px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border, rgba(128,128,128,.35))',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      width: '100%',
      boxSizing: 'border-box',
    }

    /** 次要说明文字样式。 */
    const hintStyle = { fontSize: 11, opacity: 0.6, lineHeight: 1.6 }

    /** 一个新建监听器的初始值。 */
    const blankListener = () => ({
      port: 8787,
      host: '127.0.0.1',
      enabled: true,
      rules: [],
    })

    /**
     * 调用管理端点。
     * @param options - 请求体；省略即 GET。
     * @returns 解析后的响应。
     */
    async function callAdmin(options) {
      const response = await fetch(`http://127.0.0.1:${ADMIN_PORT}/__relay/config`, {
        method: options?.body === undefined ? 'GET' : 'POST',
        headers: options?.body === undefined ? undefined : { 'content-type': 'application/json' },
        body: options?.body === undefined ? undefined : JSON.stringify(options.body),
      })
      const text = await response.text()
      try {
        return { ...JSON.parse(text), httpStatus: response.status }
      } catch {
        return { ok: false, message: `响应不是 JSON（HTTP ${response.status}）：${text.slice(0, 200)}` }
      }
    }

    /** 一个 JSON 文本框：输入时保留原文，提交时才解析。 */
    function JsonField({ label, hint, value, onCommit, placeholder }) {
      const [text, setText] = React.useState(() => JSON.stringify(value ?? [], null, 2))
      const [error, setError] = React.useState('')

      // 外部值变化时重新格式化显示（例如保存后从 Host 读回）。
      React.useEffect(() => {
        setText(JSON.stringify(value ?? [], null, 2))
      }, [value])

      const commit = () => {
        try {
          const parsed = JSON.parse(text.trim().length === 0 ? '[]' : text)
          setError('')
          onCommit(parsed)
        } catch (e) {
          setError(`JSON 格式错误：${e.message}`)
        }
      }

      return h('div', { style: { display: 'grid', gap: 6 } },
        h('div', { style: { fontSize: 12, fontWeight: 600 } }, label),
        hint ? h('div', { style: hintStyle }, hint) : null,
        h('textarea', {
          value: text,
          spellCheck: false,
          placeholder,
          onChange: e => setText(e.target.value),
          onBlur: commit,
          style: {
            ...fieldStyle,
            minHeight: 120,
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: 12,
            lineHeight: 1.55,
            padding: 10,
            resize: 'vertical',
            borderColor: error ? '#c94b4b' : 'var(--dsw-alias-border, rgba(128,128,128,.35))',
          },
        }),
        error ? h('div', { style: { fontSize: 11, color: '#c94b4b' } }, error) : null,
      )
    }

    /** 单个监听器卡片。 */
    function ListenerCard({ listener, index, onChange, onRemove }) {
      const patch = React.useCallback(next => onChange({ ...listener, ...next }), [listener, onChange])
      const rules = Array.isArray(listener.rules) ? listener.rules : []
      const host = listener.host ?? '127.0.0.1'
      const port = listener.port ?? 8787

      return h('section', {
        style: {
          border: '1px solid var(--dsw-alias-border, rgba(128,128,128,.35))',
          borderRadius: 10,
          padding: 16,
          display: 'grid',
          gap: 14,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12 } },
          h('strong', { style: { fontSize: 14 } }, `监听器 ${index + 1}`),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginLeft: 'auto', cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: listener.enabled !== false,
              onChange: e => patch({ enabled: e.target.checked }),
            }),
            '启用',
          ),
          h('button', {
            type: 'button',
            onClick: onRemove,
            style: { fontSize: 12, padding: '4px 12px', borderRadius: 6, cursor: 'pointer' },
          }, '删除'),
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: '110px 150px', gap: 12 } },
          h('label', { style: { display: 'grid', gap: 5, fontSize: 12 } },
            h('span', { style: { opacity: 0.75 } }, '端口'),
            h('input', {
              type: 'number',
              min: 1,
              max: 65535,
              value: port,
              onChange: e => patch({ port: Number(e.target.value) }),
              style: fieldStyle,
            }),
          ),
          h('label', { style: { display: 'grid', gap: 5, fontSize: 12 } },
            h('span', { style: { opacity: 0.75 } }, '绑定地址'),
            h('input', {
              value: host,
              onChange: e => patch({ host: e.target.value }),
              style: fieldStyle,
            }),
          ),
        ),
        h('div', { style: hintStyle },
          '路由的 baseURL 填：',
          h('code', { style: { wordBreak: 'break-all', fontSize: 11.5 } }, `http://${host}:${port}/<上游域名>/<路径>`),
        ),
        h(JsonField, {
          label: '改写规则（按上游域名匹配）',
          hint: 'match：上游域名。set：直接写进请求体的字段，写什么就注入什么；其中 tools 追加而非覆盖。',
          value: rules,
          placeholder: '[{"match":"token-plan.cn-beijing.maas.aliyuncs.com","set":{"tools":[{"type":"web_search"}],"enable_thinking":true}}]',
          onCommit: parsed => patch({ rules: Array.isArray(parsed) ? parsed : [] }),
        }),
      )
    }

    /** 设置页主体。 */
    function RelaySection() {
      const [listeners, setListeners] = React.useState(null)
      const [status, setStatus] = React.useState(null)
      const [busy, setBusy] = React.useState(false)

      // 首次打开时从管理端点读取当前配置。
      React.useEffect(() => {
        let alive = true
        void (async () => {
          try {
            const result = await callAdmin()
            if (!alive) return
            if (result.ok) setListeners(Array.isArray(result.listeners) ? result.listeners : [])
            else setStatus({ ok: false, text: result.message ?? '读取配置失败。' })
          } catch (e) {
            if (!alive) return
            setStatus({ ok: false, text: `无法连接管理端点 127.0.0.1:${ADMIN_PORT}：${e.message}。请确认插件已启用。` })
          }
        })()
        return () => { alive = false }
      }, [])

      const persist = React.useCallback(async next => {
        setBusy(true)
        try {
          const result = await callAdmin({ body: { listeners: next } })
          if (result.ok) {
            setListeners(next)
            setStatus({ ok: true, text: result.message ?? '已保存。' })
          } else {
            setStatus({ ok: false, text: result.message ?? '保存被拒绝。' })
          }
        } catch (e) {
          setStatus({ ok: false, text: `保存请求失败：${e.message}` })
        } finally {
          setBusy(false)
        }
      }, [])

      const draft = listeners ?? []

      return h('div', { style: { display: 'grid', gap: 16, padding: '4px 2px' } },
        h('div', { style: { display: 'grid', gap: 6 } },
          h('h2', { style: { margin: 0, fontSize: 18 } }, 'Responses API 请求注入'),
          h('div', { style: { ...hintStyle, fontSize: 12 } },
            '在本地回环端口接收 Responses API 请求，按上游域名改写请求体后转发到真实地址。'
            + '把某条路由的 baseURL 指向本机端口，就能在不改动 DSH 内部的前提下注入任意字段。',
          ),
          status
            ? h('div', { style: { fontSize: 12, color: status.ok ? '#2e7d32' : '#c94b4b', lineHeight: 1.6 } }, status.text)
            : null,
        ),
        listeners === null
          ? h('div', { style: hintStyle }, '正在读取当前配置…')
          : null,
        listeners !== null && draft.length === 0
          ? h('div', { style: hintStyle }, '还没有监听器，点击下方按钮新建一个，然后点「保存」。')
          : null,
        ...draft.map((listener, index) => h(ListenerCard, {
          key: `listener-${index}`,
          listener,
          index,
          onChange: next => {
            const copy = draft.slice()
            copy[index] = next
            setListeners(copy)
          },
          onRemove: () => setListeners(draft.filter((_, i) => i !== index)),
        })),
        h('div', { style: { display: 'flex', gap: 10, alignItems: 'center' } },
          h('button', {
            type: 'button',
            onClick: () => setListeners([...draft, blankListener()]),
            style: { padding: '8px 18px', borderRadius: 8, cursor: 'pointer', fontSize: 13 },
          }, '＋ 新建监听器'),
          h('button', {
            type: 'button',
            disabled: busy || listeners === null,
            onClick: () => void persist(draft),
            style: {
              padding: '8px 22px',
              borderRadius: 8,
              cursor: busy ? 'wait' : 'pointer',
              fontSize: 13,
              fontWeight: 600,
            },
          }, busy ? '保存中…' : '保存'),
        ),
        h('div', { style: hintStyle },
          `保存会写入 ${CONFIG_PATH_HINT}，端口按新配置就地重建，无需重启。`,
        ),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'responses-api-inject',
          order: 60,
          label: () => 'Responses API 请求注入',
        }, RelaySection)))
      },
    }
  },
})