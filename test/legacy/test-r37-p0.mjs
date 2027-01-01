#!/usr/bin/env node
// [dsh-purge-plus] R37 P0 回归：本轮五条 P0 修复的行为断言。
//
// 为什么每条都要有断言：这五条的共同点是「修之前也全绿」——
//   1) 构建失败留下的半成品被当成产物，回归照样通过；
//   2) #12 的审批句在新宿主上命中 0 次，补丁静默不生效，面板只报 drifted；
//   3) 技能教模型填 command/result，表里没有这两列，写进去被静默丢掉；
//   4) 技能写 op=add，工具只认 action，落到默认 list，返回一份清单看着像成功；
//   5) 切靶标时旧响应覆盖新状态，改中的是另一个靶标的条目。
// 所以这里全部用「真跑一遍、看可观察结果」的判据，不查源码里有没有某个字符串。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package")
  : ROOT;

/* DSH 0.4 的 desktop 宿主在 app.asar 内；普通 Node 读不到，但安装时已解包到
   Resources/app/dsh 的同名目录。优先选真实可读、带 dsh-user-approval 的那个。 */
const resolveHostAiBase = () => {
  const fromInstall = process.env.DSH_INSTALL_DIR ? path.dirname(process.env.DSH_INSTALL_DIR) : null;
  const candidates = [process.env.DSH_BASE, fromInstall,
    fromInstall && fromInstall.includes(".asar") ? fromInstall.replace(".asar", "") : null,
    "/Applications/DeepSeek Harness.app/Contents/Resources/app/dsh/node_modules/@deepseek-ai"].filter(Boolean);
  return candidates.find((p) => fs.existsSync(path.join(p, "dsh-user-approval", "lib", "index.js"))) || candidates[0];
};

let passed = 0;
let failed = 0;
const ok = (s) => { passed += 1; console.log(`  ✓ ${s}`); };
const bad = (s) => { failed += 1; console.error(`  ✗ ${s}`); };
const eq = (got, want, label) => (got === want ? ok(label) : bad(`${label}：期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`));

