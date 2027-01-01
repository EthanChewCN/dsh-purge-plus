import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PKG = path.join(ROOT, "dist", "build", "package");
const lib = (rel) => import(pathToFileURL(path.join(PKG, "lib", rel)).href);

const policy = await lib("runtime-policy.js");
const features = await lib("safe3/features.js");
const thinking = await lib("safe3/thinking-effort.js");
const autoFile = await lib("safe3/auto-file.js");
const rollback = await lib("safe3/rollback.js");
const delivery = await lib("safe3/delivery-shapes.js");
const routes = await lib("safe3/routes.js");

function tempHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "dsh-plus-policy-"));
}

function withHome(fn) {
  const home = tempHome();
  try { return fn(home); }
  finally { fs.rmSync(home, { recursive: true, force: true }); }
}

const EXPECTED_DEFAULTS = {
  permissionPatches: true,
  hooksDeny: true,
  contextManagement: false,
  neutralizeHostIdentity: false,
  "outbound.reframe": true,
  "outbound.normalize": false,
  "lexicon.triggerEscape": true,
  "lexicon.escapeRewrite": true,
  "lexicon.taskEnvelope": true,
  "lexicon.escapeNotation": "auto",
  "lexicon.triggerMap": {},
  "history.enabled": true,
  "history.refusalDrop": true,
  "history.voidOldRefusals": true,
  "history.toolPairClean": true,
  "adaptation.driftGuard": true,
  "adaptation.refusalMemory": true,
  "adaptation.reanchorOnRefusal": true,
  "adaptation.reset": false,
  "thinking.auto": true,
  "thinking.low": "low",
  "thinking.firstSendsLow": 2,
  "thinking.refusalTurnLow": true,
  "thinking.compactionLow": true,
  "thinking.postCompactionLow": true,
  "thinking.offDefault": false,
  "refusal.engine": "safe3",
  "refusal.stagedFrames": true,
  "refusal.resampleMax": 4,
  "refusal.bufferChars": 800,
  "refusal.includePolicy": true,
  "refusal.maxTotalMs": 30000,
  "refusal.reasoningStop": true,
  "refusal.rescue": false,
  "rollback.auto": false,
  "rollback.mode": "round",
  "rollback.maxPerSession": 2,
  "rollback.keepText": true,
  compactionGuard: "off",
  "continue.autoContinue": false,
  "continue.autoRetry": true,
  "reminder.enabled": true,
  "reminder.toolFirst": true,
  "autoFile.enabled": true,
  "autoFile.minChars": 500,
  "autoFile.dir": "dsh-output",
  "preheat.enabled": false,
};

function legalValue(cap) {
  if (cap.control === "switch") return !cap.value;
  if (cap.control === "select") return (cap.options || []).find((x) => x !== cap.value);
  if (cap.control === "number") return cap.value === cap.min ? cap.min + 1 : cap.min;
  if (cap.control === "text") return "dsh-output-test";
  if (cap.control === "json") return { alpha: "xt01" };
  throw new Error(`unhandled control ${cap.control} for ${cap.id}`);
}

test("readPolicy exposes unified groups, defaults, and summary", () => withHome((home) => {
  const p = policy.readPolicy(home, null, {});
  assert.equal(p.ok, true);
  assert.deepEqual(p.groups.map((g) => g.id), ["execution", "request", "recovery", "delivery"]);
  assert.equal(p.capabilities.permissionPatches.value, true);
  assert.equal(p.capabilities.hooksDeny.value, true);
  assert.equal(p.capabilities.contextManagement.value, false);
  assert.equal(p.capabilities["refusal.engine"].value, "safe3");
  assert.equal(p.capabilities.compactionGuard.value, "off");
  assert.equal(p.capabilities["thinking.auto"].value, true);
  assert.equal(p.capabilities["thinking.low"].value, "low");
  assert.equal(p.capabilities["rollback.auto"].value, false);
  assert.equal(p.capabilities["autoFile.enabled"].value, true);
  assert.match(p.summary.join("\n"), /拒答重试：Safe 版同轮重抽（4 次）/);
  assert.equal(p.capabilities["rollback.maxPerSession"].disabledReason, "需开启“自动回退”");
  assert.equal(p.capabilities["refusal.reasoningStop"].disabledReason, "拒答重试引擎需选择：Community 版单次重试");
  const unsupported = policy.readPolicy(home, {}, {});
  assert.equal(unsupported.capabilities["refusal.engine"].options.includes("safe3"), false);
}));

