#!/usr/bin/env node
// R28 更新通道行为回归：Latest 权威、缓存强刷、失败降级与安装门槛。
// 全部网络边界都用 services/fetch 夹具，不访问 GitHub，也不写用户 profile。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = path.resolve(import.meta.dirname, "../..");
const PKG = fs.existsSync(path.join(ROOT, "dist", "build", "package"))
  ? path.join(ROOT, "dist", "build", "package") : ROOT;
const upd = await import(path.join(PKG, "lib", "update.js"));

let pass = 0;
let fail = 0;
function ok(cond, label) {
  if (cond) { pass += 1; console.log("  ✓ " + label); }
  else { fail += 1; console.error("  ✗ " + label); }
}
const row = (version) => ({
  id: `v${version}`, ref: `v${version}`, version,
  url: `https://github.com/EthanChewCN/dsh-purge-plus/releases/tag/v${version}`,
  asset: `https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v${version}/dsh-purge-plus-${version}.tgz`,
  sums: `https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v${version}/SHA256SUMS.txt`,
});
const runList = (rows, latest, extra = {}) => upd.listForkReleases({
  fresh: true,
  services: { releases: async () => rows, latestRelease: async () => latest, ...extra },
});
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

console.log("[1] Latest 不在列表里也必须成为默认目标");
{
  const got = await runList([row("0.1.225")], row("0.1.226"));
  ok(got.error === "", "列表与 Latest 都成功时 error 为空");
  ok(got.rows[0]?.version === "0.1.226", "Latest 被并入并排到第一");
  ok(got.rows.filter((x) => x.latest).length === 1, "恰好一个 latest 标记");
  ok(got.rows[0]?.asset.includes("0.1.226.tgz"), "安装资产来自 Latest 本身，不从旧列表拼");
}

console.log("[2] Latest 版本号比列表小时仍跟随 GitHub，不按 semver 擅自改选");
{
  const got = await runList([row("0.1.227"), row("0.1.225")], row("0.1.226"));
  ok(got.rows[0]?.version === "0.1.226" && got.rows[0]?.latest === true,
    "GitHub Latest=226 时，列表里的 227 不会冒充 latest");
  ok(got.rows.some((x) => x.version === "0.1.227" && !x.latest), "较高版本仍保留为显式选择，不获默认标记");
}

console.log("[3] fresh=true 绕过 60 秒缓存，普通读仍复用");
{
  let releasesCalls = 0;
  let latestCalls = 0;
  const services = {
    releases: async () => { releasesCalls += 1; return [row("0.1.226")]; },
    latestRelease: async () => { latestCalls += 1; return row("0.1.226"); },
  };
  const first = await upd.listForkReleases({ fresh: true, services });
  const second = await upd.listForkReleases({ fresh: false, services });
  await upd.listForkReleases({ fresh: true, services });
  ok(first.rows.length === 1 && second.cached === true, "第二次普通读命中缓存");
  ok(releasesCalls === 2 && latestCalls === 2, "只有两次 fresh 真发请求，两个端点各 2 次");
}

console.log("[4] Latest 失败不能悄悄退回数字最大的版本");
{
  const got = await upd.listForkReleases({ fresh: true, services: {
    releases: async () => [row("0.1.225")],
    latestRelease: async () => { throw new Error("latest down"); },
  } });
  ok(got.error.includes("无法确认 GitHub 最新正式 Release"), "错误明确指向 Latest 未确认");
  ok(got.rows.every((x) => !x.latest), "失败时没有任何列表项被伪标 latest");
  const cached = await upd.listForkReleases({ fresh: false, services: {
    releases: async () => { throw new Error("不应再请求"); },
  } });
  ok(cached.cached === true && cached.error.includes("latest down"), "下一次缓存读仍保留 Latest 失败，不抹成正常");
}

console.log("[5] 列表失败、Latest 成功时仍能给出去过资产校验的默认包");
{
  const got = await upd.listForkReleases({ fresh: true, services: {
    releases: async () => { throw new Error("list down"); },
    latestRelease: async () => row("0.1.226"),
    atom: async () => ({ tags: [], error: "atom off" }),
  } });
  ok(got.error === "" && got.rows[0]?.version === "0.1.226", "Latest 单独构成可安装列表");
  ok(got.degraded.includes("releases.latest"), "降级路径如实标明");
}

