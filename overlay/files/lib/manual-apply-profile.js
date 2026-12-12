// [dsh-purge-plus] 上游 community 1.7.28 新增（lib/manual-apply-profile.js，23 行）。
//
// 为什么需要它：面板的「应用」按钮走 HTTP，命令行走 CLI，工具走模型调用 ——
// 三条路都可能在一个**不是目标宿主**的进程里触发写入。
// 典型场景：Web 进程里点应用，补丁被写进桌面安装目录；宿主下次重载时行为错乱，
// 而界面上一切正常。
//
// 判据（与上游一致，不做增删）：
//   1. 桌面进程 vs Web 目标不一致        → 拒绝
//   2. 调用方不是桌面宿主却要写桌面安装  → 拒绝
//   3. profile 名是 web/tui/headless     → 拒绝
// 三者都不命中时返回空串（放行）。

import { desktopResourcesForHost, resolveProfile } from "./instance.js";
import { detectSurface } from "./surface.js";

// A bundled CLI may run a Web session in an Electron process. Resolve the
// same profile as Maintenance before desktop cleanup, extraction or backup.
export function manualApplyProfileError(state, options = {}) {
  const caller = detectSurface(options);
  const desktop = state.surface === "desktop" || desktopResourcesForHost(state.ai_base);
  if (!desktop && caller !== "desktop") return "";
  if (state.surface === "web" && caller === "desktop")
    return "桌面进程与 Web 目标不一致，已停止应用。请核对宿主入口。";
  if (caller !== "desktop")
    return "当前进程不是桌面宿主，已阻止向桌面安装写入。请在对应的桌面实例中操作。";
  let profile;
  try {
    profile = resolveProfile(state.dsh_home, options);
  } catch (error) {
    return "未能确认桌面应用目标，未写入桌面安装。" + error.message;
  }
  if (/^(web|tui|headless)$/i.test(profile.name))
    return "当前 profile 为 " + profile.name + "，已阻止向桌面安装写入。请核对启动入口和 DSH_PROFILE。";
  return "";
}