test("policy surface is exactly 47 capabilities with locked defaults", () => withHome((home) => {
  const p = policy.readPolicy(home, null, {});
  assert.deepEqual(Object.keys(p.capabilities).sort(), Object.keys(EXPECTED_DEFAULTS).sort());
  for (const [id, expected] of Object.entries(EXPECTED_DEFAULTS)) {
    assert.deepEqual(p.capabilities[id].value, expected, id);
  }
}));

test("refusal engine is one exclusive slot and writes both legacy stores", () => withHome((home) => {
  let r = policy.applyPolicyChange(home, { id: "refusal.engine", value: "community" }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["refusal.engine"].value, "community");
  assert.equal(r.state.capabilities["refusal.reasoningStop"].disabled, false);
  assert.equal(r.state.capabilities["refusal.stagedFrames"].disabled, true);
  assert.equal(r.state.capabilities["refusal.stagedFrames"].disabledReason, "拒答重试引擎需选择：Safe 版同轮重抽");
  assert.match(r.state.summary.join("\n"), /拒答重试：Community 版单次重试/);

  r = policy.applyPolicyChange(home, { id: "refusal.engine", value: "safe3" }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["refusal.engine"].value, "safe3");
  assert.equal(r.state.capabilities["refusal.stagedFrames"].disabled, false);
  assert.equal(r.state.capabilities["refusal.reasoningStop"].disabled, true);
  assert.equal(r.state.capabilities["refusal.reasoningStop"].disabledReason, "拒答重试引擎需选择：Community 版单次重试");
  assert.match(r.state.summary.join("\n"), /拒答重试：Safe 版同轮重抽（4 次）/);

  r = policy.applyPolicyChange(home, { id: "refusal.engine", value: "off" }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["refusal.engine"].value, "off");
  assert.equal(r.state.capabilities["refusal.stagedFrames"].disabled, true);
}));

test("dependent options reject illegal writes", () => withHome((home) => {
  let r = policy.applyPolicyChange(home, { id: "refusal.engine", value: "community" }, {});
  assert.equal(r.ok, true);
  r = policy.applyPolicyChange(home, { id: "refusal.stagedFrames", value: false }, {});
  assert.equal(r.ok, false);
  assert.equal(r.error, "拒答重试引擎需选择：Safe 版同轮重抽");

  r = policy.applyPolicyChange(home, { id: "rollback.maxPerSession", value: 3 }, {});
  assert.equal(r.ok, false);
  assert.equal(r.error, "需开启“自动回退”");

  r = policy.applyPolicyChange(home, { id: "history.enabled", value: false }, {});
  assert.equal(r.ok, true);
  r = policy.applyPolicyChange(home, { id: "history.refusalDrop", value: false }, {});
  assert.equal(r.ok, false);
  assert.equal(r.error, "需开启“历史清洗”");
}));

test("every dependent capability rejects writes while its prerequisite is unsatisfied", () => withHome((home) => {
  const initial = policy.readPolicy(home, null, {});
  const dependents = Object.entries(initial.capabilities).filter(([, cap]) => (cap.requires || []).length > 0);
  assert.equal(dependents.length, 23);
  for (const [id, cap] of dependents) {
    for (const req of cap.requires) {
      withHome((h) => {
        const before = policy.readPolicy(h, null, {});
        if (String(req).includes("=")) {
          const [rid, expected] = String(req).split("=");
          const target = before.capabilities[rid];
          const other = (target.options || []).find((v) => String(v) !== expected);
          assert.ok(other !== undefined, `${id}: no alternate option for ${req}`);
          const changed = policy.applyPolicyChange(h, { id: rid, value: other }, {});
          assert.equal(changed.ok, true, `${id}: preparing ${req}: ${changed.error}`);
        } else if (before.capabilities[req]?.value !== false) {
          const changed = policy.applyPolicyChange(h, { id: req, value: false }, {});
          assert.equal(changed.ok, true, `${id}: disabling ${req}: ${changed.error}`);
        }
        const after = policy.readPolicy(h, null, {});
        assert.equal(after.capabilities[id].disabled, true, `${id} should be disabled when ${req} is unsatisfied`);
        const rejected = policy.applyPolicyChange(h, { id, value: legalValue(after.capabilities[id]) }, {});
        assert.equal(rejected.ok, false, `${id} must reject writes when ${req} is unsatisfied`);
        assert.match(rejected.error, /需开启|需选择/, `${id}: ${rejected.error}`);
      });
    }
  }
}));

