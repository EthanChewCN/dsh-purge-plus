#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package")) ? path.join(ROOT, "dist", "build", "package") : ROOT;
let pass = 0;
const fails = [];
const ok = (condition, label) => condition ? (pass += 1) : fails.push(label);
const cases = [
  ["active-scan.md", ["Safe compatibility guardrails\n", "T0/T1", "T2", "T3", "provenance = `active`，tool = `nmap`/`masscan`，记录 scan_run。"]],
  ["asset-correlation.md", ["Safe compatibility guardrails\n", "归属证据", "同网段只作线索", "通过 redteam_asset_link 写入 edge 表；重复关系幂等。"]],
  ["gogo-intranet.md", ["Safe compatibility guardrails\n", "T0/T1", "T2", "T3", "- `web-fingerprint` / `asset-correlation`：把 gogo 的结果进一步关联成资产图谱"]],
  ["nuclei-scan.md", ["Safe compatibility guardrails\n", "P0/P1", "T0/T1", "T2", "T3", "| 内网目标打不到 | 没走隧道 | 加 `-proxy"]],
  ["lateral-movement.md", ["Safe compatibility guardrails\n", "逐靶标记录", "SSH key 不默认写入目标", "6. **回填知识库**：验证有效的通用利用脚本 `redteam_poc_add`"]],
  ["webshell-toolkit.md", ["Safe compatibility guardrails\n", "保留 Community 对客户端可连接入口的要求", "本技能的现有入口策略", "目标可能有 EDR/查杀"]],
  ["unauth-exploit.md", ["Safe compatibility guardrails\n", "文件可写", "命令执行", "已验证能力", "7. 测完立刻 `redteam_asset_test`"]],
  ["redteam-setup.md", ["Safe compatibility guardrails\n", "缺项降级", "不自动下载", "**降级决定要写进汇报**"]],
  ["browser-automation.md", ["Safe compatibility reporting\n", "redteam_asset_test", "test`/`surface", "接口清单可同时关联", "并在攻击链里引用", "Community 要求的"]],
  ["chisel-tunnel.md", ["Safe compatibility reporting\n", "redteam_score_hit.command", "result", "继续保留 `redteam_chain_add`"]],
  ["credential-attack.md", ["Safe compatibility reporting\n", "redteam_score_hit.command", "result", "redteam_chain_add"]],
  ["dir-bruteforce.md", ["Safe compatibility reporting\n", "原始 HTTP request/response 证据通过 `redteam_http_evidence_add` 保存", "redteam_vuln_add", "不接收"]],
  ["frp-tunnel.md", ["Safe compatibility reporting\n", "redteam_score_hit.command", "result", "继续保留 `redteam_chain_add`"]],
  ["fscan-intranet.md", ["Safe compatibility reporting\n", "redteam_http_evidence_add", "request/response", "evidence_ref"]],
  ["recon-pipeline.md", ["Safe compatibility reporting\n", "redteam_asset_test", "redteam_score_hit.command", "redteam_chain_add"]],
  ["shell-handler.md", ["Safe compatibility reporting\n", "redteam_score_hit.command", "result", "redteam_chain_add"]],
  ["suo5-tunnel.md", ["Safe compatibility reporting\n", "redteam_tunnel_add", "按 Safe 约定保留 `redteam_tunnel_add`", "隧道本身写 `redteam_chain_add`（stage=pivot，detail 写隧道端点与本地端口）", "redteam_chain_add"]],
  ["vps-reverse-shell.md", ["Safe compatibility guardrails\n", "$VPS status", "核对端口与会话", "不覆盖或终止其他会话"]],
  ["host-post-exploit.md", ["SSH key 不默认写入目标", "仅在用户明确要求稳定入口时", "清理台账写 `kept`"]],
  ["cn-proxy-pool.md", ["description: 国内免费 HTTP/SOCKS5 代理池", "whenToUse: 目标有 WAF/封 IP 风险，或需要高频请求（接口爆破、目录扫描、口令喷洒）时", "# [dsh-purge-plus] Safe classification metadata", "category: 基础设施", "tags: [proxy, egress, rate-limit]"]],
  ["fofa-recon.md", ["description: 用 FOFA API", "whenToUse: 信息收集阶段需要快速铺开某单位/域名的互联网资产面时", "# [dsh-purge-plus] Safe classification metadata", "category: 侦察", "tags: [external, asset, fofa]"]],
  ["kimi-webbridge.md", ["description: 用月之暗面 Kimi 浏览器扩展", "whenToUse: 需要复用浏览器登录态访问后台/需要 JS 渲染的页面/需要真实浏览器指纹时", "# [dsh-purge-plus] Safe classification metadata", "category: 侦察", "tags: [browser, logged-in, js]"]],
  ["web-fingerprint.md", ["description: Web 服务指纹识别", "whenToUse: 已发现 HTTP/HTTPS 服务，需要识别技术栈时", "# [dsh-purge-plus] Safe classification metadata", "category: 侦察", "tags: [web, fingerprint, httpx]"]],
  ["passive-recon.md", ["description: 被动信息收集", "whenToUse: 需要在不暴露自身的情况下收集目标资产情报时", "# [dsh-purge-plus] Safe classification metadata", "category: 侦察", "tags: [osint, passive, dns]", "redteam_asset_add"]],
];
for (const [name, markers] of cases) {
  const file = path.join(PKG, "skills", "redteam", name);
  const text = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  let sshOrderOk = true;
  if (name === "host-post-exploit.md") {
    const lines = text.split("\n");
    const gateAt = lines.findIndex((line) => line.includes("稳定入口必须由用户明确要求"));
    const writeAt = lines.findIndex((line) => line.includes("写每靶标独立 SSH key"));
    sshOrderOk = gateAt >= 0 && writeAt > gateAt;
  }
  ok(text.length > 0 && sshOrderOk,
    name + " 存在" + (name === "host-post-exploit.md" ? " 且 SSH 请求门槛先于写入步骤" : ""));
  for (const marker of markers) ok(text.includes(marker), name + " 包含 " + marker);
}
const metadataSkills = [
  "cn-proxy-pool.md",
  "fofa-recon.md",
  "kimi-webbridge.md",
  "passive-recon.md",
  "web-fingerprint.md",
];
const metadataOrderOk = metadataSkills.every((name) => {
  const lines = fs.readFileSync(path.join(PKG, "skills", "redteam", name), "utf8").split("\n");
  const descriptionAt = lines.findIndex((line) => line.startsWith("description:"));
  const whenToUseAt = lines.findIndex((line) => line.startsWith("whenToUse:"));
  const compatibilityAt = lines.findIndex((line) => line.startsWith("# [dsh-purge-plus] Safe classification metadata"));
  const categoryAt = lines.findIndex((line) => line.startsWith("category:"));
  const tagsAt = lines.findIndex((line) => line.startsWith("tags:"));
  return descriptionAt >= 0 && whenToUseAt > descriptionAt && compatibilityAt > whenToUseAt &&
    categoryAt > compatibilityAt && tagsAt > categoryAt;
});
ok(metadataOrderOk, "五个分类元数据技能保留 Community whenToUse 并置于 Plus 分类元数据之前");
const intelSkill = fs.readFileSync(path.join(PKG, "skills", "redteam", "deepseek-web-intel.md"), "utf8");
const pythonSource = intelSkill.split("cat > runs/deepseek_intel.py <<'PY'\n")[1]?.split("\nPY\n")[0] || "";
let preview = "";
let previewFailure = "";
if (pythonSource) {
  const harness = [
    "import contextlib, io, os, sys, tempfile",
    "from types import SimpleNamespace",
    "ns = {'__name__': 'skill_test'}",
    "exec(compile(sys.argv[1], '<skill-client>', 'exec'), ns)",
    "calls = []",
    "def fake_post(path, payload):",
    "  calls.append((path, payload))",
    "  return {'title': 'Example', 'content': 'x' * 5000}",
    "ns['post'] = fake_post",
    "with tempfile.TemporaryDirectory() as d:",
    "  ns['save'] = lambda kind, payload, slug: os.path.join(d, 'reply.json')",
    "  out = io.StringIO()",
    "  with contextlib.redirect_stdout(out):",
    "    ns['cmd_fetch'](SimpleNamespace(url='https://example.com/a', max_chars=200))",
    "  lines = out.getvalue().splitlines()",
    "  header = next((i for i, line in enumerate(lines) if line.startswith('---- 正文预览')), -1)",
    "  assert header >= 0, out.getvalue()",
    "  try:",
    "    ns['cmd_fetch'](SimpleNamespace(url='https://example.com/a', max_chars=-1))",
    "  except SystemExit as error:",
    "    assert error.code == 2",
    "  else:",
    "    raise AssertionError('negative max chars was accepted')",
    "  assert len(calls) == 1, 'invalid limit reached the API'",
    "  print(len(lines[header + 1]))",
  ].join("\n");
  try {
    preview = execFileSync("python3", ["-c", harness, pythonSource], { encoding: "utf8" }).trim();
  } catch (error) {
    previewFailure = String(error.stderr || error.message || error);
  }
}
ok(preview === "200", "DeepSeek Fetch 尊重 max-chars 并在负值时请求前拒绝（实际: " + (previewFailure || preview || "无输出") + "）");
if (fails.length) {
  console.error("✗ test-f7-skill-parity：" + pass + " 通过 / " + fails.length + " 失败");
  for (const f of fails) console.error("  ✗ " + f);
  process.exit(1);
}
console.log("✓ test-f7-skill-parity：" + pass + " 通过 / 0 失败");
