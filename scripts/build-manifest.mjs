// [dsh-purge-plus] 构建产物的「完成凭据」与确定性内容摘要（build.mjs / verify.mjs 共用）。
//
// 为什么需要 manifest（R37 P0-1）：
//   旧实现里 verify 只按 `dist/build/package` 目录**存在与否**选产物。构建中途 die()
//   会留下一个「文件齐全、内容半改」的 package：实测 `DSH_PURGE_SYNTAX_SELFTEST=1`
//   让构建 exit 1 之后，`client.js` 里残留 `const __syntax_selftest = ;`，
//   而紧接着跑的回归脚本照样 19 通过 / 0 失败 —— 构建自己判死的产物，门禁全绿。
//
//   现在 build 只有在「全部锚点命中 + 全部注入完成 + 语法闸门通过」之后才写 manifest，
//   verify 必须先读到 manifest、且现场重算的内容摘要与它一致，才认这个产物目录。
//   摘要算的是「排序后的 相对路径 + 文件哈希」，与时间、压缩参数无关；
//   package.json 里的 dsh.generatedAt 从摘要里剔除（否则同一 revision 连跑两次就变）。

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

/** manifest 放在 dist/build/ 下（与 package/ 同级）：构建开始时整个 BUILD 被删，凭据自然作废。 */
export const MANIFEST_NAME = ".manifest.json";

export function manifestPath(buildDir) {
  return path.join(buildDir, MANIFEST_NAME);
}

/**
 * 读文件字节；package.json 里的 `dsh.generatedAt` 是构建时刻，必须从摘要里剔除。
 *
 * 不剔除的后果（实测）：同一个 revision 连跑两次，内容摘要每次都变，
 * 于是 T7 的守卫**永远**报「同名不同内容」—— 守卫一旦常红就没人再看它，
 * 等于没有守卫。摘要要回答的是「代码变了没有」，不是「什么时候构建的」。
 */
export function stableBytes(rel, abs) {
  const buf = fs.readFileSync(abs);
  if (rel !== "package.json") return buf;
  try {
    const parsed = JSON.parse(buf.toString("utf8"));
    /* 构建时刻可能出现在顶层 / dsh / plus 任意一处，全部剔除 */
    for (const holder of [parsed, parsed && parsed.dsh, parsed && parsed.plus]) {
      if (holder && typeof holder === "object") delete holder.generatedAt;
    }
    return Buffer.from(JSON.stringify(parsed, null, 2) + "\n", "utf8");
  } catch {
    return buf;
  }
}

/** 构建产物的确定性内容摘要：排序路径 + 每个文件的 sha256。 */
export function contentDigest(dir) {
  const hash = createHash("sha256");
  const walk = (rel) => {
    const abs = path.join(dir, rel);
    const entries = fs.readdirSync(abs, { withFileTypes: true })
      .map((d) => d.name)
      .sort();
    for (const name of entries) {
      if (name.startsWith("._")) continue; // macOS AppleDouble，不在产物里
      const childRel = rel ? rel + "/" + name : name;
      const childAbs = path.join(dir, childRel);
      if (fs.statSync(childAbs).isDirectory()) walk(childRel);
      else {
        hash.update(childRel + "\0");
        hash.update(createHash("sha256").update(stableBytes(childRel, childAbs)).digest("hex"));
        hash.update("\n");
      }
    }
  };
  walk("");
  return hash.digest("hex");
}

/** 构建最后一步写凭据。只有走到这里，产物才算「完整」。 */
export function writeManifest(buildDir, pkgDir, meta = {}) {
  const doc = {
    _about: "构建完成凭据：只有锚点全部命中、注入全部完成、语法闸门通过之后才会写出。",
    version: meta.version || null,
    revision: meta.revision || null,
    files: meta.files ?? null,
    digest: contentDigest(pkgDir),
    at: new Date().toISOString(),
  };
  fs.writeFileSync(manifestPath(buildDir), JSON.stringify(doc, null, 2) + "\n");
  return doc;
}

/** 读凭据；不存在返回 null（半成品构建、或从没构建过）。 */
export function readManifest(buildDir) {
  const p = manifestPath(buildDir);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}