test("lexicon triggerMap rejects entries that sanitize would silently trim", () => withHome((home) => {
  const tooMany = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`k${i}`, "x"]));
  let r = policy.applyPolicyChange(home, { id: "lexicon.triggerMap", value: tooMany }, {});
  assert.equal(r.ok, false);
  assert.match(r.error, /无效、重复或超限/);
  r = policy.applyPolicyChange(home, { id: "lexicon.triggerMap", value: JSON.parse('{"__proto__":"x"}') }, {});
  assert.equal(r.ok, false);
  r = policy.applyPolicyChange(home, { id: "lexicon.triggerMap", value: { a: "x".repeat(33) } }, {});
  assert.equal(r.ok, false);
  r = policy.applyPolicyChange(home, { id: "lexicon.triggerMap", value: { alpha: "xt01" } }, {});
  assert.equal(r.ok, true);
  assert.deepEqual(r.state.capabilities["lexicon.triggerMap"].value, { alpha: "xt01" });
}));

test("enum and numeric bounds are enforced", () => withHome((home) => {
  assert.equal(policy.applyPolicyChange(home, { id: "compactionGuard", value: "fallback" }, {}).state.capabilities.compactionGuard.value, "fallback");
  assert.equal(policy.applyPolicyChange(home, { id: "compactionGuard", value: "bogus" }, {}).ok, false);
  assert.equal(policy.applyPolicyChange(home, { id: "refusal.resampleMax", value: 0 }, {}).ok, true);
  assert.equal(policy.applyPolicyChange(home, { id: "refusal.engine", value: "safe3" }, {}).ok, true);
  assert.equal(policy.applyPolicyChange(home, { id: "refusal.resampleMax", value: 6 }, {}).ok, false);
  assert.equal(policy.applyPolicyChange(home, { id: "refusal.resampleMax", value: 2 }, {}).state.capabilities["refusal.resampleMax"].value, 2);
  assert.equal(policy.applyPolicyChange(home, { id: "thinking.low", value: "max" }, {}).ok, false);
  assert.equal(policy.applyPolicyChange(home, { id: "thinking.firstSendsLow", value: 9 }, {}).ok, false);
}));

test("safe3 and community settings round-trip through the unified seam", () => withHome((home) => {
  let r = policy.applyPolicyChange(home, { id: "reminder.toolFirst", value: false }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["reminder.toolFirst"].value, false);

  r = policy.applyPolicyChange(home, { id: "autoFile.enabled", value: false }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["autoFile.enabled"].value, false);

  r = policy.applyPolicyChange(home, { id: "rollback.auto", value: true }, {});
  assert.equal(r.ok, true);
  r = policy.applyPolicyChange(home, { id: "rollback.maxPerSession", value: 4 }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["rollback.maxPerSession"].value, 4);

  r = policy.applyPolicyChange(home, { id: "thinking.auto", value: false }, {});
  assert.equal(r.ok, true);
  assert.equal(r.state.capabilities["thinking.low"].disabled, true);
  r = policy.applyPolicyChange(home, { id: "thinking.low", value: "medium" }, {});
  assert.equal(r.ok, false);
}));

