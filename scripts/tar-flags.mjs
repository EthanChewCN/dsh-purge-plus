// [dsh-purge-plus] tar 的「别把 macOS xattr 写进产物」参数，按 tar 实现的能力选。
//
// 为什么不能硬编码（审计 P1，2026-12-08 在 Linux 上复核）：
//   `--no-mac-metadata` 是 bsdtar(libarchive) 专有选项。GNU tar 不认它，
//   直接 `tar: unrecognized option '--no-mac-metadata'` 退出 2 —— 构建跑完全部
//   锚点与注入，死在最后一步打包上。而这条参数的存在理由是真实的：
//   BSD tar 默认给每个成员写 LIBARCHIVE.xattr.com.apple.provenance，pnpm 的
//   hoisted 链接器会把它落成 AppleDouble 边车（403 个成员的包装完变 787 个文件，
//   本机标识也被写进公开产物）。
//
// 为什么不用 `tar --help` 探测：
//   macOS 自带的 bsdtar 3.5.3 **不把这两个选项列进帮助**（实测
//   `tar --help | grep -- --no-mac-metadata` 退出 1），按帮助判断会把
//   「支持」误判成「不支持」，产物重新长出 AppleDouble。
//   所以这里真打一个空归档去试：认这个选项就 exit 0，不认就非 0。
//   探测只写 os.devNull，不落任何文件。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

/** 该 tar 实现是否接受这个选项。给一个真实成员：GNU tar 对空归档会
    「Cowardly refusing to create an empty archive」退出 2，那会把
    「支持选项」误判成「不支持」。 */
function accepts(flag, probeDir) {
  try {
    execFileSync("tar", [flag, "-cf", os.devNull, "-C", probeDir, "probe"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function acceptsArgs(args, probeDir) {
  try {
    execFileSync("tar", [...args, "-cf", os.devNull, "-C", probeDir, "probe"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

let cached = null;

/** 返回 `tar -c` 可用的 xattr 抑制参数；一个都不支持时返回空数组（不传即是安全默认：
    不写 AppleDouble 的实现本来就不需要这些开关）。 */
export function tarXattrFlags() {
  if (cached) return cached;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plus-tar-probe-"));
  try {
    fs.writeFileSync(path.join(dir, "probe"), "");
    cached = ["--no-xattrs", "--no-mac-metadata"].filter((f) => accepts(f, dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return cached;
}
/* gzip 头里的 MTIME 默认是「压缩那一刻」——同源码两次构建 tgz 字节不同，
   SHA256SUMS 只能证「下载未被改」，证不了「这份包就是这个版本」。
   bsdtar 3.5.3 不认 SOURCE_DATE_EPOCH（实测两次仍不同），但有 `--options gzip:!timestamp`：
   实测 MTIME 归零、exit 0。GNU tar 不认这个选项，所以同样要探测。 */
let cachedGzip = null;
export function tarGzipFlags() {
  if (cachedGzip) return cachedGzip;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plus-tar-gz-"));
  try {
    fs.writeFileSync(path.join(dir, "probe"), "");
    const out = path.join(dir, "probe.tgz");
    try {
      execFileSync("tar", ["--options", "gzip:!timestamp", "-czf", out, "-C", dir, "probe"], { stdio: "ignore" });
      cachedGzip = ["--options", "gzip:!timestamp"];
    } catch {
      cachedGzip = [];
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return cachedGzip;
}

/* 归档头里的 uid/gid/uname/gname 来自构建机与父目录继承的组，不归一就会让
   同源码换目录/用户名重建出不同 tgz（R43-F1）。先试 bsdtar 的空用户名写法，
   再退到 GNU tar 的 numeric-owner；两者都写固定 0/空名。 */
let cachedOwner = null;
export function tarOwnerFlags() {
  if (cachedOwner) return cachedOwner;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plus-tar-owner-"));
  try {
    fs.writeFileSync(path.join(dir, "probe"), "");
    const candidates = [
      ["--uid", "0", "--gid", "0", "--uname", "", "--gname", ""],
      ["--owner=0", "--group=0", "--numeric-owner"],
    ];
    cachedOwner = candidates.find((args) => acceptsArgs(args, dir)) || [];
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return cachedOwner;
}

export function archiveTgz(tgzPath, buildDir, options = {}) {
  return execFileSync("tar", [
    ...tarXattrFlags(), ...tarOwnerFlags(), ...tarGzipFlags(), "-czf", tgzPath, "-C", buildDir, "package",
  ], { stdio: options.stdio || "inherit", env: options.env || process.env });
}
