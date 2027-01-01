// [dsh-purge-plus] 环境适配页三段式（R35）的回归。
//
// 背景：safe 的环境页分「运行概况 / 配置 / 高级诊断」，我们过去是一整片平铺，
// 而且**没有把配置文件路径显示出来**——出问题时用户不知道该改哪个文件。
// 这一组盯三件事：三个分区标题真的在、诊断段是可折叠的、路径取自
// platformConfigGet().config.path 而不是写死的默认值。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let passed = 0;
let failed = 0;
const check = (cond, label, actual) => {
  if (cond) { passed += 1; console.log("✓", label); }
  else { failed += 1; console.error("✗", label, actual === undefined ? "" : JSON.stringify(actual).slice(0, 300)); }
};

// 仓库里读构建产物，包内直接读根目录的 client.js
const candidates = [path.join(root, "client.js"), path.join(root, "dist", "build", "package", "client.js")];
const clientPath = candidates.find((p) => fs.existsSync(p));
check(Boolean(clientPath), "找到 client.js", candidates);

const src = clientPath ? fs.readFileSync(clientPath, "utf8") : "";
const start = src.indexOf("function EnvTab(props) {");
const nextFn = start >= 0 ? src.indexOf("\n  function ", start + 10) : -1;
const env = start >= 0 && nextFn > start ? src.slice(start, nextFn) : "";
check(env.length > 1000, "切出 EnvTab 组件体", { start, nextFn, len: env.length });

// ── 三个分区标题，按页面顺序 ─────────────────────────────────────
const marks = ["运行概况", "诊断（只读）", "配置与工具"].map((label) => env.indexOf(`className: "rt-section" }, "${label}"`));
check(marks.every((i) => i >= 0), "三个分区标题都在", marks);
check(marks[0] >= 0 && marks[0] < marks[1] && marks[1] < marks[2], "分区顺序为 运行概况 → 诊断 → 配置与工具", marks);

// ── 诊断段：可折叠，且默认收起 ───────────────────────────────────
check(/"details"/.test(env), "诊断段用 details 渲染");
check(/"summary"/.test(env) && env.includes("配置文件与出网"), "有 summary 标题「配置文件与出网」");
check(!/open: true/.test(env), "details 默认收起（没有 open: true）");

