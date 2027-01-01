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

  return edits;
}
