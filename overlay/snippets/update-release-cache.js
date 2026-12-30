function sortReleases(items, latestRef = '') {
  const sorted = [...items].sort((a, b) => (
    versionIsNewer(a.version, b.version) ? -1 : versionIsNewer(b.version, a.version) ? 1 : 0
  ));
  for (const item of sorted) item.latest = false;
  /* [dsh-purge-plus] latest 只能由 releases/latest（或有序 Atom 的首项）指定。 */
  const at = latestRef ? sorted.findIndex((item) => item.ref === latestRef) : -1;
  if (at >= 0) {
    const [latest] = sorted.splice(at, 1);
    latest.latest = true;
    sorted.unshift(latest);
  }
  return sorted;
}

function manifestRelease(tag, source) {
  const ref = /^v/i.test(tag) ? tag : `v${tag}`;
  if (!tagAllowed(ref)) return null;
  const version = ref.slice(1);
  const base = `https://github.com/${REPOSITORY}/releases`;
  const row = forkReleaseItem({
    ref, version, url: `${base}/tag/${ref}`,
    asset: `${base}/download/${ref}/${PACKAGE}-${version}.tgz`,
    sums: `${base}/download/${ref}/SHA256SUMS.txt`,
  });
  return {...row, assetSource: source};
}

async function verifyAtomRelease(item) {
  const manifest = await withBudget(releaseChecksums(item.version, undefined, 6000, false), 8000);
  return manifest ? {...item, manifestSha256: manifest.sha256} : null;
}

// Normal stable checks do not enumerate branches, tags or previous releases.
async function stableReleases(ref = "", services = {}, fresh = false) {
  const network = updateNetwork();
  let item = network.latest;
  if (fresh || !item || Date.now() - item.at >= FORK_CACHE_TTL) {
    // A deliberately selected historical release is independent of a broken latest.
    if (!fresh && ref && network.history?.rows.some(row => row.ref === ref || row.version === ref))
      return listForkReleases({services});
    const generation = (network.latestGeneration || 0) + 1;
    network.latestGeneration = generation;
    const read = async () => {
      const {version, sha256, digestOnly} = await releaseChecksums("", services.request);
      const row = manifestRelease(version, "latest");
      if (!row) throw Error(`无法识别的正式版本：${version}`);
      const next = {row: {...row, manifestSha256: sha256, latest: true}, at: Date.now()};
      if (digestOnly) next.row.sums = "";
      if (network.latestGeneration === generation) network.latest = next;
      return next;
    };
    item = fresh ? await read() : await sharedLookup("stable", read);
  }
  if (ref && String(ref).replace(/^v/i, "") !== item.row.version) return listForkReleases({services});
  return {rows:[{...item.row}], error:""};
}

/** 正式发行包须有校验清单或由 GitHub 提供的 SHA256。 */
export async function listForkReleases({ fresh = false, services = {} } = {}) {
  /* 手动强刷也清底层 Atom/tags/head 缓存；只绕 forkCache 会拿到旧 Atom 失败。 */
  if (fresh) clearUpdateCache();
  const network = updateNetwork();
  const forkCache = network.history;
  if (!fresh && forkCache && Date.now() - forkCache.at < FORK_CACHE_TTL
    && (!forkCache.stale || Date.now() - Number(forkCache.confirmedAt || 0) < FORK_STALE_TTL)) {
    return { rows: forkCache.rows, error: forkCache.error || "", cached: true,
      stale: Boolean(forkCache.stale), degraded: forkCache.degraded || "" };
  }
  const read = () => readForkReleases(network, services);
  return fresh ? read() : sharedLookup("history", read);
}

