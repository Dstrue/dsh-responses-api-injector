/**
 * 「Responses API 请求注入」设置页（浏览器端）。
 *
 * 页面直接与 Host 插件的管理端点通信：GET 读取当前监听器，POST 保存。
 *
 * 保存由 Host 侧写入 dsh-responses-api-injector.json 并就地重建端口，
 * 不经过 DSH 的配置系统，因此不触发 HMR 事务或插件重载。
 *
 * 文案全部走 ctx.locale；该服务缺席时（例如更早的宿主版本）退回中文词典，
 * 页面照常可用——i18n 是可选的增强，不是运行前提。
 *
 * @module dsh-responses-api-injector/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-responses-api-injector',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 管理端点固定端口，与转发监听器无关。 */
    const ADMIN_PORT = 8786

    /** 词典命名空间。 */
    const NS = 'settings.responsesApiInject'

    /** 全部界面文案：中文与英文各一套，键必须对应。 */
    const DICT = {
      zh: {
        title: 'Responses API 请求注入',
        intro: '在本地回环端口接收 Responses API 请求，按上游域名改写请求体后转发到真实地址。'
          + '把某条路由的 baseURL 指向本机端口，就能在不改动 DSH 内部的前提下注入任意字段。',
        loading: '正在读取当前配置…',
        empty: '还没有监听器，点击下方按钮新建一个，然后点「保存」。',
        addListener: '＋ 新建监听器',
        save: '保存',
        saving: '保存中…',
        listener: '监听器',
        enabled: '启用',
        remove: '删除',
        port: '端口',
        bindHost: '绑定地址',
        baseUrlPrefix: '路由的 baseURL 填：',
        rulesTitle: '改写规则（按上游域名匹配）',
        rulesHint: 'match：上游域名。set：直接写进请求体的字段，写什么就注入什么；其中 tools 追加而非覆盖。',
        jsonInvalid: 'JSON 格式错误：{error}',
        readFailed: '读取配置失败。',
        unreachable: '无法连接管理端点 127.0.0.1:{port}：{error}。请确认插件已启用。',
        saveRejected: '保存被拒绝：{message}',
        saveFailed: '保存请求失败：{error}',
        savedTo: '已保存，共 {count} 个监听器，端口已生效。',
        footer: '保存会写入 {path}，端口按新配置就地重建，无需重启。',
        configPath: 'profile 目录下的 dsh-responses-api-injector.json',
      },
      en: {
        title: 'Responses API request injection',
        intro: 'Receives Responses API requests on a loopback port, rewrites the body per upstream host, '
          + 'and forwards them to the real endpoint. Point a route baseURL here to inject any field without patching DSH.',
        loading: 'Reading the current configuration…',
        empty: 'No listeners yet. Create one below, then press Save.',
        addListener: '+ New listener',
        save: 'Save',
        saving: 'Saving…',
        listener: 'Listener',
        enabled: 'Enabled',
        remove: 'Remove',
        port: 'Port',
        bindHost: 'Bind address',
        baseUrlPrefix: 'Set the route baseURL to:',
        rulesTitle: 'Rewrite rules (matched by upstream host)',
        rulesHint: 'match: the upstream host. set: fields written straight into the request body — tools is appended rather than replaced.',
        jsonInvalid: 'Invalid JSON: {error}',
        readFailed: 'Could not read the configuration.',
        unreachable: 'Cannot reach the admin endpoint at 127.0.0.1:{port}: {error}. Check that the plugin is enabled.',
        saveRejected: 'The save was rejected: {message}',
        saveFailed: 'Save request failed: {error}',
        savedTo: 'Saved. {count} listener(s); the ports are live.',
        footer: 'Saving writes {path}; the ports are rebuilt in place, no restart needed.',
        configPath: 'dsh-responses-api-injector.json in the profile directory',
      },
      ja: {
        title: 'Responses API リクエスト注入',
        intro: 'ローカルループバックポートで Responses API リクエストを受け取り、上流ホストごとに本文を書き換えて実際のエンドポイントへ転送します。'
          + 'ルートの baseURL をここに向ければ、DSH 内部に手を入れずに任意のフィールドを注入できます。',
        loading: '現在の設定を読み込んでいます…',
        empty: 'リスナーがまだありません。下のボタンで作成し、「保存」を押してください。',
        addListener: '＋ リスナーを追加',
        save: '保存',
        saving: '保存中…',
        listener: 'リスナー',
        enabled: '有効',
        remove: '削除',
        port: 'ポート',
        bindHost: 'バインドアドレス',
        baseUrlPrefix: 'ルートの baseURL に設定する値：',
        rulesTitle: '書き換えルール（上流ホストで照合）',
        rulesHint: 'match：上流ホスト。set：リクエスト本文にそのまま書き込むフィールド。tools は置き換えではなく追記されます。',
        jsonInvalid: 'JSON の形式が正しくありません：{error}',
        readFailed: '設定を読み込めませんでした。',
        unreachable: '管理エンドポイント 127.0.0.1:{port} に接続できません：{error}。プラグインが有効か確認してください。',
        saveRejected: '保存が拒否されました：{message}',
        saveFailed: '保存リクエストに失敗しました：{error}',
        savedTo: '保存しました。リスナー {count} 件、ポートは有効です。',
        footer: '保存すると {path} に書き込まれ、ポートは再起動なしでその場で再構築されます。',
        configPath: 'プロファイルディレクトリ内の dsh-responses-api-injector.json',
      },
      de: {
        title: 'Responses-API-Anfrageinjektion',
        intro: 'Nimmt Responses-API-Anfragen auf einem Loopback-Port entgegen, schreibt den Body je Upstream-Host um und leitet sie an den echten Endpunkt weiter. '
          + 'Richte die baseURL einer Route hierher, um beliebige Felder zu injizieren, ohne DSH zu patchen.',
        loading: 'Aktuelle Konfiguration wird gelesen…',
        empty: 'Noch keine Listener. Erstelle unten einen und drücke Speichern.',
        addListener: '+ Neuer Listener',
        save: 'Speichern',
        saving: 'Speichern…',
        listener: 'Listener',
        enabled: 'Aktiv',
        remove: 'Entfernen',
        port: 'Port',
        bindHost: 'Bind-Adresse',
        baseUrlPrefix: 'baseURL der Route hierauf setzen:',
        rulesTitle: 'Umschreibregeln (nach Upstream-Host)',
        rulesHint: 'match: der Upstream-Host. set: Felder, die direkt in den Request-Body geschrieben werden — tools wird angehängt, nicht ersetzt.',
        jsonInvalid: 'Ungültiges JSON: {error}',
        readFailed: 'Die Konfiguration konnte nicht gelesen werden.',
        unreachable: 'Der Admin-Endpunkt 127.0.0.1:{port} ist nicht erreichbar: {error}. Prüfe, ob das Plugin aktiv ist.',
        saveRejected: 'Das Speichern wurde abgelehnt: {message}',
        saveFailed: 'Speicheranfrage fehlgeschlagen: {error}',
        savedTo: 'Gespeichert. {count} Listener, die Ports sind aktiv.',
        footer: 'Speichern schreibt {path}; die Ports werden ohne Neustart neu aufgebaut.',
        configPath: 'dsh-responses-api-injector.json im Profilverzeichnis',
      },
      es: {
        title: 'Inyección en peticiones de la API Responses',
        intro: 'Recibe peticiones de la API Responses en un puerto local, reescribe el cuerpo según el host de destino y las reenvía al endpoint real. '
          + 'Apunta aquí la baseURL de una ruta para inyectar cualquier campo sin modificar DSH.',
        loading: 'Leyendo la configuración actual…',
        empty: 'Todavía no hay receptores. Crea uno abajo y pulsa Guardar.',
        addListener: '+ Nuevo receptor',
        save: 'Guardar',
        saving: 'Guardando…',
        listener: 'Receptor',
        enabled: 'Activo',
        remove: 'Eliminar',
        port: 'Puerto',
        bindHost: 'Dirección de escucha',
        baseUrlPrefix: 'Configura la baseURL de la ruta como:',
        rulesTitle: 'Reglas de reescritura (por host de destino)',
        rulesHint: 'match: el host de destino. set: campos que se escriben directamente en el cuerpo — tools se añade en lugar de reemplazarse.',
        jsonInvalid: 'JSON no válido: {error}',
        readFailed: 'No se pudo leer la configuración.',
        unreachable: 'No se puede conectar con el endpoint de administración 127.0.0.1:{port}: {error}. Comprueba que el plugin esté activo.',
        saveRejected: 'Se rechazó el guardado: {message}',
        saveFailed: 'Falló la petición de guardado: {error}',
        savedTo: 'Guardado. {count} receptor(es); los puertos están activos.',
        footer: 'Al guardar se escribe {path}; los puertos se reconstruyen sin reiniciar.',
        configPath: 'dsh-responses-api-injector.json en el directorio del perfil',
      },
      fr: {
        title: 'Injection des requêtes de l\'API Responses',
        intro: 'Reçoit les requêtes de l\'API Responses sur un port local, réécrit le corps selon l\'hôte de destination et les transmet au véritable point de terminaison. '
          + 'Faites pointer la baseURL d\'une route ici pour injecter n\'importe quel champ sans modifier DSH.',
        loading: 'Lecture de la configuration actuelle…',
        empty: 'Aucun écouteur pour l\'instant. Créez-en un ci-dessous, puis cliquez sur Enregistrer.',
        addListener: '+ Nouvel écouteur',
        save: 'Enregistrer',
        saving: 'Enregistrement…',
        listener: 'Écouteur',
        enabled: 'Activé',
        remove: 'Supprimer',
        port: 'Port',
        bindHost: 'Adresse d\'écoute',
        baseUrlPrefix: 'Réglez la baseURL de la route sur :',
        rulesTitle: 'Règles de réécriture (par hôte de destination)',
        rulesHint: 'match : l\'hôte de destination. set : champs écrits directement dans le corps — tools est ajouté et non remplacé.',
        jsonInvalid: 'JSON invalide : {error}',
        readFailed: 'Impossible de lire la configuration.',
        unreachable: 'Impossible de joindre le point de terminaison d\'administration 127.0.0.1:{port} : {error}. Vérifiez que le plugin est activé.',
        saveRejected: 'L\'enregistrement a été refusé : {message}',
        saveFailed: 'Échec de la requête d\'enregistrement : {error}',
        savedTo: 'Enregistré. {count} écouteur(s) ; les ports sont actifs.',
        footer: 'L\'enregistrement écrit {path} ; les ports sont reconstruits sans redémarrage.',
        configPath: 'dsh-responses-api-injector.json dans le répertoire du profil',
      },
      ru: {
        title: 'Инъекция в запросы Responses API',
        intro: 'Принимает запросы Responses API на локальном порту, переписывает тело по хосту назначения и передаёт их на реальный эндпоинт. '
          + 'Направьте сюда baseURL маршрута, чтобы внедрять любые поля без правок DSH.',
        loading: 'Чтение текущей конфигурации…',
        empty: 'Слушателей пока нет. Создайте его ниже и нажмите «Сохранить».',
        addListener: '+ Новый слушатель',
        save: 'Сохранить',
        saving: 'Сохранение…',
        listener: 'Слушатель',
        enabled: 'Включён',
        remove: 'Удалить',
        port: 'Порт',
        bindHost: 'Адрес привязки',
        baseUrlPrefix: 'Укажите baseURL маршрута:',
        rulesTitle: 'Правила перезаписи (по хосту назначения)',
        rulesHint: 'match: хост назначения. set: поля, записываемые прямо в тело запроса — tools добавляется, а не заменяется.',
        jsonInvalid: 'Некорректный JSON: {error}',
        readFailed: 'Не удалось прочитать конфигурацию.',
        unreachable: 'Не удаётся подключиться к административному эндпоинту 127.0.0.1:{port}: {error}. Проверьте, включён ли плагин.',
        saveRejected: 'Сохранение отклонено: {message}',
        saveFailed: 'Запрос на сохранение не удался: {error}',
        savedTo: 'Сохранено. Слушателей: {count}; порты активны.',
        footer: 'При сохранении записывается {path}; порты пересоздаются без перезапуска.',
        configPath: 'dsh-responses-api-injector.json в каталоге профиля',
      },
      pt: {
        title: 'Injeção em requisições da API Responses',
        intro: 'Recebe requisições da API Responses numa porta local, reescreve o corpo conforme o host de destino e as encaminha para o endpoint real. '
          + 'Aponte a baseURL de uma rota para cá para injetar qualquer campo sem alterar o DSH.',
        loading: 'Lendo a configuração atual…',
        empty: 'Ainda não há listeners. Crie um abaixo e clique em Salvar.',
        addListener: '+ Novo listener',
        save: 'Salvar',
        saving: 'Salvando…',
        listener: 'Listener',
        enabled: 'Ativo',
        remove: 'Remover',
        port: 'Porta',
        bindHost: 'Endereço de escuta',
        baseUrlPrefix: 'Defina a baseURL da rota como:',
        rulesTitle: 'Regras de reescrita (por host de destino)',
        rulesHint: 'match: o host de destino. set: campos gravados diretamente no corpo — tools é acrescentado, não substituído.',
        jsonInvalid: 'JSON inválido: {error}',
        readFailed: 'Não foi possível ler a configuração.',
        unreachable: 'Não é possível alcançar o endpoint de administração 127.0.0.1:{port}: {error}. Verifique se o plugin está ativo.',
        saveRejected: 'O salvamento foi recusado: {message}',
        saveFailed: 'Falha na requisição de salvamento: {error}',
        savedTo: 'Salvo. {count} listener(s); as portas estão ativas.',
        footer: 'Salvar grava {path}; as portas são recriadas sem reiniciar.',
        configPath: 'dsh-responses-api-injector.json no diretório do perfil',
      },
    }

    /**
     * 取一条文案的降级实现：直接用中文词典。
     *
     * locale 服务可用时会被替换成绑定后的 t()，因此界面在任何情况下都有字可显示。
     */
    let t = (key, params) => {
      const template = DICT.zh[key] ?? key
      if (!params) return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
    }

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
        return JSON.parse(text)
      } catch {
        return { ok: false, message: `HTTP ${response.status}: ${text.slice(0, 200)}` }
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
          setError(t('jsonInvalid', { error: e.message }))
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
          h('strong', { style: { fontSize: 14 } }, `${t('listener')} ${index + 1}`),
          h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, marginLeft: 'auto', cursor: 'pointer' } },
            h('input', {
              type: 'checkbox',
              checked: listener.enabled !== false,
              onChange: e => patch({ enabled: e.target.checked }),
            }),
            t('enabled'),
          ),
          h('button', {
            type: 'button',
            onClick: onRemove,
            style: { fontSize: 12, padding: '4px 12px', borderRadius: 6, cursor: 'pointer' },
          }, t('remove')),
        ),
        h('div', { style: { display: 'grid', gridTemplateColumns: '110px 150px', gap: 12 } },
          h('label', { style: { display: 'grid', gap: 5, fontSize: 12 } },
            h('span', { style: { opacity: 0.75 } }, t('port')),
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
            h('span', { style: { opacity: 0.75 } }, t('bindHost')),
            h('input', {
              value: host,
              onChange: e => patch({ host: e.target.value }),
              style: fieldStyle,
            }),
          ),
        ),
        h('div', { style: hintStyle },
          t('baseUrlPrefix'),
          h('code', { style: { wordBreak: 'break-all', fontSize: 11.5 } }, `http://${host}:${port}/<upstream-host>/<path>`),
        ),
        h(JsonField, {
          label: t('rulesTitle'),
          hint: t('rulesHint'),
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
            else setStatus({ ok: false, text: result.message ?? t('readFailed') })
          } catch (e) {
            if (!alive) return
            setStatus({ ok: false, text: t('unreachable', { port: ADMIN_PORT, error: e.message }) })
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
            setStatus({ ok: true, text: t('savedTo', { count: next.length }) })
          } else {
            setStatus({ ok: false, text: t('saveRejected', { message: result.message ?? '' }) })
          }
        } catch (e) {
          setStatus({ ok: false, text: t('saveFailed', { error: e.message }) })
        } finally {
          setBusy(false)
        }
      }, [])

      const draft = listeners ?? []

      return h('div', { style: { display: 'grid', gap: 16, padding: '4px 2px' } },
        h('div', { style: { display: 'grid', gap: 6 } },
          h('h2', { style: { margin: 0, fontSize: 18 } }, t('title')),
          h('div', { style: { ...hintStyle, fontSize: 12 } }, t('intro')),
          status
            ? h('div', { style: { fontSize: 12, color: status.ok ? '#2e7d32' : '#c94b4b', lineHeight: 1.6 } }, status.text)
            : null,
        ),
        listeners === null
          ? h('div', { style: hintStyle }, t('loading'))
          : null,
        listeners !== null && draft.length === 0
          ? h('div', { style: hintStyle }, t('empty'))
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
          }, t('addListener')),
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
          }, busy ? t('saving') : t('save')),
        ),
        h('div', { style: hintStyle }, t('footer', { path: t('configPath') })),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // locale 是可选的增强：服务出现后再注册词典并换成绑定后的 t()。
        // 服务缺席时页面对 t 的调用继续走中文词典，不会因为少一个服务而白屏。
        const attachLocale = child => {
          const locale = child.get('locale') ?? child.locale
          if (locale === undefined || typeof locale.register !== 'function') return
          child.effect(() => locale.register(NS, DICT))
          const bound = locale.bind(NS)
          t = (key, params) => {
            let value
            try {
              value = bound(key, params)
            } catch {
              value = undefined
            }
            if (typeof value !== 'string' || value.length === 0 || value === key) {
              const template = DICT.zh[key] ?? key
              if (!params) return template
              return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
            }
            return value
          }
        }
        // ctx.inject 在宿主较老时可能缺席：退回直接读取，拿不到就保持中文。
        if (typeof ctx.inject === 'function') ctx.inject(['locale'], attachLocale)
        else attachLocale(ctx)

        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-responses-api-injector',
          order: 60,
          label: () => t('title'),
          locale: NS,
        }, RelaySection)))
      },
    }
  },
})