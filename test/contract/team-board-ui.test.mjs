import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = fs.readFileSync(path.join(ROOT, "overlay", "snippets", "team-board-tab.js"), "utf8");

const h = (type, props, ...children) => ({ type, props: props || {}, children });
let currentHarness = null;
const React = {
  useState(init) { return currentHarness.useState(init); },
  useRef(init) { return currentHarness.useRef(init); },
  useEffect(fn, deps) { return currentHarness.useEffect(fn, deps); },
};
let apiImpl = null;
const api = (req) => apiImpl(req);
const TeamBoardTab = new Function("React", "h", "api", SOURCE + "\nreturn TeamBoardTab;")(React, h, api);

function createPanel(props) {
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
    useRef(init) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = { current: init };
      return hooks[i];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      const prev = hooks[i];
      const changed = !prev || !deps || deps.length !== (prev.deps?.length || 0)
        || deps.some((d, j) => !Object.is(d, prev.deps[j]));
      if (changed) { hooks[i] = { deps }; effects.push(fn); }
    },
  };
  const render = () => { cursor = 0; currentHarness = harness; tree = TeamBoardTab(props); return tree; };
  const flush = async () => {
    for (let n = 0; n < 40; n += 1) {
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
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function board(id) {
  return {
    ok: true,
    session: { id, short: id === "A" ? "会话A" : "会话B", preset: "cordis" },
    mode: { enabled: false, stale_tasks: 0 },
    boards: [
      { id: "A", short: "会话A", preset: "cordis", done: 0, total: 1 },
      { id: "B", short: "会话B", preset: "cordis", done: 0, total: 1 },
    ],
    tasks: [],
    stats: { total: 0, done: 0, in_progress: 0, ready: 0, blocked: 0 },
    clock: { minutes: 5 },
    reports_available: true,
  };
}
function activeSessionCard(tree) {
  const cards = findAll(tree, (n) => n.type === "div" && String(n.props.className || "").includes("rt-card"));
  return cards.map(textOf).find((t) => t.includes("团队模式") && (t.includes("会话A") || t.includes("会话B"))) || "";
}

test("team board mode write cannot overwrite a session selected while it was pending", async () => {
  const calls = [];
  const modeDef = deferred();
  apiImpl = (req) => {
    calls.push(req);
    if (req.op === "teamBoard") return Promise.resolve(board(req.session));
    if (req.op === "teamBoardMode") return modeDef.promise;
    return Promise.resolve({ ok: true });
  };
  const panel = createPanel({ refreshKey: 0, session: "A" });
  await panel.mount();
  assert.match(activeSessionCard(panel.tree), /会话A/);

  const toggle = findAll(panel.tree, (n) => n.type === "button" && textOf(n).includes("开启团队模式"))[0];
  assert.ok(toggle);
  toggle.props.onClick();
  await panel.flush();
  const select = findAll(panel.tree, (n) => n.type === "select")[0];
  select.props.onChange({ target: { value: "B" } });
  await panel.flush();
  assert.match(activeSessionCard(panel.tree), /会话B/);
  const aLoads = calls.filter((c) => c.op === "teamBoard" && c.session === "A").length;

  modeDef.resolve({ ok: true });
  await panel.flush();
  assert.equal(calls.filter((c) => c.op === "teamBoard" && c.session === "A").length, aLoads, "stale mode completion must not reload A");
  assert.match(activeSessionCard(panel.tree), /会话B/);
  panel.unmount();
});

test("team board stall save completion cannot overwrite a session selected while it was pending", async () => {
  const calls = [];
  const saveDef = deferred();
  apiImpl = (req) => {
    calls.push(req);
    if (req.op === "teamBoard") return Promise.resolve(board(req.session));
    if (req.op === "setOrchestratorSettings") return saveDef.promise;
    return Promise.resolve({ ok: true });
  };
  const panel = createPanel({ refreshKey: 0, session: "A" });
  await panel.mount();
  const save = findAll(panel.tree, (n) => n.type === "button" && textOf(n).trim() === "保存")[0];
  assert.ok(save);
  save.props.onClick();
  await panel.flush();
  const select = findAll(panel.tree, (n) => n.type === "select")[0];
  select.props.onChange({ target: { value: "B" } });
  await panel.flush();
  assert.match(activeSessionCard(panel.tree), /会话B/);
  const aLoads = calls.filter((c) => c.op === "teamBoard" && c.session === "A").length;

  saveDef.resolve({ ok: true, enabled: true, clockMinutes: 12 });
  await panel.flush();
  assert.equal(calls.filter((c) => c.op === "teamBoard" && c.session === "A").length, aLoads, "stale stall save must not reload A");
  assert.match(activeSessionCard(panel.tree), /会话B/);
  assert.ok(textOf(panel.tree).includes("已保存：12 分钟"));
  panel.unmount();
});

test("team board stall save handles a missing session without an undefined ref", async () => {
  const calls = [];
  apiImpl = (req) => {
    calls.push(req);
    if (req.op === "teamBoard") return Promise.resolve({ ok: true, session: null, boards: [], tasks: [], stats: { total: 0, done: 0 } });
    if (req.op === "setOrchestratorSettings") return Promise.resolve({ ok: true, enabled: true, clockMinutes: 12 });
    return Promise.resolve({ ok: true });
  };
  const panel = createPanel({ refreshKey: 0, session: "" });
  await panel.mount();
  const save = findAll(panel.tree, (n) => n.type === "button" && textOf(n).trim() === "保存")[0];
  assert.ok(save);
  assert.doesNotThrow(() => save.props.onClick());
  await panel.flush();
  assert.equal(calls.some((c) => c.op === "setOrchestratorSettings"), false);
  assert.ok(textOf(panel.tree).includes("请先选择会话"));
  panel.unmount();
});

test("team board stale stall save response does not overwrite a newer input edit", async () => {
  const saveDef = deferred();
  apiImpl = (req) => {
    if (req.op === "teamBoard") return Promise.resolve(board(req.session));
    if (req.op === "setOrchestratorSettings") return saveDef.promise;
    return Promise.resolve({ ok: true });
  };
  const panel = createPanel({ refreshKey: 0, session: "A" });
  await panel.mount();
  const save = findAll(panel.tree, (n) => n.type === "button" && textOf(n).trim() === "保存")[0];
  save.props.onClick();
  await panel.flush();
  const input = findAll(panel.tree, (n) => n.type === "input" && n.props.type === "number")[0];
  input.props.onChange({ target: { value: "9" } });
  await panel.flush();
  saveDef.resolve({ ok: true, enabled: true, clockMinutes: 5 });
  await panel.flush();
  const inputAfter = findAll(panel.tree, (n) => n.type === "input" && n.props.type === "number")[0];
  assert.equal(inputAfter.props.value, "9");
  assert.ok(!textOf(panel.tree).includes("已保存：5 分钟"));
  panel.unmount();
});

test("stale stall save resolving before the new session load keeps the saved value", async () => {
  const saveDef = deferred();
  const bLoad = deferred();
  apiImpl = (req) => {
    if (req.op === "teamBoard") return req.session === "B" ? bLoad.promise : Promise.resolve(board("A"));
    if (req.op === "setOrchestratorSettings") return saveDef.promise;
    return Promise.resolve({ ok: true });
  };
  const panel = createPanel({ refreshKey: 0, session: "A" });
  await panel.mount();
  const save = findAll(panel.tree, (n) => n.type === "button" && textOf(n).trim() === "保存")[0];
  save.props.onClick();
  await panel.flush();
  const select = findAll(panel.tree, (n) => n.type === "select")[0];
  select.props.onChange({ target: { value: "B" } });
  await panel.flush();

  saveDef.resolve({ ok: true, enabled: true, clockMinutes: 12 });
  await panel.flush();
  assert.equal(findAll(panel.tree, (n) => n.type === "input" && n.props.type === "number")[0].props.value, "12");
  assert.ok(textOf(panel.tree).includes("已保存：12 分钟"));

  bLoad.resolve(board("B"));
  await panel.flush();
  assert.match(activeSessionCard(panel.tree), /会话B/);
  assert.equal(findAll(panel.tree, (n) => n.type === "input" && n.props.type === "number")[0].props.value, "12");
  assert.ok(textOf(panel.tree).includes("已保存：12 分钟"));
  panel.unmount();
});