async function readForkReleases(network, services) {
  const generation = (network.historyGeneration || 0) + 1;
  network.historyGeneration = generation;
  const previousCache = network.history;
  const writeCache = (next) => {
    if (network.historyGeneration !== generation) return false;
    network.history = { ...next, generation };
    return true;
  };
  let failure = "";
  const attempt = (services.releases || releasedVersions)().catch((e) => {
    failure = message(e);
    return null;
  });
  let latestFailure = "";
  const latestAttempt = (services.latestRelease || readPublishedRelease)().catch((e) => {
    latestFailure = message(e);
    return null;
  });
  const [rows, latest] = await withBudget(Promise.all([attempt, latestAttempt]), LIST_BUDGET_MS, [null, null]);
  if (Array.isArray(rows)) {
    const items = sortReleases(rows.map(forkReleaseItem).filter((item) => tagAllowed(item.ref)));
    if (!latest) {
      const latestError = '无法确认 GitHub 最新正式 Release：' + (latestFailure || '读取超时');
      /* 失败也进入短缓存并保留错误；否则下一次普通读会把刚发生的权威失败抹成成功。 */
      writeCache({ rows: items, at: Date.now(), confirmedAt: previousCache?.confirmedAt || 0, error: latestError, stale: false });
      return { rows: items, error: latestError };
    }
    /* 最新 Release 单独带权威资产元数据；列表短暂没刷新时直接并入，绝不退回旧版。 */
    const latestItem = forkReleaseItem(latest);
    const at = items.findIndex((item) => item.ref === latestItem.ref);
    if (at >= 0) items[at] = latestItem; else items.push(latestItem);
    const ordered = sortReleases(items, latestItem.ref);
    const confirmedAt = Date.now();
    writeCache({ rows: ordered, at: confirmedAt, confirmedAt, error: '', stale: false });
    return { rows: ordered, error: '', publishedVersion: latestItem.version };
  }
  if (!failure) failure = "读取发行列表超时";

  // API 限流/断网：用 releases.atom 列出正式 tag，下载地址按约定拼出。
  const atom = await withBudget((services.atom || listReleaseTagsFromAtom)(REPOSITORY, {diagnostics:true}), 14000, {tags:[],error:"releases.atom 超时"});
  const tags = atom.tags;
  const fallbackReason = atom.error || "未找到可验证的发行安装包";
  /* Atom 本身按 GitHub 的最新发行排序；先切前 12 个，再逐条验资产。 */
  const candidates = (Array.isArray(tags) ? tags : [])
    .map(tag => manifestRelease(tag, "atom"))
    .filter(Boolean)
    .slice(0, 12);
  const fallback = (await Promise.all(candidates.map((item) => (services.verify || verifyAtomRelease)(item)))).filter(Boolean);
  if (fallback.length || latest) {
    const items = sortReleases(fallback);
    if (latest) {
      const latestItem = forkReleaseItem(latest);
      const at = items.findIndex((item) => item.ref === latestItem.ref);
      if (at >= 0) items[at] = latestItem; else items.push(latestItem);
    }
    const ordered = sortReleases(items, latest ? latest.ref : (fallback[0] && fallback[0].ref) || '');
    const degraded = `更新列表获取失败（${failure}），已改用 releases.latest + releases.atom 列表`;
    const confirmedAt = Date.now();
    writeCache({ rows: ordered, at: confirmedAt, confirmedAt, error: '', stale: false, degraded });
    return { rows: ordered, error: '', degraded, publishedVersion: latest ? latest.version : '' };
  }
  if (previousCache && previousCache.confirmedAt && Date.now() - previousCache.confirmedAt < FORK_STALE_TTL && previousCache.rows.length) {
    const degraded = `更新列表获取失败（${failure}），沿用最近一次成功列表；降级原因：${fallbackReason}`;
    /* at 是最近检查时间；confirmedAt 仍是最后成功时间，stale 窗口不能滑动续期。 */
    writeCache({ ...previousCache, at: Date.now(), error: '', stale: true, degraded });
    return { rows: previousCache.rows, error: '', stale: true, degraded };
  }
  return { rows: [], error: failure, degraded: `releases.atom 降级失败：${fallbackReason}` };
}
