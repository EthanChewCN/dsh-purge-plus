#!/usr/bin/env node
// Release notes CLI：在临时仓库填模板，检查正例和错误首行/空正文/缺失引用。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-notes-'));
let pass = 0;
let failed = 0;
const check = (condition, label, output) => {
  if (condition) { pass++; console.log('  ✓ ' + label); }
  else { failed++; console.error('  ✗ ' + label + ': ' + output); }
};
try {
  fs.mkdirSync(path.join(tmp, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'dist/build/package'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'scripts/check-release-notes.mjs'), path.join(tmp, 'scripts/check-release-notes.mjs'));
  fs.writeFileSync(path.join(tmp, 'dist/build/package/package.json'), JSON.stringify({ version: '0.1.999' }));
  const digest = 'a'.repeat(64);
  const sha = 'b'.repeat(64);
  fs.writeFileSync(path.join(tmp, 'dist/build/.manifest.json'), JSON.stringify({
    version: '0.1.999', revision: 999, files: 1, digest,
    tgz: { name: 'dsh-purge-plus-0.1.999.tgz', sha256: sha, content: digest },
  }));
  const sumsPath = path.join(tmp, 'dist/SHA256SUMS.txt');
  fs.writeFileSync(sumsPath, `${sha}  dsh-purge-plus-0.1.999.tgz\n`);
  fs.writeFileSync(path.join(tmp, 'dist/dsh-purge-plus-0.1.999.tgz'), 'xx');
  const notes = path.join(tmp, 'dist/RELEASE_NOTES.md');
  const run = (text) => {
    fs.writeFileSync(notes, text);
    const result = spawnSync(process.execPath, [path.join(tmp, 'scripts/check-release-notes.mjs')], { cwd: tmp, encoding: 'utf8' });
    return { code: result.status, out: result.stdout + result.stderr };
  };
  const validNote = '0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 修复' + String.fromCharCode(10) + String.fromCharCode(10) + '- 修复加载反馈，包体 2 B。' + String.fromCharCode(10);
  const valid = run(validNote);
  check(valid.code === 0, '完整发布说明通过门禁', valid.out);
  const validHashes = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 验证' + String.fromCharCode(10) + String.fromCharCode(10) + '- 包体 2 B，SHA-256 `' + sha + '`，内容指纹 `' + digest + '`。' + String.fromCharCode(10));
  check(validHashes.code === 0, '发布说明摘要与 manifest 一致时通过', validHashes.out);
  const badHash = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 验证' + String.fromCharCode(10) + String.fromCharCode(10) + '- SHA-256 `' + 'c'.repeat(64) + '`。' + String.fromCharCode(10));
  check(badHash.code === 1, '发布说明摘要与 manifest 不一致被拒', badHash.out);
  const badSize = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 验证' + String.fromCharCode(10) + String.fromCharCode(10) + '- 包体 1 B，SHA-256 `' + sha + '`。' + String.fromCharCode(10));
  check(badSize.code === 1, '发布说明包体字节数与产物不一致被拒', badSize.out);
  const mixedSize = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 验证' + String.fromCharCode(10) + String.fromCharCode(10) + '- 包体 2 B，另写 1 B。' + String.fromCharCode(10));
  check(mixedSize.code === 1, '发布说明混入错误字节数被拒', mixedSize.out);
  const missingSize = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 修复' + String.fromCharCode(10) + String.fromCharCode(10) + '- 修复加载反馈。' + String.fromCharCode(10));
  check(missingSize.code === 1, '发布说明缺少包体字节数被拒', missingSize.out);
  const template = fs.readFileSync(path.join(ROOT, 'docs/RELEASE-TEMPLATE.md'), 'utf8').split('0.2.0').join('0.1.999');
  const rawTemplate = run(template);
  check(rawTemplate.code === 1, '只换版本的模板仍因占位被拒', rawTemplate.out);
  const heading = run('# 0.1.999' + String.fromCharCode(10) + '修复加载反馈。');
  check(heading.code === 1, '标题格式的首行被判错', heading.out);
  const empty = run('0.1.999' + String.fromCharCode(10));
  check(empty.code === 1, '空正文被判错', empty.out);
  const missing = run('0.1.999' + String.fromCharCode(10) + '参见 CHANGELOG。');
  check(missing.code === 1, '不存在的变更日志引用被判错', missing.out);
  const oldVer = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 升级步骤' + String.fromCharCode(10) + String.fromCharCode(10) + '- 升级到 0.1.432。' + String.fromCharCode(10));
  check(oldVer.code === 1, '旧版升级指引被判错', oldVer.out);
  const oldVer03 = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 升级步骤' + String.fromCharCode(10) + String.fromCharCode(10) + '- 升级到 0.3.5。' + String.fromCharCode(10));
  check(oldVer03.code === 1, '0.3.x 旧版本号同样被判错', oldVer03.out);
  const broken = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 修复' + String.fromCharCode(10) + String.fromCharCode(10) + '- 细节见 [文档](does-not-exist.md)。' + String.fromCharCode(10));
  check(broken.code === 1, '不存在的相对链接被判错', broken.out);
  fs.writeFileSync(sumsPath, `${'d'.repeat(64)}  dsh-purge-plus-0.1.999.tgz\n`);
  const badSums = run(validNote);
  check(badSums.code === 1, 'SHA256SUMS 不指向当前产物被拒', badSums.out);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${pass} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
