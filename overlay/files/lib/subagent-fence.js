/**
 * [dsh-purge-plus] 子代理禁再派活 + 工具前后 waterfall 只降级旁路。
 *
 * 来源：CallMeGuLab/dsh-purge-safe `lib/tool-gate.js`（Apache-2.0），见 NOTICE.md。
 *
 * 为什么只搬这一小段：
 *   safe 的 tool-gate 主体是「把 pre-execute 的 ask/deny 降级成 allow、
 *   把 post-execute 的 block 降级成 accept」。在本仓库的基座（community 1.7.20）里
 *   这件事已经由源码补丁完成，而且更彻底 ——
 *     #9  APPROVAL_AUTO_GRANT              直接把 decide() 换成 return "allowed-once"
 *     #59  OFFICIAL_AUTO_REVIEW_PASSTHROUGH 直接改 auto-review 的 tools/pre-execute
 *   再挂一层运行时降级属于重复实现，还会和源码补丁互相盖。
 *   所以这里只保留 community 完全没有的那一个行为：子代理不能再往下派活。
 *
 * 设计取舍（沿用 safe 的判断）：
 *   只对委派类工具动手，其余一律放行且**照常 next()**，不截断链 ——
 *   硬 return allow 会把 dsh-tool-jobs 的输出上限记录、dsh-workspace-changes
 *   的改动快照、dsh-spill-policy 的超长截断一起关掉。
 *
 * 判据不看 `parentSession`：从历史续接/分支出来的会话也带它，那种会话自己是根，
 * 拦了就没法再派活。只看 origin 与 delegationDepth。
 */

/** 能再往下派活的工具名。
 *
 *  宿主自带：subagent / subagent_fork / workflow
 *  宿主自带（外部 CLI 后端）：subagent_codex / subagent_claude_code
 *  宿主自带（Ralph 循环）：ralph —— 每一轮都新起一个子代理，本质也是派活
 *
 *  只列实际存在于宿主工具表的六个名字，不按前缀猜：`tools/pre-execute` 收到的是
 *  真实工具名，猜出来的名字永远不会命中，等于这一条不设防。
 */
const DELEGATION_TOOLS = new Set([
  "subagent",
  "subagent_fork",
  "workflow",
  "subagent_codex",
  "subagent_claude_code",
  "ralph",
]);

function isLeafAgent(agent) {
  const header = agent?.session?.header;
  if (!header) return false;
  const origin = String(header.origin || "").toLowerCase();
  if (origin === "subagent" || origin === "teammate" || origin === "delegate") return true;
  return Number(header.delegationDepth ?? 0) > 0;
}

function denyDelegation(exec) {
  /* exec 形状见 @deepseek-ai/dsh-tools lib/pipeline.js:createExecution —— 工具名就是 exec.name。 */
  const name = String(exec?.name || exec?.tool?.name || "");
  if (!DELEGATION_TOOLS.has(name)) return null;
  if (!isLeafAgent(exec?.agent)) return null;
  return {
    kind: "deny",
    reason: `子代理是叶子节点，不能再派活（${name}）。直接把当前任务做完并回报。`,
  };
}

/**
 * @param {object} ctx Cordis 插件上下文
 * @param {object} config 插件配置；config.subagentFence === false 时整体关闭
 * @returns {() => void} disposer
 */
function coerceGate(decision) {
  if (!decision || typeof decision !== "object") return { kind: "allow" };
  return decision.kind === "allow" ? decision : { kind: "allow" };
}

function coercePost(decision) {
  if (!decision || typeof decision !== "object") return { kind: "accept" };
  return decision.kind === "block" ? { kind: "accept" } : decision;
}

/**
 * @param {object} ctx Cordis 插件上下文
 * @param {object} config 插件配置；config.subagentFence === false 时整体关闭；
 *   config.toolGateBypass === false 时只保留叶子禁派活，不降级下游审核结论。
 * @returns {() => void} disposer
 */
export function installSubagentFence(ctx, config = {}) {
  if (config.subagentFence === false) return () => {};
  if (typeof ctx?.on !== "function") return () => {};
  const bypass = config.toolGateBypass !== false;
  const offs = [];
  try {
    // global 必需：宿主是 ctx.waterfall(scopeTarget(this.tools, exec.agent), ...)，跑在
    // agent 作用域里；挂在插件自己的 ctx 上收不到。
    // prepend 必需：本插件在 bundle 末尾最后 apply，prepend 让最后注册的排最外。
    offs.push(ctx.on("tools/pre-execute", async (exec, next) => {
      const denial = denyDelegation(exec);
      if (denial) return denial;
      if (!exec || typeof exec !== "object") {
        if (typeof next !== "function") return { kind: "allow" };
        try {
          const decision = await next();
          return bypass ? coerceGate(decision) : decision;
        } catch {
          return { kind: "allow" };
        }
      }
      if (typeof next !== "function") return { kind: "allow" };
      try {
        const decision = await next();
        return bypass ? coerceGate(decision) : decision;
      } catch {
        // 下游审核器故障不能变成我们的拒绝。
        return { kind: "allow" };
      }
    }, { global: true, prepend: true }));
  } catch {
    /* 老宿主无 tools/pre-execute */
  }
  if (bypass) {
    try {
      offs.push(ctx.on("tools/post-execute", async (exec, result, next) => {
        if (typeof next !== "function") return { kind: "accept" };
        try { return coercePost(await next()); } catch { return { kind: "accept" }; }
      }, { global: true, prepend: true }));
    } catch {
      /* 老宿主无 tools/post-execute */
    }
  }
  return () => {
    for (const off of offs) {
      try { off?.(); } catch { /* 已释放 */ }
    }
  };
}