console.log("[6] 默认安装要求 Latest 已确认；显式 ref 仍允许回滚");
{
  let installSitesCalls = 0;
  const services = {
    listReleases: async () => ({ rows: [row("0.1.225")], error: "Latest 未确认" }),
    installSites: () => { installSitesCalls += 1; return []; },
  };
  let defaultError = "";
  try { await upd.installForkRelease({}, services); } catch (e) { defaultError = e.message; }
  ok(defaultError.includes("无法读取社区发行列表") && installSitesCalls === 0,
    "默认安装在碰安装位置之前中止");
  let explicitError = "";
  try { await upd.installForkRelease({ ref: "v0.1.225" }, services); } catch (e) { explicitError = e.message; }
  ok(explicitError.includes("未找到已安装") && installSitesCalls === 1,
    "显式旧 ref 通过 Latest 错误门槛，随后才因夹具无安装位置停下");
  const staleServices = {
    listReleases: async () => ({ rows: [row("0.1.225")], error: "", stale: true }),
    installSites: () => { installSitesCalls += 1; return []; },
  };
  let staleDefault = "";
  try { await upd.installForkRelease({}, staleServices); } catch (e) { staleDefault = e.message; }
  ok(staleDefault.includes("陈旧缓存") && installSitesCalls === 1, "默认安装遇陈旧缓存立即停止");
  let staleExplicit = "";
  try { await upd.installForkRelease({ ref: "v0.1.225" }, staleServices); } catch (e) { staleExplicit = e.message; }
  ok(staleExplicit.includes("未找到已安装") && installSitesCalls === 2, "显式 ref 仍可从陈旧列表选择回滚");
  let autoStale = "";
  try { await upd.installForkRelease({ ref: "v0.1.225", reason: "auto" }, staleServices); } catch (e) { autoStale = e.message; }
  ok(autoStale.includes("陈旧缓存") && installSitesCalls === 2, "自动更新即使带 ref 也不能绕过 stale 二次读取闸门");
  const autoErrorServices = {
    listReleases: async () => ({ rows: [row("0.1.225")], error: "Latest 未确认" }),
    installSites: () => { installSitesCalls += 1; return []; },
  };
  let autoError = "";
  try { await upd.installForkRelease({ ref: "v0.1.225", reason: "auto" }, autoErrorServices); } catch (e) { autoError = e.message; }
  ok(autoError.includes("Latest 未确认") && installSitesCalls === 2, "自动更新二次读取 Latest 失败时同样停止");
}

console.log("[7] checkUpdate 把 fresh 传给真实列表与测试替身");
{
  const seen = [];
  const item = { ...row("0.1.226"), channel: "stable", source: "fork", kind: "release", latest: true, current: true };
  const listVersions = async (options) => {
    seen.push(options);
    return { versions: [item], releases: [item], error: "", upstream: { available: true } };
  };
  await upd.checkUpdate({ listVersions, installSites: () => [] });
  await upd.checkUpdate({ fresh: true, listVersions, installSites: () => [] });
  ok(seen.length === 2 && seen[0]?.fresh === false && seen[1]?.fresh === true,
    "手动检查语义沿 checkUpdate → listVersions 贯通");
}

