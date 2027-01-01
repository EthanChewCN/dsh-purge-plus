#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = path.join(ROOT, "dist", "build", "package");
const CLIENT = path.join(PKG, "client.js");
let source = "";
let version = "missing";
try {
  source = fs.readFileSync(CLIENT, "utf8");
  version = JSON.parse(fs.readFileSync(path.join(PKG, "package.json"), "utf8")).version;
} catch { /* report the absent candidate through assertions below */ }

let pass = 0;
const failures = [];
const check = (condition, label) => {
  if (condition) pass += 1;
  else failures.push(label);
};

function sliceFunction(text, name) {
  const at = text.indexOf("function " + name + "(");
  if (at < 0) return null;
  const start = text.slice(0, at).endsWith("async ") ? at - 6 : at;
  const openParen = text.indexOf("(", at);
  let parens = 0;
  let braceAt = -1;
  for (let i = openParen; i < text.length; i += 1) {
    if (text[i] === "(") parens += 1;
    else if (text[i] === ")") {
      parens -= 1;
      if (parens === 0) { braceAt = text.indexOf("{", i + 1); break; }
    }
  }
  if (braceAt < 0) return null;
  let depth = 0;
  for (let i = braceAt; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function sliceCallback(text, name) {
  const marker = "const " + name + " = useCallback(async () => {";
  const at = text.indexOf(marker);
  if (at < 0) return null;
  const start = at + marker.indexOf("async");
  const braceAt = text.indexOf("{", start);
  let depth = 0;
  for (let i = braceAt; i < text.length; i += 1) {
    if (text[i] === "{") depth += 1;
    else if (text[i] === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

const timeoutSource = sliceFunction(source, "redteamApiTimeoutMs");
const requestSource = sliceFunction(source, "redteamApiRequest");
const abortSource = sliceFunction(source, "isAbortError");
const envStatusSource = sliceFunction(source, "fetchEnvAdaptStatus");
const refreshCallbackSource = sliceCallback(source, "refresh");
const apiDeclaration = "const api = (req) => redteamApiRequest(req);";
const directFetchCount = source.split('fetch(apiUrl("/redteam/api"),').length - 1;

check(/^\d+\.\d+\.\d+$/.test(version), "候选版本形如 X.Y.Z（实际：" + version + ")");
check(Boolean(timeoutSource && requestSource && abortSource && envStatusSource && refreshCallbackSource), "实际候选 client.js 含红队请求、环境状态与门禁回调");
check(directFetchCount === 1, "/redteam/api 的 fetch 仅由共享请求 helper 发起（实际：" + directFetchCount + ")");
check(source.includes(apiDeclaration), "演练台 api(req) 委托共享请求 helper");
check(Boolean(envStatusSource && refreshCallbackSource), "环境状态请求和刷新门禁可从实际候选提取执行");
check(source.includes('redteamApiRequest({ op: "platformEnvAdaptSkip", skip: true })'), "跳过环境确认请求委托共享请求 helper");
check(source.includes("const attnApi = (req) => redteamApiRequest(req)"), "常驻 attention badge 委托共享请求 helper");

function makeRuntime(fetchImpl) {
  const timers = [];
  const setTimer = (fn, ms) => {
    const timer = { id: timers.length + 1, fn, ms, cleared: false, fired: false };
    timers.push(timer);
    return timer.id;
  };
  const clearTimer = (id) => {
    const timer = timers.find((item) => item.id === id);
    if (timer) timer.cleared = true;
  };
  const factory = new Function("fetch", "apiUrl", "AbortController", "setTimeout", "clearTimeout",
    [timeoutSource, requestSource, abortSource, envStatusSource, "return { redteamApiTimeoutMs, redteamApiRequest, fetchEnvAdaptStatus };"].join("\n"));
  const helpers = factory(fetchImpl, (url) => "http://fixture" + url, AbortController, setTimer, clearTimer);
  const api = new Function("redteamApiRequest", apiDeclaration + "\nreturn api;")(helpers.redteamApiRequest);
  const cacheRef = { current: { at: 0, ready: false } };
  const requestRef = { current: 0 };
  const refresh = new Function("fetchEnvAdaptStatus", "cacheRef", "setStatus", "request",
    "return (" + refreshCallbackSource + ");")(helpers.fetchEnvAdaptStatus, cacheRef, () => {}, requestRef);
  return { api, fetchEnvAdaptStatus: helpers.fetchEnvAdaptStatus, refresh, cacheRef, requestRef, timeoutFor: helpers.redteamApiTimeoutMs, timers, fire(index = 0) {
    const timer = timers[index];
    if (!timer) throw new Error("timer missing");
    timer.fired = true;
    timer.fn();
  } };
}

function allTimersCleared(runtime) {
  return runtime.timers.length > 0 && runtime.timers.every((timer) => timer.cleared);
}
const abortError = () => Object.assign(new Error("aborted"), { name: "AbortError" });

if (timeoutSource && requestSource && abortSource && source.includes(apiDeclaration)) {
  const request = { op: "intelStatus", engagement: "fixture-1" };
  let captured = null;
  const success = makeRuntime(async (url, init) => {
    captured = { url, init };
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify({ ok: true, value: 7 }) };
  });
  let successResult = null;
  try { successResult = await success.api(request); } catch { /* asserted below */ }
  check(successResult && successResult.value === 7, "成功 JSON 原样解析并返回");
  check(captured && captured.url === "http://fixture/redteam/api" && captured.init.method === "POST" && captured.init.body === JSON.stringify(request), "请求仍发送 POST JSON 到 redteam API");
  check(captured && captured.init.signal instanceof AbortSignal, "请求 fetch 收到 AbortSignal");
  check(captured && captured.init.headers && captured.init.headers["x-purge-action"] === undefined, "普通请求不携带普通依赖安装专用头");
  let installCaptured = null;
  const installRuntime = makeRuntime(async (url, init) => {
    installCaptured = { url, init };
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify({ ok: true, job: { running: true } }) };
  });
  await installRuntime.api({ op: "ordinaryInstall", confirmed: true, ids: ["git"] });
  check(installCaptured && installCaptured.init.headers && installCaptured.init.headers["x-purge-action"] === "ordinaryInstall" && installCaptured.init.headers["content-type"] === "application/json", "ordinaryInstall 请求携带桌面转发所需的动作头与 JSON 类型");
  let manageCaptured = null;
  const manageRuntime = makeRuntime(async (url, init) => {
    manageCaptured = { url, init };
    return { ok: true, status: 200, statusText: "OK", text: async () => JSON.stringify({ ok: true, archived: [] }) };
  });
  await manageRuntime.api({ op: "manageEngagements", action: "list" });
  check(manageCaptured && manageCaptured.init.headers && manageCaptured.init.headers["x-purge-action"] === "manageEngagements" && manageCaptured.init.headers["content-type"] === "application/json", "manageEngagements 请求携带 owner-panel 动作头与 JSON 类型");
  check(allTimersCleared(manageRuntime), "manageEngagements 请求成功后清理 timer");
  check(success.timers[0] && success.timers[0].ms === 20000 && allTimersCleared(success), "普通请求使用 20 秒默认 deadline 且成功后清 timer");

  const httpError = makeRuntime(async () => ({
    ok: false, status: 409, statusText: "Conflict", text: async () => JSON.stringify({ message: "busy", detail: "keep-me" })
  }));
  let httpResult = null;
  try { httpResult = await httpError.api(request); } catch { /* asserted below */ }
  check(httpResult && httpResult.ok === false && httpResult.error === "busy" && httpResult.detail === "keep-me", "非 2xx JSON 保留字段并生成 ok:false/error envelope");
  check(allTimersCleared(httpError), "非 2xx 路径清理 timer");

  const nonJson = makeRuntime(async () => ({ ok: false, status: 502, statusText: "Bad Gateway", text: async () => "<html>proxy error</html>" }));
  let nonJsonResult = null;
  try { nonJsonResult = await nonJson.api(request); } catch { /* asserted below */ }
  check(nonJsonResult && nonJsonResult.ok === false && nonJsonResult.error === "502 non-json: <html>proxy error</html>", "非 JSON 响应保持 status/non-json 错误契约");
  check(allTimersCleared(nonJson), "非 JSON 路径清理 timer");

  const envGate = makeRuntime(async () => ({ ok: false, status: 502, statusText: "Bad Gateway", text: async () => "<html>proxy error</html>" }));
  const envGateResult = await envGate.refresh();
  check(envGateResult && envGateResult.ready === true && envGateResult.unreadable === true && envGate.cacheRef.current.ready === true, "502 非 JSON 环境状态按不可读处理并允许发送");
  check(allTimersCleared(envGate), "环境状态不可读分支清理 timer");

  const envEmptyBodyGate = makeRuntime(async () => ({ ok: false, status: 503, statusText: "Service Unavailable", text: async () => "" }));
  const envEmptyBodyResult = await envEmptyBodyGate.refresh();
  check(envEmptyBodyResult && envEmptyBodyResult.ready === true && envEmptyBodyResult.unreadable === true && envEmptyBodyGate.cacheRef.current.ready === true, "503 空响应体环境状态按不可读处理并允许发送");

  const envMissingRoute = makeRuntime(async () => ({ ok: false, status: 404, statusText: "Not Found", text: async () => "" }));
  const envMissingResult = await envMissingRoute.refresh();
  check(envMissingResult && envMissingResult.unreadable === true && envMissingRoute.cacheRef.current.ready === true, "404 空响应体环境状态按不可读处理并允许发送");

  const envNull = makeRuntime(async () => ({ ok: false, status: 500, statusText: "Internal Server Error", text: async () => "null" }));
  const envNullResult = await envNull.refresh();
  check(envNullResult && envNullResult.unreadable === true && envNull.cacheRef.current.ready === true, "非 2xx JSON null 保持环境不可读语义");

  const envJsonError = makeRuntime(async () => ({ ok: false, status: 502, statusText: "Bad Gateway", text: async () => JSON.stringify({ ok: false, error: "JSON service error" }) }));
  const envJsonResult = await envJsonError.fetchEnvAdaptStatus();
  check(envJsonResult && envJsonResult.ok === false && envJsonResult.error === "JSON service error", "合法 JSON 错误 envelope 不被误判为不可读");

  const envJsonLooksNonJson = makeRuntime(async () => ({ ok: false, status: 500, statusText: "Internal Server Error", text: async () => JSON.stringify({ ok: false, error: "502 non-json: valid JSON error text" }) }));
  const envJsonLooksResult = await envJsonLooksNonJson.refresh();
  check(envJsonLooksResult && envJsonLooksResult.error === "502 non-json: valid JSON error text" && envJsonLooksNonJson.cacheRef.current.ready === false, "合法 JSON 错误不因文案类似 non-json 而放行");

  const envJsonReady = makeRuntime(async () => ({ ok: false, status: 500, statusText: "Internal Server Error", text: async () => JSON.stringify({ ready: true, skipped: true }) }));
  const envJsonReadyResult = await envJsonReady.fetchEnvAdaptStatus();
  check(envJsonReadyResult && envJsonReadyResult.ready === true && envJsonReadyResult.skipped === true && !("ok" in envJsonReadyResult) && !("error" in envJsonReadyResult), "环境状态保留非 2xx 的原始 JSON 字段而不合成错误");

  const envPending = [];
  const envRacing = makeRuntime(() => new Promise(resolve => envPending.push(resolve)));
  const oldRefresh = envRacing.refresh();
  const newRefresh = envRacing.refresh();
  envPending[1]({ ok: true, status: 200, text: async () => JSON.stringify({ ready: true }) });
  await newRefresh;
  envPending[0]({ ok: true, status: 200, text: async () => JSON.stringify({ ready: false }) });
  check(await oldRefresh === undefined && envRacing.cacheRef.current.ready === true, "旧环境请求晚到时不能覆盖新结果");
  check(allTimersCleared(envRacing), "反向并发的两次请求都清理 timer");
  let releaseInvalidated;
  const invalidated = makeRuntime(() => new Promise(resolve => { releaseInvalidated = resolve; }));
  const cachedBefore = invalidated.cacheRef.current;
  const stoppedRefresh = invalidated.refresh();
  invalidated.requestRef.current++;
  releaseInvalidated({ ok: true, status: 200, text: async () => JSON.stringify({ ready: true }) });
  check(await stoppedRefresh === undefined && invalidated.cacheRef.current === cachedBefore, "停用后失效的在途请求不能写回缓存");

  const ordinaryEmptyBody = makeRuntime(async () => ({ ok: false, status: 503, statusText: "Service Unavailable", text: async () => "" }));
  const ordinaryEmptyResult = await ordinaryEmptyBody.api(request);
  check(ordinaryEmptyResult && ordinaryEmptyResult.ok === false && ordinaryEmptyResult.error === "503 Service Unavailable", "普通 API 的空错误响应仍返回 HTTP 错误 envelope");

  let fetchSignal = null;
  const pendingFetch = makeRuntime((_url, init) => {
    fetchSignal = init.signal;
    return new Promise((resolve, reject) => {
      const rejectAbort = () => reject(abortError());
      if (init.signal.aborted) rejectAbort();
      else init.signal.addEventListener("abort", rejectAbort, { once: true });
    });
  });
  const fetchTimedOut = pendingFetch.api(request).then(() => null, (error) => error);
  check(pendingFetch.timers[0] && pendingFetch.timers[0].ms === 20000, "pending fetch 建立默认 deadline");
  pendingFetch.fire();
  const fetchError = await fetchTimedOut;
  check(fetchSignal && fetchSignal.aborted && fetchError && fetchError.message === "timeout", "fetch 阶段超时会 abort 并 reject 为 timeout");
  check(allTimersCleared(pendingFetch), "fetch 超时路径清理 timer");

  let bodyStarted = false;
  let bodySignal = null;
  const pendingBody = makeRuntime((_url, init) => Promise.resolve({
    ok: true, status: 200, statusText: "OK", text: () => {
      bodyStarted = true;
      bodySignal = init.signal;
      return new Promise((resolve, reject) => {
        const rejectAbort = () => reject(abortError());
        if (init.signal.aborted) rejectAbort();
        else init.signal.addEventListener("abort", rejectAbort, { once: true });
      });
    }
  }));
  const bodyTimedOut = pendingBody.api(request).then(() => null, (error) => error);
  await new Promise((resolve) => setImmediate(resolve));
  check(bodyStarted, "真实 helper 已进入 response.text() 等待阶段");
  pendingBody.fire();
  const bodyError = await bodyTimedOut;
  check(bodySignal && bodySignal.aborted && bodyError && bodyError.message === "timeout", "响应体读取超时会 abort 且不被 text catch 吞掉");
  check(allTimersCleared(pendingBody), "响应体超时路径清理 timer");

  const networkFailure = makeRuntime(async () => { throw new Error("network failure"); });
  const networkError = await networkFailure.api(request).then(() => null, (error) => error);
  check(networkError && networkError.message === "network failure" && allTimersCleared(networkFailure), "fetch reject 保留原错误并清理 timer");

  const budget = makeRuntime(async () => ({ ok: true, status: 200, statusText: "OK", text: async () => "{}" }));
  check(budget.timeoutFor({ op: "intelUpdate" }) === 45 * 60 * 1000, "intelUpdate all 保留 45 分钟外层预算");
  check(budget.timeoutFor({ op: "intelUpdate", target: "nuclei" }) === 20 * 60 * 1000, "nuclei git/download/unpack 阶段保留 20 分钟预算");
  check(budget.timeoutFor({ op: "intelUpdate", target: "cve" }) === 10 * 60 * 1000, "CVE 下载后处理保留 10 分钟预算");
  check(budget.timeoutFor({ op: "intelUpdate", target: "kev" }) === 5 * 60 * 1000, "KEV 请求与校验保留 5 分钟预算");
  check(budget.timeoutFor({ op: "version" }) === 90000, "version 给 60 秒 npm view 与 GitHub 兜底留 30 秒余量");
  check(budget.timeoutFor({ op: "updateCheck" }) === 90000, "updateCheck 给 60 秒 npm view 与 GitHub 兜底留 30 秒余量");
  check(budget.timeoutFor({ op: "updateApply" }) === 360000, "updateApply 给 300 秒安装留 60 秒余量");
  check(budget.timeoutFor({ op: "probeSessions", timeoutMs: 6000 }) === 6300000, "probeSessions 将 6 秒作为单目标预算并乘以最多 1000 个目标及 5 分钟余量");
  check(budget.timeoutFor({ op: "probeSessions", timeoutMs: 20000 }) === 20300000, "probeSessions 对服务端 20 秒单目标上限保留最长外层预算");
  check(budget.timeoutFor({ op: "snapshot", timeoutMs: 6000 }) === 20000, "普通请求不把 timeoutMs 请求字段误作 HTTP 整体期限");
}

console.log(`${failures.length ? "✗" : "✓"} test-redteam-api-timeout：${pass} 通过 / ${failures.length} 失败`);
for (const failure of failures) console.error("  ✗ " + failure);
process.exitCode = failures.length ? 1 : 0;
