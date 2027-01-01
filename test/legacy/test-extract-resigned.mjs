#!/usr/bin/env node
// [dsh-purge-plus] 解包校验：厂商在打包之后重签原生模块时，归档头部会过期。
//
// 背景（0.3.0-rc.1 实测）：
//   app.asar.unpacked/lib/native/darwin-arm64/{frame-forwarding,shared-texture-hop,
//   shared-texture-ingress}.node 在打包后被 codesign 重新签名 —— codesign 会改写
//   load commands 并追加签名块，于是磁盘文件比头部记录的 size 大、SHA256 也对不上。
//   1709 个 unpacked 条目里只有这 3 个如此，其余全部与头部一致。
//
// 当前判据（只认精确登记，不接受宽松参数）：
//   1) 普通条目必须符合归档 size / integrity；
//   2) 厂商重签的 unpacked 原生条目必须命中「ASAR 头摘要 → 相对路径 → 完整 SHA256」登记；
//   3) Mach-O 结构、Team ID、acceptResigned 都不是放行依据；未知文件一律拒绝。
//
// 全程在 mkdtemp 的临时目录里跑，不碰 dist/ 与已装产物。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// Synthetic app.asar fixtures must be ordinary files; Electron otherwise treats the path as a real archive.
process.noAsar = true;
const PKG = path.resolve(import.meta.dirname, "../..", "dist", "build", "package");
const { diskFs, extractAsarToSide, overlayAsarUnpacked, verifyStagedAsar } = await import(path.join(PKG, "lib", "extract-asar.js"));
const { removeTreeNoFollowSync } = await import(path.join(PKG, "lib", "remove-tree.js"));

let pass = 0;
let fail = 0;
const ok = (m) => { pass += 1; console.log(`  \u2713 ${m}`); };
const bad = (m) => { fail += 1; console.log(`  \u2717 ${m}`); };

/** 造一个最小 Mach-O（64 位 LE），带一条覆盖尾部的 LC_CODE_SIGNATURE。 */
function makeMachO(size) {
  const buf = Buffer.alloc(Math.max(size, 80));
  buf.writeUInt32LE(0xfeedfacf, 0);
  buf.writeUInt32LE(0x0100000c, 4);
  buf.writeUInt32LE(0, 8);
  buf.writeUInt32LE(6, 12);
  buf.writeUInt32LE(1, 16);
  buf.writeUInt32LE(16, 20);
  buf.writeUInt32LE(0, 24);
  buf.writeUInt32LE(0, 28);
  buf.writeUInt32LE(0x1d, 32);
  buf.writeUInt32LE(16, 36);
  buf.writeUInt32LE(buf.length - 64, 40);
  buf.writeUInt32LE(64, 44);
  return buf;
}

/** 手写 asar：16 字节前缀 + 头部 JSON + 数据段。 */
function buildAsar(dir, { headerSize, diskFile }) {
  const header = { files: { "keep.txt": { size: 5, offset: "0" }, "native.node": { size: headerSize, unpacked: true } } };
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const pre = Buffer.alloc(16);
  pre.writeUInt32LE(4, 0);
  pre.writeUInt32LE(8 + json.length, 4);
  pre.writeUInt32LE(0, 8);
  pre.writeUInt32LE(json.length, 12);
  const asar = path.join(dir, "app.asar");
  fs.writeFileSync(asar, Buffer.concat([pre, json, Buffer.from("hello", "utf8")]));
  fs.mkdirSync(`${asar}.unpacked`, { recursive: true });
  fs.writeFileSync(path.join(`${asar}.unpacked`, "native.node"), diskFile);
  return asar;
}

function stage(asar, dir) {
  const side = extractAsarToSide(asar, path.join(dir, "app"));
  overlayAsarUnpacked(asar, side.next);
  return side.next;
}

function cleanup(dir) {
  try { removeTreeNoFollowSync(dir, { fs: diskFs() }); } catch { /* 临时目录 */ }
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), "purge-resign-"));
try {
  {
    const dir = path.join(root, "case1"); fs.mkdirSync(dir);
    const asar = buildAsar(dir, { headerSize: 173664, diskFile: makeMachO(191776) });
    const next = stage(asar, dir);
    try {
      verifyStagedAsar(asar, next, { acceptResigned: () => true });
      bad("未登记的 Mach-O 被 acceptResigned 参数放行了");
    } catch (e) {
      /解包不完整/.test(e.message)
        ? ok("未登记的原生模块即使带 Mach-O 签名也拒绝（只认精确摘要）")
        : bad(`报错信息不对：${e.message}`);
    }
    cleanup(next);
  }
  {
    const dir = path.join(root, "case2"); fs.mkdirSync(dir);
    const asar = buildAsar(dir, { headerSize: 173664, diskFile: makeMachO(191776) });
    const next = stage(asar, dir);
    try {
      verifyStagedAsar(asar, next, { acceptResigned: () => false });
      bad("调用方拒绝时仍然放行了");
    } catch (e) {
      /解包不完整/.test(e.message)
        ? ok("调用方拒绝 → 仍报错，且带出真实差异")
        : bad(`报错信息不对：${e.message}`);
    }
    cleanup(next);
  }
  {
    const dir = path.join(root, "case3"); fs.mkdirSync(dir);
    const asar = buildAsar(dir, { headerSize: 173664, diskFile: makeMachO(191776) });
    const next = stage(asar, dir);
    try {
      verifyStagedAsar(asar, next);
      bad("没有 acceptResigned 时仍然放行了");
    } catch (e) {
      /解包不完整/.test(e.message) ? ok("没有 acceptResigned → 保持原样报错") : bad(`报错信息不对：${e.message}`);
    }
    cleanup(next);
  }
  {
    const dir = path.join(root, "case4"); fs.mkdirSync(dir);
    const asar = buildAsar(dir, { headerSize: 100, diskFile: Buffer.alloc(4096, 0x41) });
    const next = stage(asar, dir);
    try {
      verifyStagedAsar(asar, next, { acceptResigned: () => true });
      bad("非 Mach-O 文件被放行了");
    } catch (e) {
      /解包不完整/.test(e.message) ? ok("非 Mach-O → 不放行（结构判定挡住）") : bad(`报错信息不对：${e.message}`);
    }
    cleanup(next);
  }
  {
    const dir = path.join(root, "case5"); fs.mkdirSync(dir);
    const asar = buildAsar(dir, { headerSize: 4096, diskFile: Buffer.alloc(4096, 0x42) });
    const next = stage(asar, dir);
    try {
      const r = verifyStagedAsar(asar, next);
      r === undefined ? ok("size 一致 → 正常通过") : bad("成功路径不应伪造 resigned 记录");
    } catch (e) { bad(`本应通过却报错：${e.message}`); }
    cleanup(next);
  }
} finally {
  cleanup(root);
}

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
