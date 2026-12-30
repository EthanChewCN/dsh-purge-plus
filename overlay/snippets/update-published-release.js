async function readLatestReleaseMetadata(fetch) {
  const url = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
  const {body} = await requestUpdate(url, {
    retryMetadata: true, authoritative: true, allowedHosts: new Set(["api.github.com"]), redirects: 0,
    timeout: NET_TIMEOUT_MS, maxBytes: 2 * 1024 * 1024, fetch,
  });
  const release = JSON.parse(body.toString("utf8"));
  if (release.draft !== false || release.prerelease !== false ||
      !FORK_RELEASE_RE.test(release.tag_name) || !tagAllowed(release.tag_name) ||
      release.html_url !== `https://github.com/${REPOSITORY}/releases/tag/${release.tag_name}`) {
    throw Error("正式发行元数据不匹配");
  }
  return release;
}

export async function readPublishedRelease(fetch) {
  const release = await readLatestReleaseMetadata(fetch);
  const version = release.tag_name.slice(1);
  const name = `${PACKAGE}-${version}.tgz`;
  const asset = release.assets && release.assets.find((a) => a.name === name);
  const sums = release.assets && release.assets.find((a) => a.name === 'SHA256SUMS.txt');
  const base = `https://github.com/${REPOSITORY}/releases/download/${release.tag_name}/`;
  const digest = typeof asset?.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(asset.digest) ? asset.digest.slice(7) : '';
  const sumsOk = sums?.state === 'uploaded' && sums.browser_download_url === base + 'SHA256SUMS.txt';
  if (asset?.state !== 'uploaded' || asset.browser_download_url !== base + name || !(sumsOk || digest)) {
    throw Error(`GitHub 最新正式版 ${version} 尚未提供可校验的安装资产`);
  }
  return { id: release.tag_name, ref: release.tag_name, version, channel: 'stable',
    label: `dsh-purge-plus ${version}`, url: release.html_url,
    asset: asset.browser_download_url, sums: sumsOk ? sums.browser_download_url : '' };
}

export async function readPublishedVersion(fetch) {
  /* 诊断专用：保持 metadata-only，资产尚未上传时仍能报告 GitHub 当前版本。 */
  return (await readLatestReleaseMetadata(fetch)).tag_name.slice(1);
}
