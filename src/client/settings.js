/**
 * The settings page: every number this plugin uses, editable in one place.
 *
 * The page renders from the same schema the host parsed (see `src/host/config.js`)
 * and writes through the DSH settings form service, so a saved value lands in
 * the profile patch and the host comes back with it. Nothing here owns state:
 * the live snapshot comes from `configForms.get(entryId)`, and the form itself
 * serializes concurrent edits by revision.
 */

/** Field groups, in the order the page shows them. */
const GROUPS = [
  {
    title: '模型',
    hint: '留空就用 DSH 里当前配置的模型。',
    fields: [
      { key: 'model', label: '模型', kind: 'text', placeholder: '例如 opencode-go/glm-5.3-flash' },
      { key: 'temperature', label: '采样温度', kind: 'number', step: 0.1 },
    ],
  },
  {
    title: '长期记忆',
    hint: '从记忆插件落盘的文件或数据库里挑几行，送进提示词。',
    fields: [
      { key: 'memoryLimit', label: '条数上限', kind: 'number', suffix: '行' },
      { key: 'memoryLineChars', label: '单条长度', kind: 'number', suffix: '字' },
      { key: 'quota', label: '类型配额', kind: 'text', placeholder: 'persona1,episodic2,…' },
      { key: 'memoryCacheMs', label: '缓存时长', kind: 'number', suffix: 'ms' },
      { key: 'memoryDb', label: '记忆库路径', kind: 'text', placeholder: '留空读取默认位置' },
      { key: 'memoryPaths', label: '额外记忆路径', kind: 'list', placeholder: '一行一个文件或目录' },
    ],
  },
  {
    title: '本会话',
    hint: '读多少最近的对话，以及本页已经说完的句子。',
    fields: [
      { key: 'conversationMessages', label: '会话消息条数', kind: 'number', suffix: '条' },
      { key: 'conversationMessageChars', label: '单条会话长度', kind: 'number', suffix: '字' },
      { key: 'historyMessages', label: '本页句子条数', kind: 'number', suffix: '句' },
      { key: 'historyChars', label: '单句长度', kind: 'number', suffix: '字' },
    ],
  },
  {
    title: '行为',
    hint: '什么时候不猜、猜多长、等多久。',
    fields: [
      { key: 'minDraftChars', label: '最少字数', kind: 'number', suffix: '字' },
      { key: 'maxDraftChars', label: '草稿上限', kind: 'number', suffix: '字' },
      { key: 'maxPredictionChars', label: '续写上限', kind: 'number', suffix: '字' },
      { key: 'callTimeoutMs', label: '超时', kind: 'number', suffix: 'ms' },
      { key: 'debounceMs', label: '输入防抖', kind: 'number', suffix: 'ms（最低 1000）', min: 1000 },
    ],
  },
]

/** Every field key, in page order. */
const FIELD_KEYS = GROUPS.flatMap((group) => group.fields.map((field) => field.key))

/**
 * Which settings namespace belongs to this plugin. The entry id is the one the
 * loader registered, which is normally the bundle name; older hosts may prefix
 * it, so the served namespace list is the authority when it is available.
 */
function resolveEntryId(configForms) {
  try {
    const snapshot = configForms.describe().getSnapshot()
    const namespaces = snapshot?.view?.namespaces
    if (Array.isArray(namespaces)) {
      for (const entry of namespaces) {
        const id = String(entry?.namespace ?? entry?.id ?? entry?.name ?? '')
        if (/telepathy/i.test(id)) return id
      }
    }
  } catch {
    // Fall through to the conventional id.
  }
  return 'dsh-telepathy'
}

function toInputValue(field, value) {
  if (field.kind === 'list') return Array.isArray(value) ? value.join('\n') : ''
  return value === undefined || value === null ? '' : String(value)
}

function fromInputValue(field, text) {
  if (field.kind === 'list') {
    return String(text)
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
  }
  if (field.kind === 'number') {
    // An empty box means "not set", not zero: zero is a real value for
    // maxTokens and temperature.
    const trimmed = String(text).trim()
    if (trimmed === '') return undefined
    const number = Number(trimmed)
    return Number.isFinite(number) ? number : undefined
  }
  return String(text)
}

