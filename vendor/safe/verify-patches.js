/**
 * 补丁完整性自检。
 *
 * 用法：`node verify-patches.js`
 *
 * 判读：退出码 0 = 全部检查通过；非 0 = 至少一项失败，失败项逐条打印。
 *
 * 两处容易踩的坑（本脚本已处理）：
 *   1. 仓库里补丁的字段结构**新旧并存** —— 早期用 `patterns` + `replace`，
 *      后来的用 `replacements`。只认后者会把 7 条合法补丁误报成错误。
 *      归一化走 `lib/core.js` 导出的 `patchReplacements`（唯一权威实现），
 *      不在本脚本里另抄一份。归一化**只**决定「怎么取到替换项」，
 *      真实缺 `pattern` / 缺 `replace` 的条目照旧报出 —— 不放松任何检查。
 *   2. 所有检查都必须跑完再决定退出码。曾有的「第一条失败就 process.exit(1)」
 *      会让后面四项检查永远不可达 —— 一个只报前半段的检查脚本比全跑的更危险。
 */
import { ALL_PATCHES, patchReplacements } from './lib/core.js'

const p = ALL_PATCHES
console.log('=== PATCHES INTEGRITY CHECK ===\n')

const errors = []
const warns = []

/* 1. 每个补丁的必要字段 + 每个替换项的字段 */
p.forEach((patch, idx) => {
  if (!patch.id || patch.id < 0) errors.push(`[${idx}] missing/invalid id`)
  if (!patch.name) errors.push(`[${idx}] missing name`)
  if (!patch.file && !patch.files) errors.push(`[${idx}] missing file/files`)
  if (!Array.isArray(patch.replacements) && !Array.isArray(patch.patterns)) {
    errors.push(`[${idx}] missing replacements/patterns`)
  }
  const rows = patchReplacements(patch)
  if (rows.length === 0) errors.push(`[id:${patch.id}] has no replacement entries`)
  rows.forEach((r, ridx) => {
    if (!r.pattern) errors.push(`[id:${patch.id}] replacement[${ridx}] missing pattern`)
    if (r.replace === undefined) errors.push(`[id:${patch.id}] replacement[${ridx}] missing replace`)
  })
})

/* 2. ID 重复 */
const ids = p.map((x) => x.id)
const duplicates = ids.filter((id, i) => ids.indexOf(id) !== i)
if (duplicates.length > 0) errors.push(`Duplicate IDs: ${[...new Set(duplicates)].join(', ')}`)

/* 3. skipIfMarked 必须配 markers */
const withSkipNoMarkers = p.filter((x) => x.skipIfMarked && (!x.markers || x.markers.length === 0))
if (withSkipNoMarkers.length > 0) warns.push(`skipIfMarked but no markers: ${withSkipNoMarkers.map((x) => x.id).join(', ')}`)

/* 4. 关键补丁必须存在 */
const critical = [55, 100, 101, 102]
for (const id of critical) {
  const patch = p.find((x) => x.id === id)
  if (!patch) errors.push(`Critical patch ${id} not found`)
  else console.log(`✅ Patch ${id}: ${patch.name} (${patch.file || patch.files})`)
}

console.log('')
if (errors.length > 0) {
  console.log('❌ ERRORS (' + errors.length + '):')
  errors.forEach((e) => console.log('  ' + e))
} else {
  console.log('✅ All patches have required fields')
  console.log('✅ No duplicate IDs')
}
if (warns.length > 0) warns.forEach((w) => console.log('⚠️  ' + w))

console.log('\n📊 Summary:')
console.log('  Total patches:', p.length)
console.log('  Required (optional:false):', p.filter((x) => !x.optional).length)
console.log('  Optional (optional:true):', p.filter((x) => x.optional).length)
console.log('  Guarded (skipIfMarked + markers):', p.filter((x) => x.skipIfMarked && Array.isArray(x.markers) && x.markers.length > 0).length)
console.log('  Surface-scoped (surfaces):', p.filter((x) => Array.isArray(x.surfaces) && x.surfaces.length > 0).length)
console.log('  Note: 运行期状态 applied / already / pattern_not_found / missing_file 由 rollupPatchStatus() 分开统计（硬匹配、软跳过、写后校验失败互不混计）。')

console.log('')
if (errors.length > 0) {
  console.log('❌ ' + errors.length + ' check(s) failed.')
  process.exit(1)
}
console.log('✅ All checks passed. Plugin can proceed.')
