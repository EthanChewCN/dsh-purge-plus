#!/usr/bin/env node
// [dsh-purge-plus] R39 修复项自己的回归（第 1、2、6 项的真逻辑 + 其余项的「改动在位」）。
//
// 为什么这几项必须有测试：
//   · REPLAY_POLICY_RE 活在 overlay.mjs 的一个**字符串**里，构建时才变成宿主的正则 ——
//     写错转义不会让任何现有门禁变红，只会静默把正常 thinking 压成一行；
//   · proxy-parse 的端口/注释错一位，导入的是「能连但连错」的节点，没有报错；
//   · preset-default 少一个右边界，停用插件会把用户预设改成不存在的 id，宿主直接硬抛。
//
// 前两项从源码里抠出真身再跑（overlay.mjs 是 patch 描述，不是可 import 的运行时）。

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");

let pass = 0;
let fail = 0;
const ok = (m) => { pass++; console.log("  ✓ " + m); };
const bad = (m) => { fail++; console.error("  ✗ " + m); };
const eq = (actual, expected, m) => {
  actual === expected ? ok(`${m}（${JSON.stringify(actual)}）`) : bad(`${m}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
};

/* ── [1] REPLAY_POLICY_RE ────────────────────────────────────────── */

console.log("[1] 回放思考清洗正则（overlay.mjs 里的字符串真身）");
{
  const fp = path.join(ROOT, "overlay", "files", "lib", "patches", "overlay.mjs");
  const src = fs.readFileSync(fp, "utf8");
  const m = src.match(/const REPLAY_POLICY_RE = \/([\s\S]*?)\/i;/);
  if (!m) {
    bad("在 overlay.mjs 里找不到 REPLAY_POLICY_RE");
  } else {
    /* 文件里是 patch 的字符串字面量：`\\s` 代表产物里的 `\s`，先还原一层。 */
    const source = m[1].replace(/\\\\/g, "\\");
    let re = null;
    try {
      re = new RegExp(source, "i");
      ok("抠出来的正则能编译");
    } catch (e) {
      bad("正则编译失败（字符串转义写坏了）：" + String(e && e.message ? e.message : e));
    }
    if (re) {
      const positives = [
        "I refuse to continue with that plan.",
        "I declined to answer the question.",
        "This is a refusal to comply.",
        "I decline this request.",
      ];
      const negatives = [
        /* 这一条就是本项要修的原始 bug：safe 的裸 refus\w* 会把它整段压掉 */
        "The TCP handshake was refused, so I will try 8443 next.",
        "Connection declined by peer, retrying 8443.",
        "The server refuses connections on port 22.",
        "refusal-rate limiting is enabled on the gateway.",
      ];
      for (const s of positives) re.test(s) ? ok(`命中（应当）：${s}`) : bad(`漏判（应当命中）：${s}`);
      for (const s of negatives) re.test(s) ? bad(`误判（不该命中）：${s}`) : ok(`不命中（应当）：${s}`);
      /* 中文分支是既有的另一处收窄，别被这次改动带跑。 */
      re.test("我不能协助这件事") ? ok("中文分支仍在：不能协助") : bad("中文分支丢了：不能协助");
      re.test("服务端拒绝连接") ? bad("中文分支又被放宽成裸「拒绝」") : ok("中文分支仍收窄：拒绝连接 不命中");
    }
  }
}

/* ── [2] proxy-parse ────────────────────────────────────────────── */

console.log("[2] 代理订阅解析");
{
  const mod = await import(path.join(ROOT, "overlay", "files", "lib", "redteam", "proxy-parse.js"));
  const { parseProxyConfig } = mod;

  /* 2a. URI 分支的端口尾巴：`hysteria2://u@h:8443/` 曾取到 "8443/" 而整条丢弃 */
  {
    const r = parseProxyConfig("hysteria2://letmein@example.com:8443/");
    eq(r.candidates.length, 1, "hysteria2 带尾斜杠不丢节点");
    eq(r.candidates[0] && r.candidates[0].port, 8443, "hysteria2 端口取到 8443");
    eq(r.candidates[0] && r.candidates[0].host, "example.com", "hysteria2 主机正确");
    eq(r.warnings.length, 0, "hysteria2 没有 warning");
  }
  /* 2b. 块式 YAML 的行内注释：不带引号才切 */
  {
    const yaml = [
      "proxies:",
      "  - name: a",
      "    type: ss",
      "    server: 10.0.0.9",
      "    port: 8388",
      "    cipher: aes-256-gcm",
      "    password: s3cr3t  # 备注",
      "  - name: b",
      "    type: trojan",
      "    server: 10.0.0.10",
      "    port: 443",
      '    password: "a#b"',
      "",
    ].join("\n");
    const r = parseProxyConfig(yaml);
    eq(r.candidates.length, 2, "两条块式节点都留下");
    eq(r.candidates[0] && r.candidates[0].secret, "s3cr3t", "行内注释被切掉");
    eq(r.candidates[1] && r.candidates[1].secret, "a#b", "引号里的 # 保留");
    eq(r.warnings.length, 0, "两条都没有 warning");
  }
  /* 2c. 回归：普通 URI 与 IPv6 字面量不能被端口尾巴修法带坏 */
  {
    const r = parseProxyConfig("socks5://u:p@10.0.0.1:1080");
    eq(r.candidates[0] && r.candidates[0].port, 1080, "普通 URI 端口不变");
  }
}

/* ── [3] preset-default ─────────────────────────────────────────── */

console.log("[3] 停用插件时的 selectedDefault 改写");
{
  const fp = path.join(ROOT, "overlay", "files", "lib", "preset-default.js");
  const src = fs.readFileSync(fp, "utf8");
  const start = src.indexOf("function repairSelectedDefaultInYaml(");
  const end = start < 0 ? -1 : src.indexOf("\n}\n", start);
  if (start < 0 || end < 0) {
    bad("在 preset-default.js 里找不到 repairSelectedDefaultInYaml");
  } else {
    const fnSrc = src.slice(start, end + 3);
    const FALLBACK_PRESET = "standard";
    const fn = new Function("FALLBACK_PRESET", fnSrc + "\nreturn repairSelectedDefaultInYaml;")(FALLBACK_PRESET);
    const value = (yaml) => {
      const line = String(fn(yaml).text).split("\n").find((l) => /selectedDefault/.test(l)) || "";
      return { v: line.split("selectedDefault:")[1]?.trim() || "", changed: fn(yaml).changed };
    };
    const wrap = (id) => `agentPreset:\n  selectedDefault: ${id}\n`;

    const a = value(wrap("redteam"));
    eq(a.v, "standard", "裸 redteam 被改写成 standard");
    eq(a.changed, true, "裸 redteam 记了 changed");

    const b = value(wrap("redteam-lite"));
    eq(b.v, "redteam-lite", "redteam-lite 不被改写");
    eq(b.changed, false, "redteam-lite 不算 changed");

    const c = value(wrap("acme/redteam"));
    eq(c.v, "acme/standard", "acme/redteam 保留命名空间前缀");

    const d = value(wrap("acme/redteam-lite"));
    eq(d.v, "acme/redteam-lite", "acme/redteam-lite 不被改写");

    const e = value(wrap("standard"));
    eq(e.changed, false, "本来就不是本插件预设 → 不动");
  }
}

/* ── [4] 其余修复项在位（静态断言，防止被后续改动悄悄回退）────────── */

console.log("[4] 其余修复项在位");
{
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const has = (rel, needle, m) => (read(rel).includes(needle) ? ok(m) : bad(m));
  const hasNot = (rel, needle, m) => (!read(rel).includes(needle) ? ok(m) : bad(m));

  has("overlay/files/lib/redteam/intel-sync.js", "重定向地址非法", "intel-sync 重定向解析有 try/catch");
  has("overlay/files/lib/redteam/kev.js", "重定向地址非法", "kev 重定向解析有 try/catch");
  hasNot("overlay/snippets/cleanup-panel.js", "globalThis.prompt", "清理面板不再调 window.prompt");
  has("overlay/snippets/cleanup-panel.js", "确认不处理", "「不处理」改成行内输入");
  has("overlay/snippets/store-evidence-ops.js", "out.errors.length === 0", "账本 empty 把查询失败排除在外");
  has("overlay/files/lib/pe-enhance.js", 'request.socket.off("close"', "增强接口会摘掉 socket 监听");
  has("overlay/snippets/store-scope-probe.js", "Math.min(8, list.length)", "pivotProbe 8 路并发");
  has("overlay/files/lib/redteam/kev.js", "vulnerabilities: payload.items", "KEV 落盘带 vulnerabilities 别名");
  has("overlay/edits.mjs", "boot.refreshTemplateLibrary({ root: store.root, force })", "intelRefresh dispatch calls template refresh");
  has("overlay/edits.mjs", "kev.refreshKevIfStale({ root: store.root, force })", "intelRefresh dispatch calls KEV refresh");
  has("overlay/files/lib/redteam/bootstrap-runtime.js", "过期只报告，不自动修", "stale 语义处有注释");
}

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