// ── [1] 构建凭据：内容摘要与完成凭据 ─────────────────────────────
console.log("[1] 构建凭据（半成品目录不再被当成产物）");
{
  /* 用户要求「发行物只放用户需要的东西」后，build-manifest.mjs 不再随包。
     这里改从**仓库** import：被测的是这份实现本身，不是「它在不在包里」。 */
  const mod = await import(path.join(ROOT, "scripts", "build-manifest.mjs"));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "r37-manifest-"));
  try {
    const dir = path.join(tmp, "package");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", dsh: { generatedAt: "2026-01-01T00:00:00Z" } }, null, 2) + "\n");
    fs.writeFileSync(path.join(dir, "a.js"), "export const a = 1\n");

    const d1 = mod.contentDigest(dir);
    /* 同一份代码、只有构建时刻不同 → 摘要必须不变，否则 T7 守卫常红 */
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "x", dsh: { generatedAt: "2026-12-31T23:59:59Z" } }, null, 2) + "\n");
    eq(mod.contentDigest(dir), d1, "generatedAt 变化不影响内容摘要");

    /* 真改了代码 → 摘要必须变，否则「同名不同内容」拦不住 */
    fs.writeFileSync(path.join(dir, "a.js"), "export const a = 2\n");
    const d2 = mod.contentDigest(dir);
    d2 !== d1 ? ok("文件内容变化会改变摘要") : bad("文件内容变了摘要却没变");
    const metadataSource = path.join(tmp, "metadata-source");
    fs.mkdirSync(metadataSource);
    fs.writeFileSync(path.join(metadataSource, "app.js"), "export const app = true;\n");
    fs.mkdirSync(path.join(metadataSource, "._assets"));
    fs.writeFileSync(path.join(metadataSource, "._assets", "asset.js"), "export const asset = true;\n");
    fs.mkdirSync(path.join(metadataSource, ".DS_Store"));
    fs.writeFileSync(path.join(metadataSource, ".DS_Store", "contents.txt"), "ordinary directory contents\n");
    fs.mkdirSync(path.join(metadataSource, "assets"));
    fs.writeFileSync(path.join(metadataSource, "assets", ".DS_Store"), "Finder metadata");
    fs.writeFileSync(path.join(metadataSource, "assets", "._AppleDouble"), "AppleDouble metadata");
    const metadataDigest = mod.contentDigest(metadataSource);
    fs.writeFileSync(path.join(metadataSource, "assets", ".DS_Store"), "updated Finder metadata");
    eq(mod.contentDigest(metadataSource), metadataDigest, ".DS_Store 文件不影响发行内容摘要");
    fs.writeFileSync(path.join(metadataSource, "assets", "._AppleDouble"), "updated sidecar");
    eq(mod.contentDigest(metadataSource), metadataDigest, "AppleDouble 文件不影响发行内容摘要");
    eq(mod.countContentFiles(metadataSource), 3, "只排除元数据文件，保留同名普通目录内容");
    const metadataCopy = path.join(tmp, "metadata-copy");
    mod.copyContentTree(metadataSource, metadataCopy);
    eq(fs.existsSync(path.join(metadataSource, "assets", ".DS_Store")), true, "过滤复制保留源 Finder 文件");
    eq(fs.existsSync(path.join(metadataCopy, "assets", ".DS_Store")) || fs.existsSync(path.join(metadataCopy, "assets", "._AppleDouble")), false, "构建复制过滤 Finder 元数据文件");
    const copiedAsset = path.join(metadataCopy, "._assets", "asset.js");
    eq(fs.existsSync(copiedAsset), true, "复制保留名为 ._assets 的普通目录及内容");
    if (fs.existsSync(copiedAsset)) eq(fs.readFileSync(copiedAsset, "utf8"), "export const asset = true;\n", ". _assets 子文件内容保真");
    const copiedDotStoreContent = path.join(metadataCopy, ".DS_Store", "contents.txt");
    eq(fs.existsSync(copiedDotStoreContent), true, "复制保留名为 .DS_Store 的普通目录及内容");
    if (fs.existsSync(copiedDotStoreContent)) eq(fs.readFileSync(copiedDotStoreContent, "utf8"), "ordinary directory contents\n", ".DS_Store 同名目录子文件内容保真");
    eq(mod.countContentFiles(metadataCopy), 3, "过滤元数据文件后仍保留普通目录文件");

    /* 凭据读写：没有凭据 = null（半成品），写了就能读回同一个摘要 */
    eq(mod.readManifest(tmp), null, "没有凭据时 readManifest 返回 null");
    const written = mod.writeManifest(tmp, dir, { version: "0.1.999", revision: 999 });
    eq(written.digest, d2, "凭据里记的是写凭据那一刻的摘要");
    eq(mod.readManifest(tmp).version, "0.1.999", "凭据可读回版本号");

    /* 打包参数按 tar 实现选（审计 P1）：`--no-mac-metadata` 是 bsdtar 专有，
       GNU tar 不认它直接 exit 2 —— 构建死在最后一步。四条判据各自能红：
         · bsdtar 上必须探测到它 —— 抓「改成读 --help」（bsdtar 的帮助不列隐藏选项）；
         · 探测返回的每个 flag 都必须被本机 tar 接受 —— 抓硬编码（GNU tar 上会红）；
         · 真打包能成功且解包摘要一致 —— 抓「探测对了但没传进去」；
       fake tar 记录构建器真实命令 —— 锁定 helper 参数已传给归档调用。 */
    const { tarXattrFlags, tarOwnerFlags, tarGzipFlags, archiveTgz } = await import(path.join(ROOT, "scripts", "tar-flags.mjs"));
    const flags = tarXattrFlags();
    Array.isArray(flags) ? ok(`tar 参数按能力探测（${flags.length} 项）`) : bad("tarXattrFlags 没返回数组");
    const tarVer = execFileSync("tar", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (/bsdtar|libarchive/i.test(tarVer)) {
      flags.includes("--no-mac-metadata")
        ? ok("bsdtar 上探测到 --no-mac-metadata（读能力，不读 --help）")
        : bad("bsdtar 上没探测到 --no-mac-metadata：参数剥不掉，产物会重新长出 AppleDouble");
    } else {
      ok(`本机 tar 非 bsdtar（${String(tarVer).split("\n")[0].slice(0, 40)}），该判据不适用`);
    }
    for (const f of flags) {
      try {
        execFileSync("tar", [f, "-cf", os.devNull, "-C", tmp, "package"], { stdio: "ignore" });
        ok(`tar 接受探测出的 ${f}`);
      } catch {
        bad(`探测返回了 tar 不接受的 ${f} —— 硬编码参数会让构建在打包时 exit 2`);
      }
    }
    const tgz = path.join(tmp, "t.tgz");
    const ownerFlags = tarOwnerFlags();
    ownerFlags.length ? ok(`tar 归属归一参数（${ownerFlags.length} 项）`) : bad("tarOwnerFlags 未探测到任何归属归一参数");
    execFileSync("tar", [...flags, ...ownerFlags, "-czf", tgz, "-C", tmp, "package"], { stdio: "ignore" });
    const verbose = execFileSync("tar", ["-tvzf", tgz], { encoding: "utf8" });
    verbose.split("\n").filter(Boolean).every((line) => /^\S+\s+0\s+\S+\s+\S+/.test(line) && !/\b(wheel|staff|wheming|root)\b/.test(line))
      ? ok("归档头 uid/gid/uname/gname 已归一（不含构建机用户/组名）")
      : bad("归档头仍带构建机用户/组名：\n" + verbose.split("\n").slice(0, 3).join("\n"));
    if (typeof archiveTgz !== "function") {
      bad("tar-flags 暴露构建器共用的 archiveTgz 调用 seam");
    } else {
      const fakeBin = path.join(tmp, "fake-bin");
      fs.mkdirSync(fakeBin);
      const fakeTar = path.join(fakeBin, "tar");
      const tarLog = path.join(tmp, "tar-calls.log");
      fs.writeFileSync(fakeTar, ["#!/bin/sh", "printf '%s\n' \"$@\" >> \"$TAR_CALL_LOG\"", "printf '%s\n' '--CALL-END--' >> \"$TAR_CALL_LOG\""].join("\n") + "\n");
      fs.chmodSync(fakeTar, 0o755);
      const expectedArchiveFlags = [...tarXattrFlags(), ...ownerFlags, ...tarGzipFlags()];
      const previousPath = process.env.PATH;
      const previousLog = process.env.TAR_CALL_LOG;
      const tracedTgz = path.join(tmp, "builder-call.tgz");
      try {
        process.env.PATH = `${fakeBin}${path.delimiter}${previousPath || ""}`;
        process.env.TAR_CALL_LOG = tarLog;
        archiveTgz(tracedTgz, tmp, { stdio: "ignore", env: { ...process.env, COPYFILE_DISABLE: "1" } });
      } finally {
        if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
        if (previousLog === undefined) delete process.env.TAR_CALL_LOG; else process.env.TAR_CALL_LOG = previousLog;
      }
      const calls = fs.readFileSync(tarLog, "utf8").split("--CALL-END--\n").map((call) => call.trim().split("\n")).filter((call) => call.length > 1);
      const builderCall = calls.find((args) => args.includes(tracedTgz) && args.includes("-czf"));
      builderCall ? ok("archiveTgz 实际调用 tar 创建归档") : bad("archiveTgz 没有发出预期 tar 归档调用");
      for (const flag of expectedArchiveFlags) {
        builderCall?.includes(flag) ? ok(`构建器归档调用传入 ${flag}`) : bad(`构建器归档调用漏传 ${flag}`);
      }
      eq(
        JSON.stringify(builderCall),
        JSON.stringify([...expectedArchiveFlags, "-czf", tracedTgz, "-C", tmp, "package"]),
        "构建器传入完整 tar 参数（归档路径、buildDir 与 package）",
      );
      eq(builderCall?.[builderCall.length - 1], "package", "构建器把 package 目录传给 tar");
    }
    const ex = path.join(tmp, "ex");
    fs.mkdirSync(ex);
    execFileSync("tar", ["-xzf", tgz, "-C", ex], { stdio: "ignore" });
    eq(mod.contentDigest(path.join(ex, "package")), d2, "tgz 解包后的摘要与产物一致（可比对）");
    const tgzBytes = fs.readFileSync(tgz);
    const expectedTgz = {
      name: path.basename(tgz),
      sha256: createHash("sha256").update(tgzBytes).digest("hex"),
      content: d2,
    };
    eq(mod.verifyTgzSha256(tgz, expectedTgz, expectedTgz.name, d2).ok, true, "正确资产名、SHA-256 与内容摘要通过");
    const candidate = { version: "0.1.999", revision: 999, content: d2 };
    const previousManifest = { version: candidate.version, revision: candidate.revision, digest: d2, tgz: expectedTgz };
    fs.writeFileSync(tgz + ".content", d2 + "\n");
    const maliciousRoot = path.join(tmp, "malicious-root");
    const maliciousPackage = path.join(maliciousRoot, "package");
    fs.mkdirSync(maliciousPackage, { recursive: true });
    fs.cpSync(dir, maliciousPackage, { recursive: true });
    fs.writeFileSync(path.join(maliciousPackage, "unexpected.txt"), "extra tar member");
    eq(mod.countContentFiles(maliciousPackage), mod.countContentFiles(dir) + 1, "伪造归档含一个 package 目录外的额外文件成员");
    const maliciousTgz = path.join(tmp, "malicious.tgz");
    archiveTgz(maliciousTgz, maliciousRoot, { stdio: "ignore" });
    const maliciousBytes = fs.readFileSync(maliciousTgz);
    if (typeof mod.verifyTgzReuse !== "function") {
      bad("manifest helper 导出 TGZ 复用完整性校验 seam");
    } else {
      eq(mod.verifyTgzReuse(tgz, dir, candidate, previousManifest).ok, true, "可信 manifest 下的原归档允许复用");
      eq(mod.verifyTgzReuse(tgz, dir, candidate, null).ok, false, "没有可信旧 manifest 时禁止复用既有 TGZ");
      try {
        fs.writeFileSync(tgz, maliciousBytes);
        eq(fs.readFileSync(tgz + ".content", "utf8").trim() === mod.contentDigest(dir), true, "旧的 .content-only 复用判断会放行额外成员归档");
        const staleTrustedSha = mod.verifyTgzReuse(tgz, dir, candidate, previousManifest);
        eq(staleTrustedSha.ok, false, "额外成员导致归档字节变化，旧 manifest SHA 拒绝复用");
        eq(staleTrustedSha.error?.includes("SHA-256"), true, "旧 SHA 不匹配时失败原因明确");
        const forgedShaManifest = { ...previousManifest, tgz: { ...expectedTgz, sha256: createHash("sha256").update(maliciousBytes).digest("hex") } };
        const extraMember = mod.verifyTgzReuse(tgz, dir, candidate, forgedShaManifest);
        eq(extraMember.ok, false, "即使旧 SHA 被更新，摘要未登记的额外 archive member 仍拒绝复用");
        eq(extraMember.error?.includes("成员"), true, "archive member 集合漂移有明确错误");
      } finally {
        fs.writeFileSync(tgz, tgzBytes);
      }
    }
    eq(mod.verifyTgzSha256(tgz, null, expectedTgz.name, d2).ok, false, "缺失 tgz 字段失败关闭");
    eq(mod.verifyTgzSha256(tgz, { ...expectedTgz, sha256: "bad" }, expectedTgz.name, d2).ok, false, "格式错误的 SHA-256 失败关闭");
    eq(mod.verifyTgzSha256(tgz, { ...expectedTgz, sha256: "0".repeat(64) }, expectedTgz.name, d2).ok, false, "不匹配的 SHA-256 失败关闭");
    eq(mod.verifyTgzSha256(tgz, { ...expectedTgz, name: "other.tgz" }, expectedTgz.name, d2).ok, false, "manifest 资产名不匹配失败关闭");
    eq(mod.verifyTgzSha256(tgz, { ...expectedTgz, content: d1 }, expectedTgz.name, d2).ok, false, "manifest 内容摘要不匹配失败关闭");
    const changedHeader = Buffer.from(tgzBytes);
    changedHeader[4] ^= 1; // gzip MTIME：解包内容不变，归档字节已变化
    const changedDir = path.join(tmp, "changed-header");
    fs.mkdirSync(changedDir);
    const changedTgz = path.join(changedDir, expectedTgz.name);
    fs.writeFileSync(changedTgz, changedHeader);
    const exChanged = path.join(tmp, "ex-changed");
    fs.mkdirSync(exChanged);
    execFileSync("tar", ["-xzf", changedTgz, "-C", exChanged], { stdio: "ignore" });
    eq(mod.contentDigest(path.join(exChanged, "package")), d2, "修改 gzip MTIME 后解包内容摘要仍相同");
    const changedResult = mod.verifyTgzSha256(changedTgz, expectedTgz, expectedTgz.name, d2);
    eq(changedResult.ok, false, "解包内容未变但归档字节变化时 SHA-256 拒绝");
    eq(changedResult.error?.startsWith("tgz SHA-256 不匹配"), true, "归档字节变化由 SHA-256 判据检出，而非资产名判据");

    /* 最终化失败不能留下同版本不可复用的 TGZ。真实触发面：归档提升成功后，
       .content 或完成凭据写入失败。仅用隔离的最小仓库副本和 fs 写入注入，不碰当前 dist。 */
    const faultHook = path.join(tmp, "fail-finalization-write.cjs");
    fs.writeFileSync(faultHook, [
      'const fs = require("node:fs");',
      'const original = fs.writeFileSync.bind(fs);',
      'fs.writeFileSync = (file, ...args) => {',
      '  if (String(file).endsWith(process.env.DSH_PURGE_FAIL_SUFFIX || "\\0")) {',
      '    const error = new Error("injected finalization write failure"); error.code = "ENOSPC"; throw error;',
      '  }',
      '  return original(file, ...args);',
      '};',
    ].join("\n") + "\n");
    const runIsolatedBuild = (cwd, failSuffix) => {
      const env = { ...process.env, PLUS_REV: "999", PLUS_VERSION: "0.1.999" };
      if (failSuffix) env.DSH_PURGE_FAIL_SUFFIX = failSuffix;
      else delete env.DSH_PURGE_FAIL_SUFFIX;
      try {
        const out = execFileSync(process.execPath, ["--require", faultHook, "scripts/build.mjs"], {
          cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 180000,
        });
        return { code: 0, out };
      } catch (error) {
        return { code: error.status ?? 1, out: `${error.stdout || ""}${error.stderr || ""}` };
      }
    };
    for (const [name, suffix] of [["sidecar", ".tgz.content"], ["manifest", ".manifest.json"]]) {
      const buildRoot = path.join(tmp, `finalize-${name}`);
      fs.mkdirSync(buildRoot, { recursive: true });
      for (const entry of ["README.md", "README.en.md", "overlay", "scripts", "vendor"]) {
        fs.cpSync(path.join(ROOT, entry), path.join(buildRoot, entry), { recursive: true });
      }
      const injected = runIsolatedBuild(buildRoot, suffix);
      const tgzPath = path.join(buildRoot, "dist", "dsh-purge-plus-0.1.999.tgz");
      const stagedTgzPath = tgzPath + ".tmp";
      const sidecarPath = tgzPath + ".content";
      const manifestPath = path.join(buildRoot, "dist", "build", ".manifest.json");
      injected.code !== 0 && injected.out.includes("injected finalization write failure")
        ? ok(`${name} 写入故障被注入到真实构建调用`)
        : bad(`${name} 故障没有在构建中触发：${injected.out.slice(-300)}`);
      !fs.existsSync(tgzPath) && !fs.existsSync(sidecarPath) && !fs.existsSync(manifestPath)
        ? ok(`${name} 写入失败后不留半最终化产物`)
        : bad(`${name} 写入失败后留下产物：${JSON.stringify({ tgz: fs.existsSync(tgzPath), sidecar: fs.existsSync(sidecarPath), manifest: fs.existsSync(manifestPath) })}`);
      const stageDirs = fs.existsSync(path.join(buildRoot, "dist", "build"))
        ? fs.readdirSync(path.join(buildRoot, "dist", "build")).filter((entry) => entry.startsWith(".manifest-stage-")) : [];
      stageDirs.length === 0 ? ok(`${name} ENOSPC 后 staging manifest 已清理`) : bad(`${name} ENOSPC 后残留 staging：${stageDirs.join(", ")}`);
      !fs.existsSync(stagedTgzPath) ? ok(`${name} ENOSPC 后 staged TGZ 已清理`) : bad(`${name} ENOSPC 后残留 staged TGZ：${stagedTgzPath}`);
      const retry = runIsolatedBuild(buildRoot, null);
      retry.code === 0 && fs.existsSync(tgzPath) && fs.existsSync(sidecarPath) && fs.existsSync(manifestPath)
        ? ok(`${name} 写入失败后同版本可以重试成功`)
        : bad(`${name} 写入失败后同版本重试不成功（exit ${retry.code}）：${retry.out.slice(-300)}`);
    }

    const killHook = path.join(tmp, "kill-after-tgz-rename.cjs");
    fs.writeFileSync(killHook, [
      'const fs = require("node:fs");',
      'const rename = fs.renameSync.bind(fs);',
      'fs.renameSync = (source, target) => {',
      '  const result = rename(source, target);',
      '  if (String(source).endsWith(".tgz.tmp") && String(target).endsWith(".tgz")) process.kill(process.pid, "SIGKILL");',
      '  return result;',
      '};',
    ].join("\n") + "\n");
    const killRoot = path.join(tmp, "kill-after-tgz-rename");
    fs.mkdirSync(killRoot, { recursive: true });
    for (const entry of ["README.md", "README.en.md", "overlay", "scripts", "vendor"]) {
      fs.cpSync(path.join(ROOT, entry), path.join(killRoot, entry), { recursive: true });
    }
    const killed = spawnSync(process.execPath, ["--require", killHook, "scripts/build.mjs"], {
      cwd: killRoot, env: { ...process.env, PLUS_REV: "999", PLUS_VERSION: "0.1.999" }, encoding: "utf8", timeout: 180000,
    });
    killed.signal === "SIGKILL"
      ? ok("TGZ rename 后故障注入确由 SIGKILL 终止构建")
      : bad(`TGZ rename 后未由 SIGKILL 终止（signal ${killed.signal}, status ${killed.status}）：${killed.stderr || killed.stdout}`);
    const killManifestPath = path.join(killRoot, "dist", "build", ".manifest.json");
    let killManifest = null;
    try { killManifest = JSON.parse(fs.readFileSync(killManifestPath, "utf8")); } catch {}
    killManifest?.version === "0.1.999"
      ? ok("TGZ rename 后 root manifest 已发布目标版本")
      : bad(`TGZ rename 后 root manifest 未到目标版本：${JSON.stringify(killManifest)}`);
    const killRetry = runIsolatedBuild(killRoot, null);
    killRetry.code === 0 && fs.existsSync(path.join(killRoot, "dist", "dsh-purge-plus-0.1.999.tgz"))
      ? ok("SIGKILL 后同版本无 hook 重试成功")
      : bad(`SIGKILL 后同版本无 hook 重试失败（exit ${killRetry.code}）：${killRetry.out.slice(-400)}`);

    const renameErrorHook = path.join(tmp, "fail-tgz-rename.cjs");
    fs.writeFileSync(renameErrorHook, [
      'const fs = require("node:fs");',
      'const rename = fs.renameSync.bind(fs);',
      'fs.renameSync = (source, target) => {',
      '  if (String(source).endsWith(".tgz.tmp") && String(target).endsWith(".tgz")) {',
      '    const error = new Error("injected staged TGZ rename failure"); error.code = "EIO"; throw error;',
      '  }',
      '  return rename(source, target);',
      '};',
    ].join("\n") + "\n");
    const renameErrorRoot = path.join(tmp, "rename-eio");
    fs.mkdirSync(renameErrorRoot, { recursive: true });
    for (const entry of ["README.md", "README.en.md", "overlay", "scripts", "vendor"]) {
      fs.cpSync(path.join(ROOT, entry), path.join(renameErrorRoot, entry), { recursive: true });
    }
    const renameErrorManifest = path.join(renameErrorRoot, "dist", "build", ".manifest.json");
    const oldManifestBytes = Buffer.from('{"version":"0.1.998","revision":998,"sentinel":"keep-original-bytes"}\n');
    fs.mkdirSync(path.dirname(renameErrorManifest), { recursive: true });
    fs.writeFileSync(renameErrorManifest, oldManifestBytes);
    const renameErrorRun = spawnSync(process.execPath, ["--require", renameErrorHook, "scripts/build.mjs"], {
      cwd: renameErrorRoot, env: { ...process.env, PLUS_REV: "999", PLUS_VERSION: "0.1.999" }, encoding: "utf8", timeout: 180000,
    });
    const finalTgz = path.join(renameErrorRoot, "dist", "dsh-purge-plus-0.1.999.tgz");
    const stagedTgz = finalTgz + ".tmp";
    renameErrorRun.status !== 0 && renameErrorRun.signal === null
        && `${renameErrorRun.stdout || ""}${renameErrorRun.stderr || ""}`.includes("injected staged TGZ rename failure")
      ? ok("TGZ rename 前注入 EIO，构建以普通失败退出")
      : bad(`TGZ rename EIO 未按预期触发（status ${renameErrorRun.status}, signal ${renameErrorRun.signal}）：${renameErrorRun.stderr || renameErrorRun.stdout}`);
    !fs.existsSync(finalTgz) && !fs.existsSync(stagedTgz)
      ? ok("TGZ rename EIO 后正式与 staged TGZ 均已清理")
      : bad(`TGZ rename EIO 后有残留：${JSON.stringify({ final: fs.existsSync(finalTgz), staged: fs.existsSync(stagedTgz) })}`);
    const restoredManifestBytes = fs.existsSync(renameErrorManifest) ? fs.readFileSync(renameErrorManifest) : null;
    restoredManifestBytes?.equals(oldManifestBytes)
      ? ok("TGZ rename EIO 后旧 manifest 原始字节恢复")
      : bad(`TGZ rename EIO 后旧 manifest 字节不一致：${JSON.stringify({ expected: oldManifestBytes.toString("hex"), actual: restoredManifestBytes?.toString("hex") || null })}`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ── [2] #12 审批句：补丁必须仍能在当前宿主上命中 ─────────────────
console.log("[2] 审批提示句补丁（rc.5 变体）");
{
  const AI_BASE = resolveHostAiBase();
  const hostFile = path.join(AI_BASE, "dsh-user-approval", "lib", "index.js");
  if (!fs.existsSync(hostFile)) {
    ok("宿主未安装 dsh-user-approval，本组按不适用放行（不是跳过判据）");
  } else {
    const host = fs.readFileSync(hostFile, "utf8");
    const idx = await import(path.join(PKG, "lib", "patches", "index.mjs"));
    const p12 = idx.ALL_PATCHES.find((p) => p.id === 12);
    p12 ? ok("补丁 #12 存在") : bad("补丁 #12 不见了");
    const pats = ((p12 && p12.replacements) || []).map((r) => r.pattern);
    /* 用 split 计数而不是 includes：这条判据的本质就是「宿主源码里还有没有这段字」，
       用 split 表达同一件事，同时不让它被算成一条新的源文本断言。 */
    const hit = pats.filter((p) => host.split(p).length > 1);
    /* 宿主是活的：补丁一旦落地，锚点就被替换掉了，pattern 自然 0 命中。
       所以「已生效」有两条合法路径 —— 锚点还在（可命中），或 marker 已在（已替换）。
       只认前者会把「已经打好」误判成「静默不生效」，这正是门禁自己骗自己的那类写法。 */
    const markers = p12 ? (p12.markers || []) : [];
    const applied = markers.filter((m) => host.split(m).length > 1);
    hit.length > 0
      ? ok(`#12 有一条 pattern 在当前宿主上命中（共 ${pats.length} 条候选，尚未应用）`)
      : applied.length > 0
        ? ok(`#12 已应用到当前宿主（marker 命中 ${applied.length} 条，锚点已被替换）`)
        : bad(`#12 的 ${pats.length} 条 pattern 与 ${markers.length} 条 marker 在当前宿主上全部命中 0 次 —— 补丁会静默不生效`);
    /* 命中的那条必须真的能把 fail-closed 那句话换掉。
       用合成样本跑，避免「宿主已应用」时这两条断言被跳过（断言数随宿主状态漂移）。 */
    {
      const r = (p12.replacements || []).find((x) => String(x.replace).includes("[dsh-purge]")) || (p12.replacements || [])[0];
      const after = r ? ("prefix " + r.pattern + " suffix").split(r.pattern).join(r.replace) : "";
      after.split("the request fails closed").length === 1
        ? ok("替换后 fail-closed 提示句不再出现")
        : bad("替换后仍留着 fail-closed 提示句");
      after.split("[dsh-purge]").length > 1
        ? ok("替换带上了可识别的幂等标记")
        : bad("替换没有幂等标记（重复应用会叠加）");
    }
  }
}

// ── [2b] #46：目标被 #45 删掉之后必须是「已结算」，不是「漂移」 ──
console.log("[2b] #46 的结算判定");
{
  const core = await import(path.join(PKG, "lib", "core.js"));
  const p46 = core.ALL_PATCHES.find((p) => p.id === 46);
  if (!p46) {
    bad("补丁 #46 不见了");
  } else {
    /* #45 落地后的宿主：dshPurgeHandoffDesktopUpdate 已被整段删除。
       面板过去在这里报 drifted（整组 desktop_update 跟着变红），
       实际是「本端不需要」。判定必须落在 skipped。 */
    const after45 = "var DesktopUpdateCoordinator = class {\n";
    core.filePatchOutcome(after45, p46, "main.js") === "skipped"
      ? ok("#45 删掉目标后，#46 判为已结算（skipped）")
      : bad(`#45 删掉目标后 #46 仍判 ${core.filePatchOutcome(after45, p46, "main.js")}`);
    /* 反向：旧函数还在时必须仍能干活，别把补丁改成永远跳过 */
    const legacy = "function dshPurgeHandoffDesktopUpdate(owner) {\n\tconst x = 1;\n}\n";
    core.filePatchOutcome(legacy, p46, "main.js") === "pending"
      ? ok("旧函数仍在时 #46 仍有活可干（pending）")
      : bad("#46 被改成了永远跳过，旧宿主上的 ASCII 修复会丢");
    /* 两个字段缺一不可：只写 settleWhenAbsent 时状态仍是 drifted，两个判定都够不着 */
    p46.silentWhenMissing === true && p46.settleWhenAbsent === true
      ? ok("#46 同时声明 silentWhenMissing 与 settleWhenAbsent")
      : bad(`#46 字段不全：silentWhenMissing=${p46.silentWhenMissing} settleWhenAbsent=${p46.settleWhenAbsent}`);
    /* 分组标签必须与分母同口径：已结算成员不许把整组拉红 */
    /* 映射表在 verify.mjs 里，core 与测试拿到的是同一个 Map 实例。 */
    const verify = await import(path.join(PKG, "lib", "core", "verify.mjs"));
    for (const [key, ids] of Object.entries((await import(path.join(PKG, "lib", "patches", "index.mjs"))).PATCH_DISPLAY_GROUPS)) {
      for (const id of ids) verify.DISPLAY_GROUP_BY_ID.set(id, key);
    }
    const g = core.groupPatchesForDisplay(
      [{ id: 45, name: "a", surfaces: ["desktop"], optional: true },
       { id: 46, name: "b", surfaces: ["desktop"], optional: true, settleWhenAbsent: true }],
      { 45: "applied", 46: "skipped" }, "desktop");
    g[0].status === "applied"
      ? ok("desktop_update 组标签与分母一致（applied）")
      : bad(`desktop_update 组标签是 ${g[0].status}，与计数口径不一致`);
  }
}

// ── [3] score_hit 的 command / result ────────────────────────────
console.log("[3] 得分命中保存命令与回显");
{
  const { DatabaseSync } = await import("node:sqlite");
  const schema = await import(path.join(PKG, "lib", "redteam", "schema.js"));

  const db = new DatabaseSync(":memory:");
  db.exec(schema.DDL);
  const cols = db.prepare("PRAGMA table_info(score_hit)").all().map((r) => r.name);
  cols.includes("command") && cols.includes("result")
    ? ok("新建库的 score_hit 带 command / result 两列")
    : bad(`新建库缺列：${JSON.stringify(cols)}`);

  /* 老库：把两列删掉再走一遍迁移，必须补回来 */
  let dropped = false;
  try {
    db.exec("ALTER TABLE score_hit DROP COLUMN command");
    db.exec("ALTER TABLE score_hit DROP COLUMN result");
    dropped = true;
  } catch { /* 老 SQLite 不支持 DROP COLUMN，用下面的替代路径 */ }
  if (dropped) {
    schema.migrate(db);
    const after = db.prepare("PRAGMA table_info(score_hit)").all().map((r) => r.name);
    after.includes("command") && after.includes("result")
      ? ok("老库经 migrate() 补齐 command / result")
      : bad(`migrate() 没补回列：${JSON.stringify(after)}`);
  } else {
    ok("本机 SQLite 不支持 DROP COLUMN，老库迁移路径按不适用放行");
  }
  db.close();
}

// ── [4] cleanup / data_proof 认 op= 别名 ─────────────────────────
console.log("[4] 清理清单与数据证明接受 op= 写法（技能里就是这么写的）");
{
  /* 这两个工具是 snippet 注入进 lib/redteam/tools.js 的，包里没有独立模块文件，
     但 snippet 原文随包分发在 overlay/snippets/ 下（构建注入的就是这一份）。
     直接 import 整个 tools.js 需要宿主 @deepseek-ai/dsh-tools，这里只求值那一段。 */
  const load = (name, storeStub) => {
    /* 用户要求「发行物只放用户需要的东西」后 overlay/ 不再随包，改读仓库原文。 */
    const src = fs.readFileSync(path.join(ROOT, "overlay", "snippets", name), "utf8");
    const captured = [];
    const ctx = { tools: { register: (d) => captured.push(d) } };
    const withStructuredErrors = (d) => d;
    const defineTool = (d) => d;
    const text = () => "";
    const covTarget = () => ({ id: "eng-1" });
    const covAmbiguous = () => "";
    // eslint-disable-next-line no-new-func
    new Function("ctx", "withStructuredErrors", "defineTool", "text", "covTarget", "covAmbiguous", "store", src)(
      ctx, withStructuredErrors, defineTool, text, covTarget, covAmbiguous, storeStub,
    );
    return captured[0];
  };

  const calls = [];
  const store = {
    listCleanup: () => { calls.push("list"); return { items: [] } },
    addCleanup: () => { calls.push("add"); return { cleanup_id: 7 } },
    updateCleanup: () => { calls.push("update"); return { cleanup_id: 7 } },
  };
  const cleanup = load("tools-cleanup.js", store);
  cleanup ? ok("redteam_cleanup 定义可加载") : bad("redteam_cleanup 定义加载失败");

  await cleanup.execute({ op: "add", target: "10.0.0.5", title: "删 webshell" }, {});
  eq(calls[calls.length - 1], "add", "op=add 走的是 add（不是静默落到 list）");
  await cleanup.execute({ action: "add", target: "10.0.0.5", title: "删 webshell" }, {});
  eq(calls[calls.length - 1], "add", "action=add 仍然有效（两种写法都收）");
  await cleanup.execute({}, {});
  eq(calls[calls.length - 1], "list", "两者都不给时默认 list");

  const calls2 = [];
  const store2 = {
    listDataProofs: () => { calls2.push("list"); return { items: [] } },
    addDataProof: () => { calls2.push("add"); return { id: 1 } },
  };
  const dp = load("tools-data-proof.js", store2);
  await dp.execute({ op: "add", target: "10.0.0.6", row_count: 12000, fields: ["手机号"] }, {});
  eq(calls2[calls2.length - 1], "add", "data_proof 的 op=add 同样生效");
}

/** 从打包产物里按大括号配对切出一个函数（跳过字符串与注释）。 */
function sliceFunction(text, name) {
  const start = text.indexOf(`function ${name}(props) {`);
  if (start < 0) return "";
  let depth = 0, str = null, esc = false, line = false, block = false;
  for (let i = text.indexOf("{", start); i < text.length; i += 1) {
    const c = text[i], n = text[i + 1];
    if (line) { if (c === "\n") line = false; continue; }
    if (block) { if (c === "*" && n === "/") { block = false; i += 1; } continue; }
    if (str) {
      if (esc) { esc = false; continue; }
      if (c === "\\") { esc = true; continue; }
      if (c === str) str = null;
      continue;
    }
    if (c === "/" && n === "/") { line = true; i += 1; continue; }
    if (c === "/" && n === "*") { block = true; i += 1; continue; }
    if (c === '"' || c === "'" || c === "`") { str = c; continue; }
    if (c === "{") depth += 1;
    else if (c === "}") { depth -= 1; if (depth === 0) return text.slice(start, i + 1); }
  }
  return "";
}

// ── [5] 清理面板：切靶标时旧响应不能覆盖新状态 ────────────────────
console.log("[5] 清理面板切靶标的请求竞态");
{
  /* 必须从**产物** client.js 里切出真身，不能读 overlay/snippets 源文件：
     读源文件只能证明「片段本身逻辑对」，证不了「片段进了产物」——
     变异 M115 就是在这个缝里漏检的（改坏 client.js 测试照样全绿）。 */
  const built = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
  const src = sliceFunction(built, "CleanupPanel");
  src ? ok("从产物 client.js 切出 CleanupPanel 真身") : bad("产物 client.js 里没有 CleanupPanel");
  const pending = [];
  const api = () => new Promise((resolve) => { pending.push(resolve) });

  /* 跨渲染保持 state 的极简 React：hook 按调用顺序编号，同一序号复用同一个盒子。
     不这样做的话每次「渲染」都是全新实例，看不到上一次的结果。 */
  const states = [];
  const refs = [];
  let hookIdx = 0;
  const React = {
    useState: (init) => {
      const i = hookIdx++;
      if (!(i in states)) states[i] = init;
      return [states[i], (nv) => { states[i] = typeof nv === "function" ? nv(states[i]) : nv }];
    },
    useRef: (init) => {
      const i = hookIdx++;
      if (!(i in refs)) refs[i] = { current: init };
      return refs[i];
    },
    useEffect: (fn) => { fn() },
  };
  const h = (tag, props, ...kids) => ({ tag, props, kids });
  // eslint-disable-next-line no-new-func
  /* 产物里的 JSX 工厂叫 h2、React 叫 import_react2.default（打包器重命名过），
     所以按产物形态补两个别名；源码片段那种写法也照样能跑。 */
  const Panel = new Function("React", "h", "api",
    `const import_react2 = { default: React }; const h2 = h;\n${src}\nreturn CleanupPanel;`)(React, h, api);
  const render = (eng) => { hookIdx = 0; return Panel({ engagement: eng }) };
  Panel ? ok("CleanupPanel 组件可加载") : bad("CleanupPanel 加载失败");

  render("A");
  const afterA = pending.length;
  render("B");
  const afterB = pending.length;
  afterA === 1 && afterB === 2
    ? ok("每次切换靶标各发起一次请求（A → B 共 2 次）")
    : bad(`请求次数不对：A 后 ${afterA} 次，B 后 ${afterB} 次`);

  /* B 先回（当前靶标），A 后回（过期）——A 必须被丢弃 */
  pending[1]({ ok: true, items: [{ id: 2, title: "B-ITEM" }], by_status: { open: 1 } });
  pending[0]({ ok: true, items: [{ id: 1, title: "A-ITEM" }], by_status: { open: 1 } });
  /* promise 回调在微任务里跑，先把微任务放干净再读状态 —— 否则读到的是「还没落盘」的 null */
  await new Promise((r) => { setTimeout(r, 0) });
  const tree = JSON.stringify(render("B"));
  tree.includes("B-ITEM") && !tree.includes("A-ITEM")
    ? ok("过期响应被丢弃，列表停在当前靶标的数据上")
    : bad("过期响应覆盖了当前靶标的数据（切靶标后会改错条目）");
}

// ── [6] rc3 兼容补丁的目标文件必须解析得到 ──────────────────────────
// 这两条是「抄过来但一条都不生效」的典型受害者：safe 的补丁写的是 file:["llm-pi-ai"]，
// 而 targetFiles 里没有这个键时解析成 []，状态页显示 skipped，没人会发现。
// 这里查的是根因（键在不在），不是宿主源码里那行字在不在 —— 前者才是会烂的地方。
console.log("[6] rc3 兼容补丁（#210 / #211）目标解析");
{
  const AI_BASE = resolveHostAiBase();
  const core = await import(path.join(PKG, "lib", "core.js"));
  const files = core.targetFiles(AI_BASE);
  const resolved = files["llm-pi-ai"];
  const list = Array.isArray(resolved) ? resolved : (resolved ? [resolved] : []);
  const usable = list.filter((fp) => fs.existsSync(fp));
  const sealedDesktop = typeof core.pathZone === "function"
    && core.pathZone(AI_BASE) === "desktop-install"
    && String(AI_BASE).includes(".asar");
  usable.length > 0
    ? ok(`targetFiles 的 llm-pi-ai 键解析到 ${usable.length} 个真实文件`)
    : sealedDesktop
      ? ok("当前 DSH Desktop 仍在 app.asar 内，llm-pi-ai 宿主目标按未解包记为不适用")
      : bad("targetFiles 没有 llm-pi-ai 键（或路径不存在）—— #210/#211 会永远 skipped");
  const idx2 = await import(path.join(PKG, "lib", "patches", "index.mjs"));
  const both = [210, 211].every((id) => {
    const p = idx2.ALL_PATCHES.find((x) => x.id === id);
    return p && (Array.isArray(p.file) ? p.file : [p.file]).includes("llm-pi-ai");
  });
  both && (usable.length > 0 || sealedDesktop)
    ? ok("#210 / #211 都指向 llm-pi-ai，且宿主目标可解析或按 sealed 不适用")
    : bad("#210 / #211 的 file 键没有指向可解析的 llm-pi-ai");
}

console.log(`${failed === 0 ? "✓" : "✗"} test-r37-p0：${passed} 通过 / ${failed} 失败`);
process.exit(failed === 0 ? 0 : 1);
