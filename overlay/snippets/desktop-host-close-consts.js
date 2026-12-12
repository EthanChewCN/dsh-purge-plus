const [desktopHostExitPromise, desktopHostClose, desktopHostStderr, desktopHostExitError, desktopHostStoppedError, ...desktopHostCloseEnd] = [
  "\t\tthis.exitPromise = new Promise((resolve) => {",
  "\t\t\tchild.once(\"close\", (code) => {",
  "\t\t\t\tconst suffix = this.stderr.trim() === \"\" ? \"\" : `: ${this.stderr.trim()}`;",
  "\t\t\t\tif (code !== 0 && code !== null) this.fail(/* @__PURE__ */ new Error(`dsh desktop host exited with ${String(code)}${suffix}`));",
  "\t\t\t\telse this.fail(/* @__PURE__ */ new Error(`dsh desktop host stopped${suffix}`));",
  "\t\t\t\tresolve();",
  "\t\t\t});",
  "\t\t});",
];
const legacyDesktopHostClose = [
  "\t\t\tchild.once(\"close\", (code, signal) => {",
  "\t\t\t\tconst suffix = this.stderr.trim() === \"\" ? \"\" : `: ${this.stderr.trim()}`;",
  "\t\t\t\t// [dsh-purge] signal kill (code===null, 任何 signal 杀) 静默 resolve,不走 fail → 不写 crash log 不弹对话框",
  "\t\t\t\tif (code === null || signal) { resolve(); return; }",
];
const legacyDesktopHostNonzero = "\t\t\t\tif (code !== 0) this.fail(/* @__PURE__ */ new Error(`dsh desktop host exited with ${String(code)}${suffix}`));";
const legacyDesktopHostCodeZero = "\t\t\t\t// [dsh-purge] close no-fail v2: code=0 正常退出不报错,只有真正非 0 exit 才弹对话框";

function desktopHostClosePattern() {
  const bodies = [
    [desktopHostClose, desktopHostStderr, desktopHostExitError, desktopHostStoppedError],
    [...legacyDesktopHostClose, legacyDesktopHostNonzero, desktopHostStoppedError],
    [...legacyDesktopHostClose, legacyDesktopHostCodeZero, legacyDesktopHostNonzero],
  ];
  const exactHandlers = bodies.map(body => [desktopHostExitPromise, ...body, ...desktopHostCloseEnd]
    .join("\n").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(exactHandlers.join("|"));
}

/* ── #57 developer role v2（对齐上游 1.7.28）──────────────────────────
   v1 用 baseUrl 子串判断，https://evil.com/?ref=azure.com 也会命中；
   v2 改用锚定正则 + Codex Responses 的原生 api 标记，并保留
   supportsDeveloperRole=false 时的原生选择。 */
const developerRoleShapes = [
  ['const instructionRole = model.reasoning && compat.supportsDeveloperRole', ' ? "developer" : "system";'],
  ['const useDeveloperRole = model.reasoning && compat.supportsDeveloperRole', ';'],
  ['const instructionRole = model.reasoning && compat?.supportsDeveloperRole !== false', ' ? "developer" : "system";'],
];
const developerRolePriorGate = ' && (String(model.baseUrl || "").toLowerCase().includes("api.openai.com") || String(model.baseUrl || "").toLowerCase().includes("azure.com"))';
const developerRoleNativeGate = String.raw` && (model.api === "openai-codex-responses" || /^https:\/\/(?:api\.openai\.com|(?:[a-z0-9-]+\.)*azure\.com)(?::[0-9]+)?(?:[/?#]|$)/i.test(String(model.baseUrl || "")))`;
const developerRoleReplacements = [
  ['', ''],
  [' && !String(model.baseUrl || "").toLowerCase().includes("deepseek.com")', ' // [dsh-purge] deepseek.com keeps system role'],
  [developerRolePriorGate, ' // [dsh-purge] developer role allowlist: openai/azure'],
].flatMap(([gate, comment]) => developerRoleShapes.map(([lead, tail]) => ({
  pattern: lead + gate + tail + comment,
  replace: lead + developerRoleNativeGate + tail + ' // [dsh-purge] native Codex instruction role v2',
})));
