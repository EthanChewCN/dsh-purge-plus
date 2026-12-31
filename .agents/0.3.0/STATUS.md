# 0.3.0 Refactor Status

- Branch: `refactor/0.3.0`
- 基线: `0dabe8e` (0.2.5)
- Target: `0.3.0`
- Timeline: `tree-a3ea80596304e5dc`
- Detailed plan: `/Users/wheming/Documents/dsh-purge-plus/docs/current/0.3.0-progress.md`
- ADR: `/Users/wheming/Documents/dsh-purge-plus/docs/adr/0001-runtime-policy.md`

## Current phase

P0-P7 verification slice landed: runtime-policy seam, unified status panel, tiered test entry, docs structure, upstream intake workflow, new `test/verify.mjs`. User restarted Desktop 0.3.0 and gave five UI corrections; the 0.3.1 candidate now has deep-blue summary dots, responsive policy grids, multi-column advanced options, readable refusal-engine labels and human dependency reasons. Web real-host recheck passed in an isolated profile; Desktop profile is installed with 0.3.1 and awaits the user's restart for re-acceptance; the 0.3.x tag remains.

## Progress

| Phase | Status | Evidence |
|---|---|---|
| P0 baseline/ADR/plan | done | branch `refactor/0.3.0`; current docs + ADR written; commit 916faf1 |
| P1 policy read-only | done | `overlay/files/lib/runtime-policy.js` readPolicy + 29 capabilities |
| P2 policy writes/guards | done | applyPolicyChange, exclusive refusal engine, dependencies, resampleMax/thinking/auto-file/rollback guards |
| P3 unified UI | done (Web host), Desktop 0.3.1 restart pending | `runtime-policy-panel.js` injected; old status cards removed; 0.3.1 adds 5-column summary pills with `#2563eb` dots, 4-column policy tiles at 1800 wide, multi-column advanced grids, readable engine labels and dependency reasons; Web host verified; Desktop 0.3.1 installed |
| P4 tests migration | in progress | 16 new tests pass; `test/legacy-migration.json`: 86 old tests = 74 migrate / 6 compat-retained / 6 retire; 6 curated legacy regressions pass |
| P5 docs restructure | in progress | `docs/current`, `docs/adr`, `docs/generated`, `docs/history/README.md` unignored; history snapshots remain local-only; generated legacy-migration page added |
| P6 upstream workflow | done | `upstream.lock.json`, `scripts/upstream.mjs`, baseline decisions, zero-diff reports |
| P7 final verification | in progress | `node test/verify.mjs --compat` EXIT=0 on 0.3.1; Web real-host recheck passed; Desktop 0.3.1 installed and awaiting restart recheck; tag pending |

## Next step

After the user restarts Desktop, recheck the 0.3.1 policy panel UI (blue dots, wide layout, readable labels/reasons), update docs/current progress, and tag the 0.3.x release when clean.

## Evidence

- `node test/run.mjs`: 16 pass / 0 fail
- `node test/legacy-migration.mjs`: OK (86 old tests: 74 migrate, 6 compat-retained, 6 retire)
- `node scripts/test-safe3-parity.mjs`: 105 pass / 0 fail
- `node scripts/test-community-1912.mjs`: 144 pass / 0 fail
- `node scripts/build.mjs`: exit 0; 880 edits; `dist/dsh-purge-plus-0.3.0.tgz`
- `node scripts/upstream.mjs check`: OK
- `node scripts/gen-docs.mjs --check`: OK
- `node test/verify.mjs --compat`: EXIT=0 on 0.3.1 (16 new tests + 6 curated legacy regressions + build/docs/upstream/package)
- Web real-host: isolated `smoke` web profile with 0.3.0; page shows 0.3.0/95/95 and four policy cards; exclusive engine/compaction switches sync summary and restore; unified + 4 legacy routes 200; see `docs/current/host-acceptance-0.3.0.md`
- Web 0.3.1 UI recheck: isolated `smoke` web profile; 5 summary pills (computed dot `rgb(37,99,235)`), 4-column policy grid at 1800×1052, readable labels/reasons, no raw `refusal.engine=` / `rollback.auto` hints; temporary host stopped and `/tmp/dsh-purge-031-smoke` removed
- Desktop profile installed: `dsh-purge-plus@0.3.1` via `dsh plugin --profile desktop add file:/Users/wheming/Documents/dsh-purge-plus/dist/dsh-purge-plus-0.3.1.tgz`; dependency points to `dist/dsh-purge-plus-0.3.1.tgz`; 284 installed files byte-identical to `dist/build/package`; running Desktop still has 0.3.0 in memory until the user restarts; 0.3.1 recheck pending restart

## Resume checklist

1. `git status --short --branch`
2. `git log -3 --oneline`
3. Read this file and `docs/current/0.3.0-progress.md`
4. Continue from Current phase / Next step.