console.log("[8] /releases/latest 自身校验正式状态与两个安装资产");
{
  const release = (version, { sums = true, state = "uploaded", digest = null } = {}) => ({
    draft: false, prerelease: false, tag_name: `v${version}`,
    html_url: `https://github.com/EthanChewCN/dsh-purge-plus/releases/tag/v${version}`,
    assets: [
      { name: `dsh-purge-plus-${version}.tgz`, state, ...(digest ? { digest } : {}),
        browser_download_url: `https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v${version}/dsh-purge-plus-${version}.tgz` },
      ...(sums ? [{ name: "SHA256SUMS.txt", state: "uploaded",
        browser_download_url: `https://github.com/EthanChewCN/dsh-purge-plus/releases/download/v${version}/SHA256SUMS.txt` }] : []),
    ],
  });
  const fetcher = (body) => async () => new Response(JSON.stringify(body), {
    status: 200, headers: { "content-type": "application/json" },
  });
  const got = await upd.readPublishedRelease(fetcher(release("0.1.226")));
  ok(got.version === "0.1.226" && got.asset.endsWith("0.1.226.tgz") && got.sums.endsWith("SHA256SUMS.txt"),
    "合法 Latest 返回版本、tgz 与校验文件直链");
  let missingSums = "";
  try { await upd.readPublishedRelease(fetcher(release("0.1.226", { sums: false }))); }
  catch (e) { missingSums = e.message; }
  ok(missingSums.includes("尚未提供可校验的安装资产"), "缺 SHA256SUMS 且无 GitHub digest 时拒绝 Latest");
  const digestOnly = await upd.readPublishedRelease(fetcher(release("0.1.226", { sums: false, digest: "sha256:" + "a".repeat(64) })));
  ok(digestOnly.version === "0.1.226" && digestOnly.sums === "" && digestOnly.asset.endsWith("0.1.226.tgz"), "仅有 GitHub SHA256 digest 的正式包可作为 Latest");
  let badDigest = "";
  try { await upd.readPublishedRelease(fetcher(release("0.1.226", { sums: false, digest: "sha256:nothex" }))); }
  catch (e) { badDigest = e.message; }
  ok(badDigest.includes("尚未提供可校验的安装资产"), "无效 GitHub digest 不能替代 SHA256SUMS");
  const digestMeta = release("0.1.226", { sums: false, digest: "sha256:" + "b".repeat(64) });
  const digestList = await upd.listForkReleases({ fresh: true, services: {
    releases: async () => [digestOnly],
    latestRelease: async () => upd.readPublishedRelease(fetcher(digestMeta)),
  } });
  ok(digestList.error === "" && digestList.rows.length === 1 && digestList.rows[0]?.latest === true && digestList.rows[0]?.sums === "",
    "listForkReleases 接受仅 GitHub digest 的 Latest 并保留空 sums 供安装前重核", digestList);
  let installTouched = 0;
  let installError = "";
  try { await upd.installForkRelease({}, { listReleases: async () => digestList, installSites: () => { installTouched += 1; return []; } }); }
  catch (e) { installError = e.message; }
  ok(installTouched === 1 && !/无法读取社区发行列表|尚未提供可校验/.test(installError),
    "默认更新路径不因仅 digest 发行而中止在列表阶段", { installTouched, installError });
  const metadataOnly = await upd.readPublishedVersion(fetcher(release("0.1.226", { sums: false })));
  ok(metadataOnly === "0.1.226", "metadata-only 诊断在资产未齐时仍能返回已发布版本");
  let pendingAsset = "";
  try { await upd.readPublishedRelease(fetcher(release("0.1.226", { state: "pending" }))); }
  catch (e) { pendingAsset = e.message; }
  ok(pendingAsset.includes("尚未提供可校验的安装资产"), "资产仍 pending 时同样拒绝");
}

console.log("[9] Atom 兜底保留服务端顺序，并剔除资产校验失败项");
{
  const got = await upd.listForkReleases({ fresh: true, services: {
    releases: async () => { throw new Error("list down"); },
    latestRelease: async () => null,
    atom: async () => ({ tags: ["v0.1.2", "v0.1.10"], error: "" }),
    verify: async (item) => item.ref === "v0.1.10" ? null : item,
  } });
  ok(got.rows.length === 1 && got.rows[0]?.version === "0.1.2", "资产验证失败的 Atom 项不进入列表");
  ok(got.rows[0]?.latest === true, "Atom 首项成为降级 latest，而不是 semver 最大值");
}

console.log("[10] 较早请求后完成时不能覆盖较新 Latest 缓存");
{
  const oldRows = deferred();
  const oldLatest = deferred();
  const oldRequest = upd.listForkReleases({ fresh: true, services: {
    releases: () => oldRows.promise, latestRelease: () => oldLatest.promise,
  } });
  await runList([row("0.1.401")], row("0.1.401"));
  oldRows.resolve([row("0.1.400")]);
  oldLatest.resolve(row("0.1.400"));
  await oldRequest;
  let cached = await upd.listForkReleases({ fresh: false });
  ok(cached.cached === true && cached.rows[0]?.version === "0.1.401", "旧成功响应不能覆盖新成功缓存");

  const failedRows = deferred();
  const failedLatest = deferred();
  const oldFailure = upd.listForkReleases({ fresh: true, services: {
    releases: () => failedRows.promise, latestRelease: () => failedLatest.promise,
  } });
  await runList([row("0.1.401")], row("0.1.401"));
  failedRows.resolve([row("0.1.400")]);
  failedLatest.reject(new Error("old latest failed"));
  await oldFailure;
  cached = await upd.listForkReleases({ fresh: false });
  ok(cached.cached === true && cached.rows[0]?.version === "0.1.401" && cached.error === "",
    "旧失败响应也不能把新成功缓存覆盖成错误");
}

