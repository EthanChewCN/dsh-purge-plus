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
  const notes = path.join(tmp, 'dist/RELEASE_NOTES.md');
  const run = (text) => {
    fs.writeFileSync(notes, text);
    const result = spawnSync(process.execPath, [path.join(tmp, 'scripts/check-release-notes.mjs')], { cwd: tmp, encoding: 'utf8' });
    return { code: result.status, out: result.stdout + result.stderr };
  };
  const validNote = '0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 修复' + String.fromCharCode(10) + String.fromCharCode(10) + '- 修复加载反馈。' + String.fromCharCode(10);
  const valid = run(validNote);
  check(valid.code === 0, '完整发布说明通过门禁', valid.out);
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
  const broken = run('0.1.999' + String.fromCharCode(10) + String.fromCharCode(10) + '## 修复' + String.fromCharCode(10) + String.fromCharCode(10) + '- 细节见 [文档](does-not-exist.md)。' + String.fromCharCode(10));
  check(broken.code === 1, '不存在的相对链接被判错', broken.out);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`${pass} 通过 / ${failed} 失败`);
process.exit(failed ? 1 : 0);
