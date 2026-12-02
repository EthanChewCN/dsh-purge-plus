  ctx.tools.register(withStructuredErrors(defineTool({
    name: 'redteam_plan',
    description: '【作战计划与攻击假设】campaign-planning 的落库形态：op=get 读计划与假设；op=set 写目标/范围/时间盒/噪声预算/停止条件；op=hypothesis 加一条假设；op=hypothesis_update 把假设置为 confirmed/refuted/abandoned。'
      + '计划落库后，上下文压缩或换会话都不会丢，交付前也能核对哪条假设没收口。',
    parameters: {
      engagement: { type: 'string' },
      agent: AGENT_PARAM,
      op: { type: 'string', enum: ['get', 'set', 'hypothesis', 'hypothesis_update'], required: true },
      goal: { type: 'string', description: 'op=set：本次演练一句话目标' },
      scope_notes: { type: 'string', description: 'op=set：范围白名单补充（T0/T1/T2 取舍）' },
      timebox: { type: 'string', description: 'op=set：时间盒，例如 48h / 分轮次' },
      deadline: { type: 'string', description: 'op=set：结构化截止时间（ISO，例如 2026-11-27T18:00:00Z）' },
      noise_budget: { type: 'string', description: 'op=set：噪声预算（禁爆破段、限速、时间窗）' },
      stop_conditions: { type: 'string', description: 'op=set：停止条件（封禁/锁定/告警即停）' },
      note: { type: 'string' },
      title: { type: 'string', description: 'op=hypothesis：一句话说清「打哪条路」' },
      entry: { type: 'string', description: '入口：域名/端口/接口/账号面' },
      precondition: { type: 'string', description: '前置条件' },
      expected_evidence: { type: 'string', description: '预期证据（拿到什么算证实）' },
      failure_signal: { type: 'string', description: '失败信号（什么现象说明证伪）' },
      alternative: { type: 'string', description: '替代路径（这条失败后打哪）' },
      hypothesis_id: { type: 'number', description: 'op=hypothesis_update：假设 id' },
      status: { type: 'string', enum: ['open', 'confirmed', 'refuted', 'abandoned'], description: 'op=hypothesis_update' },
      asset_id: { type: 'number', description: 'op=hypothesis：关联资产（可选）' },
    },
    output: { schema: { type: 'string' }, render: (_args, value) => text(value) },
    async execute(args, exec) {
      let id = ''
      try {
        id = resolveEngagement(store, exec, args && args.engagement)
      } catch (e) {
        return JSON.stringify({
          ok: false,
          reason: 'engagement_ambiguous',
          error: String((e && e.message) || e),
          note: '传 engagement 参数指定靶标，或先 redteam_session_bind 绑定本会话。',
        }, null, 2)
      }
      if (!id) return noTarget({ plan: null, hypotheses: [], counts: { total: 0, open: 0, confirmed: 0, refuted: 0, abandoned: 0 } })
      try {
        if (args.op === 'set') {
          return JSON.stringify(Object.assign({ ok: true, engagement: id }, store.savePlan(id, {
            goal: args.goal, scope_notes: args.scope_notes, timebox: args.timebox, deadline: args.deadline,
            noise_budget: args.noise_budget, stop_conditions: args.stop_conditions, note: args.note,
          }, agentOf(args))), null, 2)
        }
        if (args.op === 'hypothesis') {
          const out = store.addHypothesis(id, Object.assign({}, args, { created_by: agentOf(args) }))
          return JSON.stringify({ ok: true, engagement: id, hypothesis: out, counts: store.getPlan(id).counts }, null, 2)
        }
        if (args.op === 'hypothesis_update') {
          const row = store.updateHypothesis(id, args.hypothesis_id, {
            status: args.status, note: args.note, title: args.title,
            entry: args.entry, precondition: args.precondition,
            expected_evidence: args.expected_evidence, failure_signal: args.failure_signal,
            alternative: args.alternative,
          })
          return JSON.stringify({ ok: true, engagement: id, hypothesis: row, counts: store.getPlan(id).counts }, null, 2)
        }
        return JSON.stringify(Object.assign({ ok: true, engagement: id }, store.getPlan(id)), null, 2)
      } catch (e) {
        return JSON.stringify({ ok: false, engagement: id, error: String((e && e.message) || e) }, null, 2)
      }
    },
  })))