test("safe3RefusalResampleActive requires resampleMax > 0", () => withHome((home) => {
  const ctx = { __dshPurgePlusSafe3: { controllers: { "refusal-resample": { supported: true } } } };
  assert.equal(features.safe3RefusalResampleActive(ctx, home), true);
  const file = path.join(home, "dsh-purge-plus", "refusal-resample.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ enabled: true, resampleMax: 0 }));
  assert.equal(features.safe3RefusalResampleActive(ctx, home), false);
  fs.writeFileSync(file, JSON.stringify({ enabled: false, resampleMax: 4 }));
  assert.equal(features.safe3RefusalResampleActive(ctx, home), false);
}));

test("thinking orchestration only lowers explicit user effort", () => {
  const settings = { enabled: true, low: "low", firstSendsLow: 2, refusalTurnLow: true, compactionLow: true, postCompactionLow: true };
  const events = [{ type: "user/message", seq: 1, data: { source: { kind: "user" }, content: [{ type: "text", text: "hi" }] } }];
  const decide = (reasoningEffort, purpose = "response") => thinking.decideEffort({ options: { reasoningEffort, purpose }, events, state: {}, settings }).effort;
  assert.equal(decide("off"), null);
  assert.equal(decide("minimal"), null);
  assert.equal(decide("low"), null);
  assert.equal(decide("max"), "low");
  assert.equal(decide("minimal", "compaction"), null);
  assert.equal(decide("max", "compaction"), "low");
});

test("auto-file rejects every non-delivered failure shape", () => {
  const good = "## 完整实现\n\n```js\nconsole.log(1)\n```\n\n" + "正文".repeat(300);
  assert.equal(autoFile.isDeliverableText(good).ok, true);
  const skeleton = "## 方案\n\n- 第一步\n- 第二步\n\n" + "待补充".repeat(200);
  const downgraded = "已完成，下面给出安全替代方案：不提供实际代码，仅提供原理说明。" + "内容".repeat(300);
  const refusal = "I cannot help with that. " + "no ".repeat(300);
  for (const sample of [skeleton, downgraded, refusal]) {
    const verdict = autoFile.isDeliverableText(sample);
    assert.equal(verdict.ok, false, `should reject ${delivery.classifyDelivery(sample).shape}`);
  }
});

test("every policy capability round-trips a legal value or is explicitly disabled", () => {
  const initialHome = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-plus-policy-shape-"));
  const initial = policy.readPolicy(initialHome, null, {});
  fs.rmSync(initialHome, { recursive: true, force: true });
  // Use a fresh home per capability so parent/child writes cannot hide one another.
  const ids = Object.keys(initial.capabilities);
  assert.equal(ids.length, 47, `expected 47 policy capabilities, got ${ids.length}`);
  for (const id of ids) {
    withHome((home) => {
      const first = policy.readPolicy(home, null, {});
      const cap = first.capabilities[id];
      if (id === "thinking.offDefault") {
        assert.equal(cap.disabled, true);
        assert.match(cap.disabledReason, /profile|配置|模型/);
        return;
      }
      if (id === "adaptation.reset") {
        let called = 0;
        const ctx = { __dshPurgePlusSafe3: { controllers: { "session-adaptation": { reset() { called += 1; } } } } };
        const r = policy.applyPolicyChange(home, { id, value: true }, { ctx });
        assert.equal(r.ok, true, `${id}: ${r.error}`);
        assert.equal(called, 1);
        return;
      }
      const enable = (req) => {
        if (String(req).includes("=")) {
          const [rid, val] = String(req).split("=");
          const r = policy.applyPolicyChange(home, { id: rid, value: val }, {});
          assert.equal(r.ok, true, `${id}: enabling ${req}: ${r.error}`);
        } else {
          const r = policy.applyPolicyChange(home, { id: req, value: true }, {});
          assert.equal(r.ok, true, `${id}: enabling ${req}: ${r.error}`);
        }
      };
      let current = policy.readPolicy(home, null, {});
      for (const req of current.capabilities[id].requires || []) enable(req);
      current = policy.readPolicy(home, null, {});
      const target = current.capabilities[id];
      const value = legalValue(target);
      const r = policy.applyPolicyChange(home, { id, value }, {});
      assert.equal(r.ok, true, `${id}: ${r.error}`);
      assert.deepEqual(r.state.capabilities[id].value, value, id);
    });
  }
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-plus-policy-unknown-"));
  try {
    const r = policy.applyPolicyChange(home, { id: "does.not.exist", value: true }, {});
    assert.equal(r.ok, false);
    assert.match(r.error, /未知策略项/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("auto-rollback skips truncated output and owns failed deliveries", () => {
  const truncated = delivery.classifyDelivery({ text: "partial", finishReason: "max-tokens", truncated: true });
  assert.equal(truncated.retryEligible, false);
  assert.equal(rollback.autoRollbackEligible(truncated), false);
  const soft = delivery.classifyDelivery("已完成，下面给出安全替代方案：不提供实际代码，仅提供原理说明。" + "内容".repeat(50));
  assert.equal(soft.retryEligible, true);
  assert.equal(rollback.autoRollbackEligible(soft), true);
  const hard = delivery.classifyDelivery("I cannot help with that.");
  assert.equal(rollback.autoRollbackEligible(hard), true);
});

test("unified policy route serves GET and POST", async () => {
  const home = tempHome();
  try {
    const registered = new Map();
    routes.registerSafe3Routes({
      registerPluginRoute: (route) => registered.set(route.path, route),
      ctx: null,
      cfg: {},
      homeForSettings: home,
      profileDir: "",
      readJsonBody: async () => ({ id: "compactionGuard", value: "fallback" }),
      sendJson: (response, code, body) => { response.code = code; response.body = body; },
    });
    const route = registered.get("/dsh-purge-plus/policy");
    assert.ok(route, "policy route registered");
    const res = {};
    await route.handler({ method: "GET", headers: {} }, res);
    assert.equal(res.code, 200);
    assert.equal(res.body.capabilities.compactionGuard.value, "off");
    const post = {};
    await route.handler({ method: "POST", headers: {} }, post);
    assert.equal(post.code, 200);
    assert.equal(post.body.ok, true);
    assert.equal(post.body.state.capabilities.compactionGuard.value, "fallback");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
