import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = fs.readFileSync(path.join(ROOT, "overlay", "snippets", "runtime-policy-panel.js"), "utf8");
const FACTORY = new Function("h", "useState", "useEffect", "apiJson", "noticeNode", SOURCE + "\nreturn RuntimePolicySection;");

function createShared(apiJson) {
  const h = (type, props, ...children) => ({ type, props: props || {}, children });
  const noticeNode = (notice) => ({ type: "notice", props: { kind: notice.kind }, children: [notice.text] });
  let current = null;
  const useState = (init) => current.useState(init);
  const useEffect = (fn, deps) => current.useEffect(fn, deps);
  const Component = FACTORY(h, useState, useEffect, apiJson, noticeNode);
  return { Component, h, setCurrent(harness) { current = harness; } };
}

function createPanel(shared) {
  const hooks = [];
  const effects = [];
  const cleanups = [];
  let cursor = 0;
  let dirty = false;
  let tree = null;
  const harness = {
    useState(init) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = { value: typeof init === "function" ? init() : init };
      return [hooks[i].value, (v) => {
        const next = typeof v === "function" ? v(hooks[i].value) : v;
        if (!Object.is(next, hooks[i].value)) { hooks[i].value = next; dirty = true; }
      }];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const prev = hooks[i];
      const changed = !prev || !deps || deps.length !== (prev.deps?.length || 0)
        || deps.some((d, j) => !Object.is(d, prev.deps[j]));
      if (changed) { hooks[i] = { deps }; effects.push(fn); }
    },
  };
  const render = () => { cursor = 0; shared.setCurrent(harness); tree = shared.Component({}); return tree; };
  const flush = async () => {
    for (let n = 0; n < 30; n += 1) {
      for (const fn of effects.splice(0)) {
        const cleanup = fn();
        if (typeof cleanup === "function") cleanups.push(cleanup);
      }
      await new Promise((r) => setTimeout(r, 0));
      if (dirty) { dirty = false; render(); continue; }
      if (!effects.length) break;
    }
  };
  return {
    mount: async () => { render(); await flush(); return tree; },
    flush,
    unmount: () => { for (const fn of cleanups.splice(0)) fn(); },
    get tree() { return tree; },
  };
}

function walk(node, fn) {
  if (Array.isArray(node)) { for (const child of node) walk(child, fn); return; }
  if (!node || typeof node !== "object") return;
  fn(node);
  for (const child of node.children || []) walk(child, fn);
}
function findAll(tree, pred) {
  const out = [];
  walk(tree, (node) => { if (pred(node)) out.push(node); });
  return out;
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (!node || typeof node !== "object") return "";
  return (node.children || []).map(textOf).join("");
}

function baseState(value) {
  return {
    ok: true,
    groups: [{ id: "execution", title: "执行与上下文" }],
    capabilities: {
      demoSwitch: { id: "demoSwitch", group: "execution", title: "演示开关", control: "switch", value, effect: "next-turn", description: "演示" },
      demoNumber: { id: "demoNumber", group: "execution", title: "演示数字", control: "number", value: 3, min: 0, max: 99, effect: "next-turn", advanced: true, description: "演示" },
    },
    summary: ["演示摘要"],
  };
}

test("policy panel shows a retryable error instead of disappearing on first GET failure", async () => {
  const calls = [];
  const apiJson = async (url) => {
    calls.push(url);
    if (url === "/dsh-purge-plus/policy") throw new Error("backend down");
    return { ok: true, mode: "off", sessions: [] };
  };
  const shared = createShared(apiJson);
  const panel = createPanel(shared);
  const tree = await panel.mount();
  assert.ok(calls.includes("/dsh-purge-plus/policy"));
  const buttons = findAll(tree, (n) => n.type === "button");
  assert.ok(buttons.some((b) => textOf(b).includes("重试")), "retry button must render on initial GET failure");
  assert.ok(textOf(tree).includes("运行策略"));
  panel.unmount();
});

