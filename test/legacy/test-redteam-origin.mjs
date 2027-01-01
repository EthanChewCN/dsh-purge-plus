#!/usr/bin/env node
/**
 * /redteam/api 来源校验回归。
 *
 * Community 1.9.14 把面板访问校验收进了共享的 owner-admission：
 *   - allowOwnerRequest：先要求 Host 已认证的 owner Peer；
 *   - allowPluginRequest：再要求 Host 属于本机/显式信任，且 Origin 同源、非 cross-site。
 * 这里直接测产物里的真实导出函数，并核对 /redteam/api 入口确实接上了这两层。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "../..");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PKG = fs.existsSync(path.join(HERE, "..", "..", "dist", "build", "package"))
  ? path.join(HERE, "..", "..", "dist", "build", "package")
  : path.join(HERE, "..", "..");

const UI = path.join(PKG, "lib", "redteam", "ui.js");
const OWNER = path.join(PKG, "lib", "owner-admission.js");

let pass = 0;
const fails = [];
const ok = (cond, name) => { if (cond) { pass += 1; } else { fails.push(name); } };

const { allowPluginRequest, allowOwnerRequest, trustedHostnames } = await import(pathToFileURL(OWNER).href);
const src = fs.readFileSync(UI, "utf8");

ok(!src.includes("if (loopback) return true"), "旧判据 `if (loopback) return true` 已移除");
ok(!src.includes("const originOk = (() => {"), "旧闭包 originOk 已由共享准入替代");
ok(src.includes("if (!allowOwnerRequest(ctx, req, res)) return"), "/redteam/api 入口先调用 allowOwnerRequest");
ok(src.includes("if (!allowPluginRequest(req, res, trusted, { desktopForwarding: true })) return"), "/redteam/api 入口调用 allowPluginRequest 并开启 desktopForwarding");

const makeRes = () => ({
  status: 0,
  headers: null,
  body: "",
  writeHead(status, headers) { this.status = status; this.headers = headers; },
  end(chunk) { if (chunk) this.body += String(chunk); },
});
const req = (remote, headers = {}) => ({ socket: { remoteAddress: remote }, headers });
const judge = (r, { trusted = trustedHostnames("127.0.0.1"), desktopForwarding = true } = {}) => {
  const res = makeRes();
  const allowed = allowPluginRequest(r, res, trusted, { desktopForwarding });
  return { allowed, status: res.status, body: res.body };
};

const LB = "127.0.0.1";
const cases = [
  // [描述, req, 选项, 期望]
  ["回环 Host + 无 Origin（curl / 插件自身 fetch）", req(LB, { host: "127.0.0.1:43120" }), {}, true],
  ["回环 Host + 同源 http://127.0.0.1:43120", req(LB, { host: "127.0.0.1:43120", origin: "http://127.0.0.1:43120" }), {}, true],
  ["回环 Host + localhost 与 127.0.0.1 不互认", req(LB, { host: "127.0.0.1:43120", origin: "http://localhost:43120" }), {}, false],
  ["回环 Host + 跨站 https://evil.example（CSRF）", req(LB, { host: "127.0.0.1:43120", origin: "https://evil.example" }), {}, false],
  ["回环 Host + Origin: null", req(LB, { host: "127.0.0.1:43120", origin: "null" }), {}, false],
  ["回环 Host + sec-fetch-site: cross-site", req(LB, { host: "127.0.0.1:43120", "sec-fetch-site": "cross-site" }), {}, false],
  ["回环 Host + 桌面 app://app（desktopForwarding）", req(LB, { host: "127.0.0.1:43120", origin: "app://app" }), { desktopForwarding: true }, true],
  ["回环 Host + app://app 但非 desktopForwarding", req(LB, { host: "127.0.0.1:43120", origin: "app://app" }), { desktopForwarding: false }, false],
  ["缺少 Host 头", req(LB, {}), {}, false],
  ["非回环 Host + 无信任配置", req("192.168.1.9", { host: "192.168.1.9:1234", origin: "http://192.168.1.9:1234" }), { trusted: trustedHostnames("127.0.0.1") }, false],
  ["显式信任的主机 + 同源", req("192.168.1.9", { host: "dsh.local:1234", origin: "http://dsh.local:1234" }), { trusted: trustedHostnames("0.0.0.0", ["dsh.local"]) }, true],
  ["DNS rebinding：evil.example 同源但未信任", req(LB, { host: "evil.example:43120", origin: "http://evil.example:43120" }), { trusted: trustedHostnames("127.0.0.1") }, false],
  ["IPv6 回环 Host + 同源", req("::1", { host: "[::1]:43120", origin: "http://[::1]:43120" }), {}, true],
  ["畸形 Origin", req(LB, { host: "127.0.0.1:43120", origin: "http://[bad" }), {}, false],
];

for (const [name, r, opts, want] of cases) {
  const got = judge(r, opts);
  ok(got.allowed === want, `${name} → ${want}（实际 ${got.allowed}，HTTP ${got.status || "-"}）`);
}

const ownerCase = (ctx) => {
  const res = makeRes();
  const allowed = allowOwnerRequest(ctx, req(LB, { host: "127.0.0.1:43120" }), res);
  return { allowed, status: res.status, body: res.body };
};
{
  const owner = ownerCase({ connection: { admit: () => ({ peer: { principal: { kind: "owner" } } }) } });
  ok(owner.allowed === true, "allowOwnerRequest：owner 放行");
  const guest = ownerCase({ connection: { admit: () => ({ peer: { principal: { kind: "guest" } } }) } });
  ok(guest.allowed === false && guest.status === 403, "allowOwnerRequest：非 owner 返回 403", guest);
  const denied = ownerCase({ connection: { admit: () => ({ rejection: 401 }) } });
  ok(denied.allowed === false && denied.status === 401, "allowOwnerRequest：认证拒绝返回 401", denied);
  const asyncDecision = ownerCase({ connection: { admit: async () => ({ peer: { principal: { kind: "owner" } } }) } });
  ok(asyncDecision.allowed === false && asyncDecision.status === 503, "allowOwnerRequest：异步决定按不可用拒绝", asyncDecision);
  const missing = ownerCase({});
  ok(missing.allowed === false && missing.status === 503, "allowOwnerRequest：服务缺失返回 503", missing);
  const thrown = ownerCase({ connection: { admit: () => { throw new Error("boom"); } } });
  ok(thrown.allowed === false && thrown.status === 503, "allowOwnerRequest：异常按不可用拒绝", thrown);
  let releaseScope;
  const scopedCtx = {
    inject(_names, cb) { releaseScope = cb({ connection: { admit: () => ({ peer: { principal: { kind: "owner" } } }) } }); },
    get() { return undefined; },
  };
  const scopedOwner = ownerCase(scopedCtx);
  ok(scopedOwner.allowed === true, "allowOwnerRequest：通过 ctx.inject 作用域解析 owner", scopedOwner);
  if (typeof releaseScope === "function") releaseScope();
  const afterDispose = ownerCase(scopedCtx);
  ok(afterDispose.allowed === false && afterDispose.status === 503, "allowOwnerRequest：作用域释放后不再放行", afterDispose);
}

if (fails.length) {
  console.error(`✗ test-redteam-origin：${pass} 通过 / ${fails.length} 失败\n  ` + fails.join("\n  "));
  process.exit(1);
}
console.log(`✓ test-redteam-origin：${pass} 通过 / 0 失败`);
