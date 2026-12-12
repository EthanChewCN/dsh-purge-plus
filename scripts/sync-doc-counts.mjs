import fs from "node:fs";
import { buildEdits, resolveRepo } from "../overlay/edits.mjs";
const all = buildEdits(resolveRepo());
const n = all.length;
const req = all.filter((e) => e.required).length;
const opt = n - req;
console.log("edits:", n, "required:", req);
for (const f of ["README.md", "README.en.md"]) {
  let s = fs.readFileSync(f, "utf8");
  const before = s;
  s = s.replace(/(\d{3}) 条锚点编辑/g, `${n} 条锚点编辑`);
  s = s.replace(/(\d{3}) anchor edits/g, `${n} anchor edits`);
  s = s.replace(/（\d{3} \/ 97 \/ 73 \/ 14 \/ 10）/g, `（${n} / 97 / 73 / 14 / 10）`);
  s = s.replace(/\(\d{3} \/ 97 \/ 73 \/ 14 \/ 10\)/g, `(${n} / 97 / 73 / 14 / 10)`);
  s = s.replace(/`required` \d{3} \/ `required:false` \d+/g, "`required` " + req + " / `required:false` " + opt);
  s = s.replace(/`required` \d{3}/g, "`required` " + req);
  s = s.replace(/(\| )\d{3}( 条锚点编辑逐条插入)/g, `$1${n}$2`);
  s = s.replace(/(\| apply )\d{3}( anchor edits)/g, `$1${n}$2`);
  s = s.replace(/(\| )\d{3}( 条锚点编辑逐条核对)/g, `$1${n}$2`);
  s = s.replace(/(\| )\d{3}( anchor edits\))/g, `$1${n}$2`);
  s = s.replace(/(Edits reach the product \(all )\d{3}/g, `$1${n}`);
  s = s.replace(/(编辑进产物（)\d{3}/g, `$1${n}`);
  s = s.replace(/^(overlay\/edits\.mjs\s+)\d{3}/gm, `$1${n}`);
  if (s !== before) { fs.writeFileSync(f, s); console.log("updated", f); }
}
let b = fs.readFileSync("scripts/build.mjs", "utf8");
b = b.replace(/\*\*\d{3} 条\*\*（required \d+ \/ required:false \d+）/g, `**${n} 条**（required ${req} / required:false ${opt}）`);
b = b.replace(/(锚点编辑：overlay\/edits\.mjs \*\*)\d{3}( 条\*\*（required )\d+( \/ required:false )\d+(）)/g, `$1${n}$2${req}$3${opt}$4`);
b = b.replace(/写 \d{3}\/\d{3}\/\d+/g, `写 ${n}/${n}/0`);
fs.writeFileSync("scripts/build.mjs", b);
console.log("build.mjs synced");