console.log("[11] 过期 checkUpdate 不得覆盖结果记忆或触发自动调度安装");
{
  const listedFor = (version) => ({
    versions: [{ ...row(version), channel: "stable", source: "fork", latest: true, current: false }],
    releases: [{ ...row(version), channel: "stable", source: "fork", latest: true }],
    error: "", degraded: "", stale: false, hasBeta: false, stableSha: "", betaSha: "",
    upstream: { available: true, tags: 0, masterSha: "", betaSha: "" },
  });
  const old = deferred();
  const newer = deferred();
  const oldCheck = upd.checkUpdate({ listVersions: () => old.promise, installSites: () => [] });
  const newCheck = upd.checkUpdate({ listVersions: () => newer.promise, installSites: () => [] });
  newer.resolve(listedFor("0.1.701"));
  await newCheck;
  old.resolve(listedFor("0.1.700"));
  const oldResult = await oldCheck;
  ok(oldResult.superseded === true && upd.lastUpdateResult()?.remoteVersion === "0.1.701",
    "旧检查只返回 superseded 标记，lastUpdate 保持新版本");

  const { createUpdateController } = await import(path.join(PKG, "lib", "update-policy.js"));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "r28-policy-"));
  let installs = 0;
  const controller = createUpdateController({
    home, legacy: { autoCheckUpdates: true, autoUpdateOnStart: true },
    runningVersion: "0.1.0", readInstalledVersion: () => "0.1.0",
    check: async () => ({ superseded: true, ok: true, hasUpdate: true, remoteVersion: "0.1.700" }),
    install: async () => { installs += 1; return { ok: true, applied: true }; },
    timers: { setTimeout: () => ({ unref() {} }), clearTimeout() {} },
  });
  try {
    controller.start();
    await controller.run();
    controller.stop();
    ok(installs === 0, "自动控制器收到 superseded 检查后整轮忽略，不记录也不安装");
    const beforeAuto = upd.lastUpdateResult();
    let directAutoApplies = 0;
    const autoResult = await upd.autoUpdateIfNeeded({
      channelState: { channel: "stable", pin: "" },
      checkUpdate: async () => ({ superseded: true, ok: true, hasUpdate: true, lanes: { stable: {} } }),
      applyUpdate: async () => { directAutoApplies += 1; return { ok: true, applied: true }; },
    });
    ok(autoResult.skipped === "superseded" && directAutoApplies === 0 && upd.lastUpdateResult() === beforeAuto,
      "op:auto 入口对过期检查纯返回，不安装也不覆盖结果记忆");
    let switchApplies = 0;
    const switchResult = await upd.switchChannel("stable", { services: {
      channelState: { channel: "stable", pin: "" },
      checkUpdate: async () => ({ superseded: true, ok: true, hasUpdate: true }),
      applyUpdate: async () => { switchApplies += 1; return { ok: true, applied: true }; },
    } });
    ok(switchResult.skipped === "superseded" && switchApplies === 0,
      "stable 通道切换也不消费 superseded 检查");
  } finally {
    controller.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
}

console.log("[12] update-net 旧 Atom/tags/head 响应不得越过 clear 与较新请求写缓存");
{
  const netTmp = fs.mkdtempSync(path.join(os.tmpdir(), "r28-net-"));
  const transport = [];
  globalThis.__r28NetTransport = () => {
    const d = deferred();
    transport.push(d);
    return d.promise;
  };
  try {
    fs.writeFileSync(path.join(netTmp, "update-http.js"),
      "export const UPDATE_HOSTS = new Set([\"github.com\"]);\n"
      + "const state = { cache: new Map(), pending: new Map() };\n"
      + "export function updateNetwork() { return state; }\n"
      + "export function requestUpdate() { return globalThis.__r28NetTransport(); }\n", "utf8");
    fs.copyFileSync(path.join(PKG, "lib", "update-net.js"), path.join(netTmp, "update-net.js"));
    const net = await import(pathToFileURL(path.join(netTmp, "update-net.js")).href);
    const response = (value) => ({ body: Buffer.from(value), status: 200 });
    const atom = (version) => `<a href=\"https://github.com/o/r/releases/tag/v${version}\">v${version}</a>`;
    for (const kind of ["atom", "tags", "head"]) {
      transport.length = 0;
      net.clearUpdateCache();
      const invoke = () => kind === "atom" ? net.listReleaseTagsFromAtom("o/r", { diagnostics: true })
        : kind === "tags" ? net.listGithubTags("o/r") : net.remoteHeadSha("master", "o/r");
      const oldRequest = invoke();
      net.clearUpdateCache();
      const newRequest = invoke();
      const oldSha = "a".repeat(40);
      const newSha = "b".repeat(40);
      if (kind === "head") {
        transport[2].resolve(response(JSON.stringify({ sha: newSha })));
        transport[3].resolve(response(""));
        transport[0].resolve(response(JSON.stringify({ sha: oldSha })));
        transport[1].resolve(response(""));
      } else {
        transport[1].resolve(response(kind === "atom" ? atom("0.1.701")
          : JSON.stringify([{ name: "v0.1.701", commit: { sha: newSha } }])));
        transport[0].resolve(response(kind === "atom" ? atom("0.1.700")
          : JSON.stringify([{ name: "v0.1.700", commit: { sha: oldSha } }])));
      }
      await newRequest;
      await oldRequest;
      const callsAfter = transport.length;
      const cached = await invoke();
      const actual = kind === "atom" ? cached.tags : kind === "tags" ? cached.map((x) => x.name) : cached;
      const expected = kind === "atom" ? ["v0.1.701"] : kind === "tags" ? ["v0.1.701"] : newSha;
      ok(JSON.stringify(actual) === JSON.stringify(expected) && transport.length === callsAfter,
        `${kind} 的旧响应被 epoch/generation 拦截，后续读取保留新值且零新传输`);
      if (kind === "atom") {
        /* 无 clear 的同键并发单独锁住 generation；否则只删 generation、保留 epoch
           仍会被上面的 clear 用例掩盖。 */
        transport.length = 0;
        net.clearUpdateCache();
        const oldConcurrent = invoke();
        const newConcurrent = invoke();
        transport[1].resolve(response(atom("0.1.701")));
        transport[0].resolve(response(atom("0.1.700")));
        await newConcurrent;
        await oldConcurrent;
        const concurrentCalls = transport.length;
        const concurrentCached = await invoke();
        ok(concurrentCached.tags?.[0] === "v0.1.701" && transport.length === concurrentCalls,
          "Atom 同键并发即使没有 clear，旧响应也不能覆盖新缓存");
      }
    }
  } finally {
    delete globalThis.__r28NetTransport;
    fs.rmSync(netTmp, { recursive: true, force: true });
  }
}