// ── 配置文件路径：来自接口，不是写死的默认路径 ───────────────────
check(env.includes("data.config.path"), "路径取自 data.config.path");
check(env.includes("配置文件位置"), "有「配置文件位置」小标题");
check(env.includes("data.config.exists === false"), "区分「文件还不存在」与「已存在」");
check(/break-all" \} \}, data\.config\.path\)/.test(env), "路径行直接渲染 data.config.path（不是写死的默认路径）");

// ── 原有能力没被这次改动挤掉 ─────────────────────────────────────
check(env.includes('api({ op: "platformAssignToolkit"'), "自动分配工具仍接线");
check(env.includes('api({ op: "platformConfigSave"'), "保存仍接线");
check(env.includes("clearEnv: draft.clearEnv"), "保存请求携带 clearEnv 显式清除标记");
check(env.includes("data?.envConfigured?.[k]"), "环境页按 envConfigured 显示已设置状态");
check(env.includes('setEnv(k, "", !draft.clearEnv?.[k])'), "清除按钮只切换 clearEnv 标记");
check(env.includes("data.egress.http_proxy"), "出网四变量仍在诊断段里");
check(env.includes("h2(EnvironmentCheck)"), "环境页仍渲染上游 EnvironmentCheck");
const environmentStart = src.indexOf("function EnvironmentCheck() {");
const environmentEnd = environmentStart >= 0 ? src.indexOf("\n  function EnvTab(", environmentStart) : -1;
const environment = environmentStart >= 0 && environmentEnd > environmentStart ? src.slice(environmentStart, environmentEnd) : "";
check(environment.includes('op: "ordinaryCheck"') && environment.includes('op: "ordinaryInstall"'), "EnvironmentCheck 同时接线只读自检与确认安装");

// ── 1.9.14 复验补丁：更新弹窗键盘焦点不能逃逸 ─────────────────────
check(src.includes('if (e.key !== "Tab") return;'), "VersionBar 弹窗处理 Tab 焦点循环");
check(src.includes("document.activeElement === first") && src.includes("document.activeElement === last"), "VersionBar 弹窗在首尾焦点间循环");

// ── 1.9.14 复验补丁：环境跳过请求失败不能本地放行 ─────────────────
{
  const skipAt = src.indexOf('op: "platformEnvAdaptSkip"');
  const thenStart = skipAt >= 0 ? src.lastIndexOf("redteamApiRequest({ op: \"platformEnvAdaptSkip\", skip: true }).then((r) => {", skipAt) : -1;
  const thenEnd = thenStart >= 0 ? src.indexOf("}).catch(() => {", thenStart) : -1;
  const thenBlock = thenStart >= 0 && thenEnd > thenStart ? src.slice(thenStart, thenEnd + 3) : "";
  check(thenBlock.includes("r.ok === false"), "跳过请求 HTTP 非 2xx 的 {ok:false} 不被当成功");
  check(thenBlock.includes('setStatus({ ok: false, message: r && r.error ? r.error : t("envGate.lead") })'), "跳过请求 HTTP 失败保留错误提示");
  const catchAt = skipAt >= 0 ? src.indexOf("}).catch(() => {", skipAt) : -1;
  const catchEnd = catchAt >= 0 ? src.indexOf("});", catchAt + 10) : -1;
  const catchBlock = catchAt >= 0 && catchEnd > catchAt ? src.slice(catchAt, catchEnd + 3) : "";
  check(catchBlock.includes('setStatus({ ok: false, message: t("envGate.lead") })'), "跳过请求失败保留提示");
  check(!catchBlock.includes("ready: true"), "跳过请求失败不把本地缓存标成 ready");

  const marker = 'redteamApiRequest({ op: "platformEnvAdaptSkip", skip: true }).then((r) => {';
  const bodyStart = src.indexOf(marker);
  const bodyEnd = bodyStart >= 0 ? src.indexOf("}).catch(() => {", bodyStart + marker.length) : -1;
  const body = bodyStart >= 0 && bodyEnd > bodyStart ? src.slice(bodyStart + marker.length, bodyEnd) : "";
  check(body.length > 50, "切出跳过请求的成功/失败处理体");
  if (body.length > 50) {
    const makeHandler = () => {
      const cacheRef = { current: { at: 0, ready: false, skipped: false } };
      const state = { status: null, opened: true, confirm: true, busy: true };
      const fn = new Function("setBusy", "cacheRef", "setStatus", "setOpen", "setConfirmSkip", "t", "return (r) => {" + body + "};")(
        () => { state.busy = false; },
        cacheRef,
        (v) => { state.status = v; },
        (v) => { state.opened = v; },
        (v) => { state.confirm = v; },
        (k) => k,
      );
      return { fn, cacheRef, state };
    };
    const failed = makeHandler();
    failed.fn({ ok: false, error: "disk denied" });
    check(failed.cacheRef.current.ready === false && failed.state.opened === true, "跳过 HTTP {ok:false} 不写 ready、不关闭对话框", { cache: failed.cacheRef.current, state: failed.state });
    check(failed.state.status && failed.state.status.ok === false && failed.state.status.message === "disk denied", "跳过 HTTP 失败显示服务端错误", failed.state.status);
    const success = makeHandler();
    success.fn({ ok: true });
    check(success.cacheRef.current.ready === true && success.cacheRef.current.skipped === true && success.state.opened === false, "跳过成功才写 ready 并关闭对话框", { cache: success.cacheRef.current, state: success.state });

    const catchMarker = "}).catch(() => {";
    const catchStart = src.indexOf(catchMarker, bodyEnd);
    let catchFinish = -1;
    if (catchStart >= 0) {
      let depth = 1;
      for (let i = catchStart + catchMarker.length; i < src.length; i += 1) {
        if (src[i] === "{") depth += 1;
        else if (src[i] === "}") { depth -= 1; if (depth === 0) { catchFinish = i; break; } }
      }
    }
    const catchBody = catchStart >= 0 && catchFinish > catchStart ? src.slice(catchStart + catchMarker.length, catchFinish) : "";
    check(catchBody.length > 20, "切出跳过请求的 catch 处理体");
    if (catchBody.length > 20) {
      const cacheRef = { current: { at: 0, ready: false, skipped: false } };
      const state = { status: null, busy: true };
      const onReject = new Function("setBusy", "setStatus", "t", "return () => {" + catchBody + "};")(
        () => { state.busy = false; },
        (v) => { state.status = v; },
        (k) => k,
      );
      onReject();
      check(cacheRef.current.ready === false && state.status && state.status.ok === false && state.status.message === "envGate.lead", "跳过请求 reject 不写 ready 并显示提示", { cache: cacheRef.current, state });
    }
  }
}

console.log(`${passed} 通过 / ${failed} 失败`);
process.exitCode = failed ? 1 : 0;