export function createSettingsPage(React, configForms) {
  const h = React.createElement
  const { useEffect, useMemo, useState } = React
  /** The service may not exist yet when the bundle registers; resolve lazily. */
  const serviceOf = () => (typeof configForms === 'function' ? configForms() : configForms)

  const textStyle = {
    width: '100%',
    boxSizing: 'border-box',
    padding: '5px 8px',
    borderRadius: 8,
    border: '1px solid var(--dsw-alias-border-l1)',
    background: 'var(--dsw-alias-bg-overlay)',
    color: 'var(--dsw-alias-label-primary)',
    font: 'inherit',
    fontSize: 13,
  }
  const labelStyle = { fontSize: 13, color: 'var(--dsw-alias-label-primary)' }
  const hintStyle = { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.5 }
  const rowStyle = {
    display: 'grid',
    gridTemplateColumns: '150px minmax(0, 1fr)',
    gap: 12,
    alignItems: 'center',
    padding: '8px 0',
    borderTop: '1px solid var(--dsw-alias-border-l2)',
  }

  function Field({ field, value, onChange }) {
    const input =
      field.kind === 'list'
        ? h('textarea', {
            'data-field': field.key,
            value: toInputValue(field, value),
            placeholder: field.placeholder,
            rows: 3,
            style: { ...textStyle, resize: 'vertical' },
            onChange: (event) => onChange(fromInputValue(field, event.target.value)),
          })
        : h('input', {
            'data-field': field.key,
            type: field.kind === 'number' ? 'number' : 'text',
            value: toInputValue(field, value),
            placeholder: field.placeholder,
            step: field.step,
            min: field.min,
            style: textStyle,
            onChange: (event) => onChange(fromInputValue(field, event.target.value)),
          })
    return h(
      'div',
      { style: rowStyle },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'baseline', gap: 6 } },
        h('span', { style: labelStyle }, field.label),
        field.suffix ? h('span', { style: hintStyle }, field.suffix) : null,
      ),
      input,
    )
  }

  return function TelepathySettingsPage(props) {
    const injected = typeof props?.injected === 'function' ? props.injected() : props
    const service = injected?.configForms ?? serviceOf()
    const entryId = useMemo(() => resolveEntryId(service), [service])

    const [snapshot, setSnapshot] = useState(() => {
      try {
        return service.get(entryId).getSnapshot()
      } catch {
        return { status: 'loading', value: undefined }
      }
    })
    const [edits, setEdits] = useState({})
    const [saving, setSaving] = useState(false)
    const [notice, setNotice] = useState(null)

    useEffect(() => {
      if (!service) return undefined
      let form
      try {
        form = service.get(entryId)
      } catch {
        // Same tolerance as the initial read: a host without this entry is a
        // status message, not a crashed settings page.
        return undefined
      }
      const sync = () => setSnapshot(form.getSnapshot())
      sync()
      return form.subscribe(sync)
    }, [service, entryId])

    const value = snapshot?.value && typeof snapshot.value === 'object' ? snapshot.value : {}
    const writable = snapshot?.writable !== false
    const dirty = Object.keys(edits).length > 0

    const save = async () => {
      if (!service || !dirty) return
      setSaving(true)
      setNotice(null)
      try {
        const form = service.get(entryId)
        const ops = Object.entries(edits)
          .filter(([, next]) => next !== undefined)
          .map(([key, next]) => {
            // The service clamps too, but keeping the floor here means the page
            // never shows a value it will not honour.
            const value = key === 'debounceMs' ? Math.max(1000, Math.trunc(Number(next) || 0)) : next
            return { op: 'set', path: [key], value }
          })
        const ok = ops.length === 0 ? true : await form.mutate(ops, snapshot?.revision)
        setNotice(
          ok
            ? { kind: 'ok', text: ops.length === 0 ? '没有可保存的改动。' : '已保存，马上生效，不用重启。' }
            : { kind: 'error', text: '保存被拒绝，请重试。' },
        )
        if (ok) setEdits({})
      } catch (error) {
        setNotice({ kind: 'error', text: String(error?.message ?? error) })
      } finally {
        setSaving(false)
      }
    }

    const header = h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: 12, padding: '4px 0 10px' } },
      h('div', { style: { flex: 1 } },
        h('div', { style: { fontSize: 15, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, '心有灵犀'),
        h('div', { style: hintStyle }, 'DSH 输入框里的续写预测：全部参数都在这里，改完保存即可。'),
      ),
      h('button', {
        type: 'button',
        onClick: save,
        disabled: saving || !dirty || !writable,
        style: {
          padding: '6px 14px',
          borderRadius: 8,
          border: '1px solid var(--dsw-alias-border-l1)',
          background: dirty ? 'var(--dsw-alias-bg-overlay)' : 'transparent',
          color: 'var(--dsw-alias-label-primary)',
          font: 'inherit',
          fontSize: 13,
          cursor: dirty && !saving ? 'pointer' : 'default',
          opacity: saving || !dirty ? 0.55 : 1,
        },
      }, saving ? '保存中…' : '保存'),
    )

    const status = (() => {
      if (!service) return '设置服务未就绪'
      if (snapshot?.status === 'loading') return '正在读取配置…'
      if (snapshot?.status === 'missing') return '这台 DSH 还没把灵犀注册成可配置项，先重启一次。'
      if (writable === false) return '当前配置只读。'
      return null
    })()

    return h(
      'div',
      { style: { display: 'flex', flexDirection: 'column', padding: '4px 2px 24px' } },
      header,
      status ? h('div', { style: hintStyle }, status) : null,
      notice
        ? h('div', { style: { ...hintStyle, color: notice.kind === 'ok' ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-state-error-primary)' } }, notice.text)
        : null,
      ...GROUPS.map((group) =>
        h(
          'section',
          { key: group.title, style: { marginTop: 14 } },
          h('div', { style: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } }, group.title),
          h('div', { style: { ...hintStyle, marginBottom: 2 } }, group.hint),
          ...group.fields.map((field) =>
            h(Field, {
              key: field.key,
              field,
              value: Object.prototype.hasOwnProperty.call(edits, field.key) ? edits[field.key] : value[field.key],
              onChange: (next) => setEdits((current) => ({ ...current, [field.key]: next })),
            }),
          ),
        ),
      ),
      h('div', { style: { ...hintStyle, marginTop: 16 } },
        '这些值写进 profile 的插件配置；保存后灵犀当场换用新值，不用重启。'),
    )
  }
}

/** Field keys, exported for the render test. */
export const SETTINGS_FIELDS = FIELD_KEYS