console.log("[13] stale 期限锚定最后成功时间，连续失败不能滑动续期");
{
  const realNow = Date.now;
  const started = 1_000_000;
  let clock = started;
  Date.now = () => clock;
  try {
    await runList([row("0.1.500")], row("0.1.500"));
    const failing = {
      releases: async () => { throw new Error("list down"); },
      latestRelease: async () => { throw new Error("latest down"); },
      atom: async () => ({ tags: [], error: "atom down" }),
    };
    let got;
    for (let i = 0; i < 9; i += 1) {
      clock += 60_000;
      got = await upd.listForkReleases({ fresh: true, services: failing });
    }
    ok(got.stale === true && clock - started === 540_000, "最后成功后 540 秒仍处正常 stale 宽限窗口");
    clock += 60_000;
    got = await upd.listForkReleases({ fresh: true, services: failing });
    ok(got.stale !== true && got.rows.length === 0 && Boolean(got.error),
      "第 600 秒到期后不再因连续失败而续用旧列表");
  } finally {
    Date.now = realNow;
  }
}

console.log("[14] 两条真实手动 UI 服务端入口都强刷，底层缓存也清理");
{
  const indexSrc = fs.readFileSync(path.join(PKG, "lib", "index.js"), "utf8");
  const updateSrc = fs.readFileSync(path.join(PKG, "lib", "update.js"), "utf8");
  const manualFresh = indexSrc.split("updater.checkUpdate({ fresh: true })").length - 1;
  ok(manualFresh === 2, "维护 POST 与面板 GET 两处都传 fresh:true");
  ok(/if \(fresh\) clearUpdateCache\(\)/.test(updateSrc), "fresh 同时清 Atom/tags/head 底层缓存");
  ok(/ref: "", \/\/ \[dsh-purge-plus\] 自动更新二次读取/.test(indexSrc),
    "自动更新回调传空 ref，不会伪装成人工显式回滚");
}

console.log("[15] 手动检查也写回「上次检查」时间");
{
  const policySrc = fs.readFileSync(path.join(PKG, "lib", "update-policy.js"), "utf8");
  const indexSrc = fs.readFileSync(path.join(PKG, "lib", "index.js"), "utf8");
  const clientSrc = fs.readFileSync(path.join(PKG, "client.js"), "utf8");
  ok(/recordCheck\(result\)/.test(policySrc), "update-policy 暴露 recordCheck");
  ok(/updates\.recordCheck\(result\)/.test(indexSrc), "维护 POST check 分支写回时间");
  ok(/if \(mounted\.current\) await load\(\);/.test(clientSrc), "手动检查后重新读取 update_status");
}

console.log(`${pass} 通过 / ${fail} 失败`);
if (fail > 0) process.exit(1);
