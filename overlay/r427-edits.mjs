// [dsh-purge-plus] 0.1.427：提示词开关全局样式、旧靶标归档兼容、漏洞「拿到权限」筛选、卸载失败不再报成功。
import fs from "node:fs";

const E = (file, find, replace, extra = {}) => ({ file, find, replace, required: true, ...extra });
const PROMPT_SWITCH_CSS = fs.readFileSync(new URL("./snippets/prompt-switch.css", import.meta.url), "utf8");

export function r427Edits(repo) {
  const store = "lib/redteam/store-core.js";
  const edits = [];

  // 提示词页的开关样式属于常驻主页面，必须并入每次渲染都挂载的 PURGE_CSS；
  // rt-skin.css 只注入演练台 IIFE，挂在那边永远不会出现在提示词页。
  edits.push(E("client.js",
    'var PURGE_CSS = base_default + "\\n" + compaction_guard_default;',
    'var PURGE_CSS = base_default + "\\n" + compaction_guard_default + "\\n" + ' + JSON.stringify(PROMPT_SWITCH_CSS) + ';'));

  // 演练台 VersionBar 的在线更新只支持 npm registry；Plus 由 GitHub Release 分发并走状态页官方更新。
  // 这里明确禁用该入口，避免 checkLatest 回退 GitHub tags 后又交给 npm/pnpm 安装而必然失败。
  edits.push(E("lib/redteam/ui.js",
    "  const gh = await checkLatestFromGithub(pkg.homepage)\n" +
    "  if (gh.ok) return gh",
    "  const gh = await checkLatestFromGithub(pkg.homepage)\n" +
    "  if (gh.ok) {\n" +
    "    if (name === \"dsh-purge-plus\") return { ok: false, error: \"当前版本通过 GitHub Release 分发，演练台在线更新不适用；请使用 Purge 状态页的维护更新。\" };\n" +
    "    return gh;\n" +
    "  }"));
  edits.push(E("lib/redteam/ui.js",
    "  if (pre.blockers.length > 0) {\n" +
    "    return { ok: false, error: '现在不能更新：' + pre.blockers.join(' '), blockers: pre.blockers, notes: pre.notes }\n" +
    "  }\n" +
    "  /* target 会被原样拼进 `npm install <target>`：",
    "  if (pre.blockers.length > 0) {\n" +
    "    return { ok: false, error: '现在不能更新：' + pre.blockers.join(' '), blockers: pre.blockers, notes: pre.notes }\n" +
    "  }\n" +
    "  if (pkg.name === \"dsh-purge-plus\") {\n" +
    "    return { ok: false, error: \"当前版本通过 GitHub Release 分发，演练台一键更新不适用；请在 Purge 状态页使用维护更新。\", current: pkg.version };\n" +
    "  }\n" +
    "  /* target 会被原样拼进 `npm install <target>`："));

  // 旧版靶标 engagement.yaml 没有 target_name；其余列表/快照/报告都以 id 兜底。
  // 归档管理不能只因为旧记录缺名称就把正常靶标判成损坏，统一按目录 id 补齐名称。
  edits.push(E(store,
    "      const meta = readMeta(checked(dir, 'engagement.yaml'))\n" +
    "      if (!meta?.target_name || typeof meta.target_name !== 'string' || !meta.created_at) throw Error('缺少靶标名称或创建时间')\n" +
    "      return meta",
    "      const meta = readMeta(checked(dir, 'engagement.yaml'))\n" +
    "      if (!meta?.created_at) throw Error('缺少靶标名称或创建时间')\n" +
    "      const targetName = typeof meta.target_name === 'string' && meta.target_name.trim() ? meta.target_name : basename(dir)\n" +
    "      return { ...meta, target_name: targetName }"));

  // 漏洞战果「拿到权限」筛选：后端按已有 gained 字段筛选。
  edits.push(E(store,
    "    if (f.status) { where.push('v.status = ?'); args.push(f.status) }\n" +
    "    if (f.cve) { where.push('v.cve LIKE ?'); args.push(`%${f.cve}%`) }",
    "    if (f.status) { where.push('v.status = ?'); args.push(f.status) }\n" +
    "    if (f.gained) where.push(\"COALESCE(v.gained,'') <> ''\")\n" +
    "    if (f.cve) { where.push('v.cve LIKE ?'); args.push(`%${f.cve}%`) }"));
  edits.push(E("client.js",
    "    const [status, setStatus] = import_react2.default.useState(\"\");\n" +
    "    const [q, setQ] = import_react2.default.useState(\"\");",
    "    const [status, setStatus] = import_react2.default.useState(\"\");\n" +
    "    const [gainedOnly, setGainedOnly] = import_react2.default.useState(false);\n" +
    "    const [q, setQ] = import_react2.default.useState(\"\");"));
  edits.push(E("client.js",
    "        status: status || void 0,\n" +
    "        q: qApplied || void 0,",
    "        status: status || void 0,\n" +
    "        gained: gainedOnly || void 0,\n" +
    "        q: qApplied || void 0,"));
  edits.push(E("client.js",
    "    }, [eng, sev, status, qApplied, refreshKey]);",
    "    }, [eng, sev, status, gainedOnly, qApplied, refreshKey]);"));
  edits.push(E("client.js",
    "stats.withGained || 0, false, () => {\n      }),",
    "stats.withGained || 0, gainedOnly, () => {\n        setGainedOnly((v) => !v);\n      }),"));

  // 卸载：shim 回退把单文件失败记在返回值 error: 中，之前只看是否抛异常会当成功。
  edits.push(E("lib/uninstall.js",
    "    report.shim = await core.revertAllShims();\n" +
    "    if (state.shim_cmd === \"patched\" || state.shim_ps1 === \"patched\" || state.shim_bin === \"patched\") {",
    "    report.shim = await core.revertAllShims();\n" +
    "    for (const [dir, files] of Object.entries(report.shim || {})) {\n" +
    "      if (!files || typeof files !== \"object\" || Array.isArray(files)) continue;\n" +
    "      for (const [file, value] of Object.entries(files)) {\n" +
    "        if (typeof value === \"string\" && value.startsWith(\"error:\")) report.errors.push(\"revert shims \" + dir + \"/\" + file + \": \" + value);\n" +
    "      }\n" +
    "    }\n" +
    "    if (state.shim_cmd === \"patched\" || state.shim_ps1 === \"patched\" || state.shim_bin === \"patched\") {"));
  // revertCmdFlash 的顶层字段也以返回值 error: 报告失败（不抛异常）。
  edits.push(E("lib/uninstall.js",
    "    report.flash = core.revertCmdFlash(state.ai_base, dshHome);\n" +
    "    for (const item of report.flash?.liangshenDetails?.files || []) {",
    "    report.flash = core.revertCmdFlash(state.ai_base, dshHome);\n" +
    "    for (const [k, v] of Object.entries(report.flash || {})) {\n" +
    "      if (k !== \"liangshenDetails\" && typeof v === \"string\" && v.startsWith(\"error:\")) report.errors.push(\"revert flash \" + k + \": \" + v);\n" +
    "    }\n" +
    "    for (const item of report.flash?.liangshenDetails?.files || []) {"));
  // 其余还原/清理任一步失败都要让报告 ok=false、停止删除、返回可读错误摘要。
  edits.push(E("lib/uninstall.js",
    "  if (applied && (report.patches?.errors?.length || report.errors.some((e) => /^revert patches:/.test(e)))) {\n" +
    "    report.ok = false;\n" +
    "    report.needRestart = false;\n" +
    "    report.cleanup = [];\n" +
    "    return report;\n" +
    "  }",
    "  if (report.patches?.errors?.length || report.errors.some((e) => /^revert patches:/.test(e))) {\n" +
    "    report.ok = false;\n" +
    "    report.needRestart = false;\n" +
    "    report.cleanup = [];\n" +
    "    report.error = report.errors.concat(Array.isArray(report.patches?.errors) ? report.patches.errors.map(String) : []).join('; ') || 'revert patches incomplete';\n" +
    "    return report;\n" +
    "  }"));
  edits.push(E("lib/uninstall.js",
    "  try {\n" +
    "    report.rules = await resetRules(dshHome);\n" +
    "  } catch (e) {\n" +
    "    report.errors.push(`reset rules: ${e.message || e}`);\n" +
    "  }\n" +
    "\n" +
    "  const profiles = listInstalledProfiles(dshHome);",
    "  try {\n" +
    "    report.rules = await resetRules(dshHome);\n" +
    "  } catch (e) {\n" +
    "    report.errors.push(`reset rules: ${e.message || e}`);\n" +
    "  }\n" +
    "  if (report.rules && report.rules.rules_dir_removed === false) report.errors.push(\"reset rules: rules directory could not be removed\");\n" +
    "  if (report.errors.length) {\n" +
    "    report.ok = false;\n" +
    "    report.needRestart = false;\n" +
    "    report.cleanup = [];\n" +
    "    report.error = report.errors.join('; ');\n" +
    "    return report;\n" +
    "  }\n" +
    "\n" +
    "  const profiles = listInstalledProfiles(dshHome);"));
  edits.push(E("lib/uninstall.js",
    "    report.cleanup = [];\n" +
    "    report.drillGrantCleared = false;\n" +
    "    return report;",
    "    report.cleanup = [];\n" +
    "    report.drillGrantCleared = false;\n" +
    "    report.error = report.errors.join('; ');\n" +
    "    return report;"));
  edits.push(E("lib/uninstall.js",
    "    report.cleanup = [];\n" +
    "    report.errors.push(`clear drill grant: ${e.message || e}`);\n" +
    "    return report;",
    "    report.cleanup = [];\n" +
    "    report.errors.push(`clear drill grant: ${e.message || e}`);\n" +
    "    report.error = report.errors.join('; ');\n" +
    "    return report;"));
  // 前端：只有后端确认 ok 才算卸载成功；网络中断/超时不能伪装成成功。
  edits.push(E("client.js",
    "      if (!d || !d.ok) throw new Error(d && d.error || \"uninstall failed\");",
    "      if (!d || !d.ok) {\n" +
    "        const detail = Array.isArray(d && d.errors) && d.errors.length ? d.errors.join(\"; \") : \"\";\n" +
    "        throw new Error(d && (d.error || detail) || \"uninstall failed\");\n" +
    "      }"));
  edits.push(E("client.js",
    "      const msg = String(e && e.message || e || \"\");\n" +
    "      if (/failed to fetch|networkerror|load failed/i.test(msg)) {\n" +
    "        setNotice({\n" +
    "          kind: \"ok\",\n" +
    "          text: hostText(tr, \"uninstall.done\", hostSurfaceOf(state))\n" +
    "        });\n" +
    "        if (hostSurfaceOf(state) === \"desktop\" || clientGuessSurface() === \"desktop\")\n" +
    "          return;\n" +
    "        waitHostAfterUninstall(tr);\n" +
    "        return;\n" +
    "      }\n" +
    "      setNotice({",
    "      const msg = String(e && e.message || e || \"\");\n" +
    "      setNotice({"));

  return edits;
}