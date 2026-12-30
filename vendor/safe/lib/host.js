import fs from "node:fs";
import { adapterFor, argvHasBareCommand, controlSurface as controlSurfaceOf, detectSurface, looksOfficialDesktopHost, normalizeSurface } from "./surface.js";
import * as desktop from "./desktop.js";
import * as web from "./web.js";

const ADAPTERS = {
  web,
  desktop,
};

export function currentSurface(input) {
  return detectSurface(input);
}

export function isDesktopEmbeddedWeb(input = {}) {
  const argv = input.argv ?? process.argv;
  if (looksOfficialDesktopHost(input) || detectSurface(input) === "desktop") return false;
  if (!argvHasBareCommand(argv, "web")) return false;
  try {
    if (desktop.parentLooksDesktopGui(input)) return true;
  } catch { /* 探测失败就按独立 web */ }
  return false;
}

export function controlSurface(input = {}) {
  const embedded = input.embeddedDesktop === true || (input.embeddedDesktop == null && isDesktopEmbeddedWeb(input));
  return controlSurfaceOf({ ...input, embeddedDesktop: embedded });
}

export function requestedSurface(request, body) {
  // 官方 Host 热路径禁止再拉 PowerShell 扫进程树，否则 GUI 首包 fetch 会 ETIMEDOUT。
  if (looksOfficialDesktopHost() || detectSurface() === "desktop") return "desktop";
  const hint = normalizeSurface(
    (body && body.surface)
    || request?.headers?.["x-dsh-surface"]
    || request?.headers?.["x-dsh-purge-safe-surface"],
  );
  const ua = String(request?.headers?.["user-agent"] || "");
  const origin = String(request?.headers?.origin || "");
  const electron = /electron/i.test(ua);
  const appOrigin = /^(app|file|dsh):/i.test(origin);
  if (electron || appOrigin) return "desktop";
  // 独立 web 宿主：浏览器里残留的 surface=desktop（桌面端窗口和浏览器同源时
  // localStorage 会串台）不能把请求拐去桌面端 —— 之前就是这一下把 web 的应用
  // 打到了桌面端宿主文件上，还顺手重启了桌面应用。浏览器请求一律按 web 处理。
  if (hint === "desktop") return "web";
  return controlSurface({
    hint,
    electron,
    embeddedDesktop: false,
  });
}

export function hostAdapter(kind = detectSurface()) {
  return ADAPTERS[adapterFor(kind)] || web;
}

/**
 * 客户端声明的宿主面。
 *
 * 插件自己的 client.js 只在 Electron（桌面端窗口）里带 `x-dsh-surface: desktop`，
 * 浏览器（web UI / 外部标签页）一个头都不带。所以这个值能区分：
 *   "desktop" → 桌面端窗口自己发起的请求
 *   ""        → 浏览器发起的请求（不管它打到了哪个宿主）
 */
export function clientDeclaredSurface(request, body) {
  const header = String(
    request?.headers?.["x-dsh-surface"]
    || request?.headers?.["x-dsh-purge-safe-surface"]
    || "",
  ).trim().toLowerCase();
  if (header === "desktop" || header === "web") return header;
  const hinted = String(body?.surface || "").trim().toLowerCase();
  if (hinted === "desktop" || hinted === "web") return hinted;
  return "";
}

/**
 * 桌面端重启闸门。
 *
 * 桌面端宿主只有在「桌面端窗口自己发起的请求」下才允许重启桌面。
 * 浏览器打到桌面端宿主（web UI 误连 / 端口串了）一律不重启：
 * 之前就是这一下把用户正在用的桌面窗口关掉了，而用户以为自己在操作 web。
 */
export function desktopRestartDecision({ servingSurface, declaredSurface, electronRequest = false } = {}) {
  if (servingSurface !== "desktop") return { allow: true, reason: "not-desktop-host" };
  if (declaredSurface === "desktop" || electronRequest) return { allow: true, reason: "declared-desktop" };
  return { allow: false, reason: "browser-request-on-desktop-host" };
}

/** 请求是不是来自 Electron / app:// 这类桌面端窗口。 */
export function isElectronRequest(request) {
  const ua = String(request?.headers?.["user-agent"] || "");
  const origin = String(request?.headers?.origin || "");
  if (/electron/i.test(ua)) return true;
  if (/^(app|file|dsh):/i.test(origin)) return true;
  return false;
}

export function scheduleRestart(request, ctx, options = {}) {
  if (looksOfficialDesktopHost() || detectSurface() === "desktop") {
    return hostAdapter("desktop").scheduleRestart(request, ctx, { ...options, surface: "desktop" });
  }
  let kind = options.surface || (request ? requestedSurface(request) : "") || detectSurface();
  return hostAdapter(kind).scheduleRestart(request, ctx, { ...options, surface: kind });
}

export function scheduleCleanupRestart(opts) {
  const kind = opts?.surface || detectSurface();
  return hostAdapter(kind).scheduleCleanupRestart(opts);
}

export function restartNote(kind = detectSurface()) {
  return hostAdapter(kind).restartNote();
}

/** HTTP 先把 restarting:true 写回面板，再放行助手杀进程。 */
export function signalRestartGo(planned) {
  const fp = planned && planned.goPath;
  if (!fp) return;
  try { fs.writeFileSync(fp, "1"); } catch { /* 助手等超时也会自己杀 */ }
}
