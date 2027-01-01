#!/usr/bin/env node
// 0.3.0 docs generator: capabilities, tests, upstream lock. No hand-maintained counts.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GEN = path.join(ROOT, "docs", "generated");
const check = process.argv.includes("--check");

function readJson(fp) { return JSON.parse(fs.readFileSync(fp, "utf8")); }
function write(name, text) {
  const fp = path.join(GEN, name);
  if (check) {
    const cur = fs.existsSync(fp) ? fs.readFileSync(fp, "utf8") : "";
    if (cur !== text) {
      console.error(`docs generated stale: docs/generated/${name}`);
      process.exitCode = 1;
    }
    return;
  }
  fs.mkdirSync(GEN, { recursive: true });
  fs.writeFileSync(fp, text);
}

const policyPath = path.join(ROOT, "dist", "build", "package", "lib", "runtime-policy.js");
const policy = await import(pathToFileURL(policyPath).href);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-plus-docgen-"));
let snapshot;
try { snapshot = policy.readPolicy(home, null, {}); }
finally { fs.rmSync(home, { recursive: true, force: true }); }

const groupTitle = Object.fromEntries(snapshot.groups.map((g) => [g.id, g.title]));
const capRows = [
  "| 分组 | 能力 ID | 名称 | 控件 | 默认值 | 生效 | 高级 | 依赖 |",
  "|---|---|---|---|---|---|---|---|",
  ...Object.values(snapshot.capabilities).map((c) => `| ${groupTitle[c.group] || c.group} | \`${c.id}\` | ${c.title} | ${c.control} | \`${JSON.stringify(c.value)}\` | ${c.effect} | ${c.advanced ? "是" : "否"} | ${(c.requires || []).join(", ") || "—"} |`),
];
write("capabilities.md", `# 能力矩阵（生成物）\n\n> 来源：\`overlay/files/lib/runtime-policy.js\` 的 readPolicy 默认快照。不要手改。\n\n${capRows.join("\n")}\n`);

const manifest = readJson(path.join(ROOT, "test", "manifest.json"));
write("tests.md", `# 测试清单（生成物）\n\n> 来源：\`test/manifest.json\`。不要手改。\n\n| 分类 | 文件 |\n|---|---|\n${manifest.files.map((f) => `| ${f.category} | \`${f.path}\` |`).join("\n")}\n`);

const legacy = readJson(path.join(ROOT, "test", "legacy-migration.json"));
const legacyRows = legacy.tests.map((t) => `| \`${t.file}\` | ${t.domain} | ${t.disposition} | ${t.target} | ${t.reason} |`);
write("legacy-migration.md", `# 旧测试迁移/退役清单（生成物）\n\n> 来源：\`test/legacy-migration.json\`。不要手改。\n\n- 基线：${legacy.baseline}\n- 总数：${legacy.tests.length}\n- migrate：${legacy.counts.migrate}\n- planned：${legacy.counts.planned}\n- compat-retained：${legacy.counts["compat-retained"]}\n- retire：${legacy.counts.retire}\n- 旧 verify 归档：\`${legacy.legacyVerify.path}\`（${legacy.legacyVerify.role}）\n\n| 旧测试 | 领域 | 处置 | 目标 | 理由 |\n|---|---|---|---|---|\n${legacyRows.join("\n")}\n`);

const lock = readJson(path.join(ROOT, "upstream.lock.json"));
const upRows = [
  "| 上游 | 版本 | ref / commit | vendor | 内容摘要 | 许可 | 决策记录 |",
  "|---|---|---|---|---|---|---|",
  ...Object.entries(lock.upstreams).map(([name, e]) => `| ${name} | ${e.version} | ${e.ref || ""} / ${e.commit || "（release 未提供）"} | \`${e.vendor}\` | \`${e.contentDigest.slice(0, 16)}…\` | ${e.license} | \`${e.decisions}\` |`),
];
write("upstream.md", `# 上游锁（生成物）\n\n> 来源：\`upstream.lock.json\`。不要手改。\n\n${upRows.join("\n")}\n`);

if (!check) console.log("docs generated: capabilities.md, tests.md, legacy-migration.md, upstream.md");
