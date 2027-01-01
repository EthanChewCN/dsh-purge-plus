    /* [dsh-purge-plus] 代理池：全局节点与 TCP 连通性管理。
       这里只管理节点和当前生效标记，不改系统代理、不起代理引擎；
       连接成功后的真实用法在消息里给出 --proxy 值。 */
    function ProxyPoolTab(props) {
      const emptyDraft = { id: '', name: '', protocol: 'socks5', host: '', port: '', username: '', secret: '', cipher: '', kind: 'direct', enabled: true, passwordSet: false, clearPassword: false }
      const [pool, setPool] = React.useState(null)
      const [draft, setDraft] = React.useState(emptyDraft)
      const [busy, setBusy] = React.useState(false)
      const [err, setErr] = React.useState('')
      const [msg, setMsg] = React.useState('')
      const [yaml, setYaml] = React.useState('')
      const [candidates, setCandidates] = React.useState([])
      const [warnings, setWarnings] = React.useState([])
      const [timeoutSec, setTimeoutSec] = React.useState('8')
      const load = () => {
        api({ op: 'proxyPoolGet' }).then((r) => {
          if (!r || r.ok === false) { setErr((r && r.error) || '代理池读取失败'); return }
          setErr('')
          setPool(r)
          if (!draft.id && r.active) setDraft({ ...emptyDraft, ...r.active, port: String(r.active.port || ''), secret: '' })
          if (r.timeoutMs) setTimeoutSec(String(Math.round(Number(r.timeoutMs) / 1000)))
        }, (e) => setErr(String((e && e.message) || e)))
      }
      React.useEffect(() => { load() }, [props.refreshKey])
      const call = (req, okText) => {
        setBusy(true); setErr(''); setMsg('')
        return api(req).then((r) => {
          setBusy(false)
          if (!r || r.ok === false) { setErr((r && (r.error || r.note)) || '操作失败'); if (r && r.profiles) setPool(r); return null }
          if (r.profiles) setPool(r)
          setMsg(okText || '完成')
          return r
        }, (e) => { setBusy(false); setErr(String((e && e.message) || e)); return null })
      }
      const pick = (p) => setDraft({ ...emptyDraft, ...p, port: String(p.port || ''), secret: '', passwordSet: !!p.passwordSet })
      const save = () => {
        const profile = { id: draft.id || undefined, name: draft.name, protocol: draft.protocol, host: String(draft.host || '').trim(), port: Number(draft.port), username: draft.username, cipher: draft.cipher, kind: draft.kind, enabled: draft.enabled !== false }
        if (draft.clearPassword) profile.secret = ''; else if (String(draft.secret || '') !== '') profile.secret = draft.secret
        call({ op: 'proxyProfileSave', profile }, draft.id ? '节点已更新' : '节点已保存').then((r) => { if (r && r.savedId) pick((r.profiles || []).find((p) => p.id === r.savedId) || {}) })
      }
      const remove = (p) => { if (!p || !window.confirm('删除节点「' + (p.name || p.id) + '」？')) return; call({ op: 'proxyProfileDelete', id: p.id }, '节点已删除').then((r) => { if (r && draft.id === p.id) setDraft(emptyDraft) }) }
      const testOne = (p) => call({ op: 'proxyProfileTest', id: p.id }, '检测完成').then((r) => { if (r && !r.ok) setErr(r.error || '节点不可达') })
      const connectOne = (p) => call({ op: 'proxyProfileConnect', id: p.id }, '已设为当前节点').then((r) => { if (r && r.warning) setMsg(r.warning); if (r && r.proxy_hint) setMsg((r.warning ? r.warning + '；' : '') + '--proxy ' + r.proxy_hint) })
      const preview = () => { setBusy(true); setErr(''); setMsg(''); setCandidates([]); setWarnings([]); api({ op: 'proxyConfigImport', yaml }).then((r) => { setBusy(false); setWarnings((r && r.warnings) || []); if (!r || r.ok === false) { setErr((r && r.error) || '解析失败'); return } setCandidates((r && r.candidates) || []); setMsg('解析到 ' + ((r && r.candidates) || []).length + ' 个节点') }, (e) => { setBusy(false); setErr(String((e && e.message) || e)) }) }
      const importNow = () => call({ op: 'proxyPoolImport', yaml }, '导入完成').then((r) => { if (r && r.warnings) setWarnings(r.warnings); if (r && r.ok) { setYaml(''); setCandidates([]) } })
      const savePolicy = () => call({ op: 'proxyPoolSave', settings: { timeoutMs: Math.max(500, Math.min(60000, Number(timeoutSec || 8) * 1000)) } }, '超时已保存')
      const profiles = (pool && pool.profiles) || []
      const log = (pool && (pool.log || pool.logs)) || []
      const statusText = (p) => p.status === 'ok' ? '检测通过' : p.status === 'failed' ? '检测失败' : '未检测'
      return h('div', null,
        h('div', { className: 'rt-toolbar' },
          h('strong', null, '代理池'),
          h('span', { className: 'rt-mono', style: { opacity: 0.65 } }, '全机共享 · 不改系统代理'),
          h('div', { className: 'rt-spacer' }),
          h('button', { className: 'rt-btn', disabled: busy, onClick: () => load() }, '刷新'),
          h('button', { className: 'rt-btn', disabled: busy, onClick: () => call({ op: 'proxyPoolConnect' }, '已选出最低延迟节点').then((r) => { if (r && r.error) setErr(r.error) }) }, '检测并选优'),
          h('button', { className: 'rt-btn', disabled: busy || !pool || !pool.activeId, onClick: () => call({ op: 'proxyPoolDisconnect' }, '已清除当前节点') }, '断开')
        ),
        (pool && pool.note) ? h('div', { className: 'rt-mono', style: { opacity: 0.75, marginBottom: 6 } }, pool.note) : null,
        err ? h('div', { className: 'rt-err', role: 'alert' }, err) : null,
        msg ? h('div', { className: 'rt-tag rt-ev-ok', style: { marginBottom: 6 } }, msg) : null,
        h('div', { className: 'rt-card' },
          h('div', { className: 'rt-toolbar' }, h('strong', null, '当前节点'), h('span', { className: 'rt-mono' }, pool && pool.activeId ? ((pool.active && pool.active.name) || pool.activeId) : '未选择')),
          h('div', { className: 'rt-toolbar' }, h('span', { className: 'rt-mono' }, '检测超时（秒）'), h('input', { className: 'rt-input', type: 'number', min: 1, max: 60, step: 1, value: timeoutSec, style: { width: 90 }, onChange: (e) => setTimeoutSec(e.target.value) }), h('button', { className: 'rt-btn', disabled: busy, onClick: savePolicy }, '保存'))
        ),
        h('div', { className: 'rt-card' },
          h('div', { className: 'rt-toolbar' }, h('strong', null, '节点（' + profiles.length + '）'), h('div', { className: 'rt-spacer' }), h('button', { className: 'rt-btn', disabled: busy, onClick: () => setDraft(emptyDraft) }, '新增')),
          profiles.length === 0 ? h('div', { className: 'rt-empty' }, '还没有节点。先在下面导入订阅或手工保存一条。') : null,
          profiles.map((p) => h('div', { key: p.id, className: 'rt-toolbar', style: { borderTop: '1px solid var(--dsw-alias-border-l1)', paddingTop: 6, marginTop: 6 } },
            h('span', { className: 'rt-tag ' + (p.id === (pool && pool.activeId) ? 'rt-ev-ok' : 'rt-ev-mute') }, p.name || p.id),
            h('span', { className: 'rt-mono' }, p.protocol + '://' + p.host + ':' + p.port),
            h('span', { className: 'rt-mono' }, statusText(p) + (p.latencyMs === null || p.latencyMs === undefined ? '' : ' · ' + p.latencyMs + 'ms')),
            h('div', { className: 'rt-spacer' }),
            h('button', { className: 'rt-btn', disabled: busy, onClick: () => pick(p) }, '编辑'),
            h('button', { className: 'rt-btn', disabled: busy, onClick: () => testOne(p) }, '检测'),
            h('button', { className: 'rt-btn', disabled: busy, onClick: () => connectOne(p) }, '设为当前'),
            h('button', { className: 'rt-btn', disabled: busy, onClick: () => remove(p) }, '删除'),
            p.lastError ? h('span', { className: 'rt-mono', style: { color: 'var(--dsw-alias-state-error-primary)', width: '100%' } }, p.lastError) : null
          ))
        ),
        h('div', { className: 'rt-card' },
          h('strong', null, draft.id ? '编辑节点' : '新增节点'),
          h('div', { className: 'rt-toolbar' },
            h('input', { className: 'rt-input', placeholder: '名称', value: draft.name, onChange: (e) => setDraft({ ...draft, name: e.target.value }) }),
            h('select', { className: 'rt-input', value: draft.protocol, onChange: (e) => setDraft({ ...draft, protocol: e.target.value }) }, ['socks5','socks5h','http','https','ss','trojan','vmess','vless','hysteria2','tuic'].map((x) => h('option', { key: x, value: x }, x))),
            h('input', { className: 'rt-input', placeholder: '主机', value: draft.host, onChange: (e) => setDraft({ ...draft, host: e.target.value }) }),
            h('input', { className: 'rt-input', placeholder: '端口', type: 'number', value: draft.port, onChange: (e) => setDraft({ ...draft, port: e.target.value }) })
          ),
          h('div', { className: 'rt-toolbar' },
            h('input', { className: 'rt-input', placeholder: '用户名（可选）', value: draft.username, onChange: (e) => setDraft({ ...draft, username: e.target.value }) }),
            h('input', { className: 'rt-input', placeholder: draft.passwordSet ? '留空保留口令' : '口令（可选）', type: 'password', value: draft.secret, onChange: (e) => setDraft({ ...draft, secret: e.target.value, clearPassword: false }) }),
            draft.passwordSet ? h('label', { className: 'rt-mono' }, h('input', { type: 'checkbox', checked: draft.clearPassword, onChange: (e) => setDraft({ ...draft, clearPassword: e.target.checked, secret: '' }) }), '清除口令') : null
          ),
          h('div', { className: 'rt-toolbar' },
            h('input', { className: 'rt-input', placeholder: '加密方式（ss 可选）', value: draft.cipher, onChange: (e) => setDraft({ ...draft, cipher: e.target.value }) }),
            h('label', { className: 'rt-mono' }, h('input', { type: 'checkbox', checked: draft.enabled !== false, onChange: (e) => setDraft({ ...draft, enabled: e.target.checked }) }), '启用'),
            h('button', { className: 'rt-btn rt-btn-primary', disabled: busy, onClick: save }, '保存节点'),
            draft.id ? h('button', { className: 'rt-btn', disabled: busy, onClick: () => setDraft(emptyDraft) }, '取消编辑') : null
          )
        ),
        h('div', { className: 'rt-card' },
          h('strong', null, '导入订阅'),
          h('div', { className: 'rt-mono', style: { opacity: 0.7, margin: '4px 0' } }, '支持 Clash proxies、URI 列表、base64 订阅；也支持 mixed-port 与单个 proxy。'),
          h('textarea', { className: 'rt-input', rows: 7, style: { width: '100%', fontFamily: 'monospace' }, value: yaml, onChange: (e) => setYaml(e.target.value) }),
          h('div', { className: 'rt-toolbar' }, h('button', { className: 'rt-btn', disabled: busy || !yaml.trim(), onClick: preview }, '解析预览'), h('button', { className: 'rt-btn rt-btn-primary', disabled: busy || !yaml.trim(), onClick: importNow }, '导入')),
          candidates.length > 0 ? h('div', { className: 'rt-mono' }, candidates.slice(0, 12).map((c) => (c.name || c.protocol + '://' + c.host + ':' + c.port)).join(' · ') + (candidates.length > 12 ? ' …' : '')) : null,
          warnings.length > 0 ? h('div', { className: 'rt-mono', style: { color: 'var(--dsw-alias-state-warning-primary)' } }, warnings.slice(0, 8).join('；')) : null
        ),
        h('div', { className: 'rt-card' },
          h('strong', null, '操作日志（最近 ' + log.length + ' 条）'),
          log.length === 0 ? h('div', { className: 'rt-empty' }, '暂无日志') : h('div', { className: 'rt-mono' }, log.slice().reverse().map((x) => (x.at || '') + ' · ' + (x.action || '') + (x.ok === false ? ' · 失败' : '') + (x.error ? ' · ' + x.error : '')).join('\n'))
        )
      )
    }