test("policy panel posts switch changes, keeps numeric drafts until blur, and broadcasts to another instance", async () => {
  let state = baseState(false);
  const posts = [];
  const apiJson = async (url, opts) => {
    if (url === "/dsh-purge/compaction-guard") return { ok: true, mode: "off", sessions: [] };
    if (url !== "/dsh-purge-plus/policy") return { ok: true };
    if (!opts) return state;
    const body = JSON.parse(opts.body);
    posts.push(body);
    if (body.id === "demoSwitch") state = baseState(body.value);
    if (body.id === "demoNumber") state = { ...baseState(false), capabilities: { ...state.capabilities, demoNumber: { ...state.capabilities.demoNumber, value: body.value } } };
    return { ok: true, changed: [], state };
  };
  const shared = createShared(apiJson);
  const a = createPanel(shared);
  const b = createPanel(shared);
  await a.mount();
  await b.mount();
  assert.ok(textOf(a.tree).includes("下一轮生效"), "next-turn capabilities must not claim immediate effect");
  assert.ok(!textOf(a.tree).includes("立即生效"), "next-turn label must replace the fallback immediate label");
  const checkbox = findAll(a.tree, (n) => n.type === "input" && n.props.type === "checkbox")[0];
  assert.ok(checkbox, "switch control rendered; tree=" + textOf(a.tree));
  checkbox.props.onChange({ target: { checked: true } });
  await a.flush();
  await b.flush();
  assert.deepEqual(posts[0], { id: "demoSwitch", value: true });
  const checkboxB = findAll(b.tree, (n) => n.type === "input" && n.props.type === "checkbox")[0];
  assert.equal(checkboxB.props.checked, true, "second instance receives broadcast state");
  const details = findAll(a.tree, (n) => n.type === "details")[0];
  assert.ok(details, "advanced details rendered");
  const number = findAll(details, (n) => n.type === "input" && n.props.type === "number")[0];
  assert.ok(number, "numeric control rendered");
  number.props.onChange({ target: { value: "12" } });
  await a.flush();
  assert.equal(posts.length, 1, "typing must not POST yet");
  const numberAfter = findAll(a.tree, (n) => n.type === "input" && n.props.type === "number")[0];
  numberAfter.props.onBlur({ target: { value: "12" } });
  await a.flush();
  assert.deepEqual(posts[1], { id: "demoNumber", value: 12 });
  a.unmount();
  b.unmount();
});

test("compaction diagnostics treats per-preset fallback engines as available", async () => {
  for (const [guard, expected] of [
    [{ ok: true, mode: "fallback", fallbackAvailable: false, fallbackPerPreset: true, sessions: [] }, "本地兜底：可用"],
    [{ ok: true, mode: "fallback", fallbackAvailable: false, fallbackPerPreset: false, sessions: [] }, "本地兜底：不可用"],
  ]) {
    const apiJson = async (url) => {
      if (url === "/dsh-purge-plus/policy") return baseState(false);
      if (url === "/dsh-purge/compaction-guard") return guard;
      return { ok: true };
    };
    const shared = createShared(apiJson);
    const panel = createPanel(shared);
    const tree = await panel.mount();
    const text = textOf(tree);
    assert.ok(text.includes(expected), `expected ${expected}; text=${text}`);
    if (guard.fallbackPerPreset) assert.ok(!text.includes("本地兜底：不可用"));
    panel.unmount();
  }
});

test("policy panel auto-adjustment notice uses readable capability titles instead of raw ids", async () => {
  const state = baseState(false);
  const apiJson = async (url, opts) => {
    if (url === "/dsh-purge/compaction-guard") return { ok: true, mode: "off", sessions: [] };
    if (!opts) return state;
    return { ok: true, changed: ["demoNumber"], state };
  };
  const shared = createShared(apiJson);
  const panel = createPanel(shared);
  await panel.mount();
  const checkbox = findAll(panel.tree, (n) => n.type === "input" && n.props.type === "checkbox")[0];
  checkbox.props.onChange({ target: { checked: true } });
  await panel.flush();
  const text = textOf(panel.tree);
  assert.ok(text.includes("已自动调整：演示数字"), `notice should use the capability title; text=${text}`);
  assert.ok(!text.includes("demoNumber"), "notice must not expose the raw capability id");
  panel.unmount();
});
