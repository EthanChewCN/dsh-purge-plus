# 0.3.0 Refactor Status

- Branch: `refactor/0.3.0`
- 基线: `0dabe8e` (0.2.5)
- Target: `0.3.0`
- Timeline: `tree-a3ea80596304e5dc`
- Detailed plan: `/Users/wheming/Documents/dsh-purge-plus/docs/current/0.3.0-progress.md`
- ADR: `/Users/wheming/Documents/dsh-purge-plus/docs/adr/0001-runtime-policy.md`

## Current phase

P0-P7 verification slice landed: runtime-policy seam, unified status panel, tiered test entry, docs structure, upstream intake workflow, new `test/verify.mjs`, version 0.3.0 build. Traceability correction is committed as `48f1af8`; Web real-host acceptance passed in an isolated profile. Desktop profile is now installed with 0.3.0 and awaits the user's restart for candidate acceptance; the 0.3.0 tag remains.

## Progress

| Phase | Status | Evidence |
|---|---|---|
| P0 baseline/ADR/plan | done | branch `refactor/0.3.0`; current docs + ADR written; commit 916faf1 |
| P1 policy read-only | done | `overlay/files/lib/runtime-policy.js` readPolicy + 29 capabilities |
| P2 policy writes/guards | done | applyPolicyChange, exclusive refusal engine, dependencies, resampleMax/thinking/auto-file/rollback guards |
| P3 unified UI | done (Web host) | `runtime-policy-panel.js` injected; old status cards removed from render; Web host shows 0.3.0/95/95, exclusive engine/compaction writes and summary sync; Desktop 0.3.0 installed, restart acceptance pending |
| P4 tests migration | in progress | 16 new tests pass; `test/legacy-migration.json`: 86 old tests = 74 migrate / 6 compat-retained / 6 retire; 6 curated legacy regressions pass |
| P5 docs restructure | in progress | `docs/current`, `docs/adr`, `docs/generated`, `docs/history/README.md` unignored; history snapshots remain local-only; generated legacy-migration page added |
| P6 upstream workflow | done | `upstream.lock.json`, `scripts/upstream.mjs`, baseline decisions, zero-diff reports |
| P7 final verification | in progress | `node test/verify.mjs --compat` EXIT=0; Web real-host smoke passed; Desktop 0.3.0 installed and awaiting restart smoke; tag pending |

## Next step

After the user restarts Desktop, run the 0.3.0 candidate smoke check, update docs/current progress, and tag 0.3.0 when clean.

## Evidence

- `node test/run.mjs`: 16 pass / 0 fail
- `node test/legacy-migration.mjs`: OK (86 old tests: 74 migrate, 6 compat-retained, 6 retire)
- `node scripts/test-safe3-parity.mjs`: 105 pass / 0 fail
- `node scripts/test-community-1912.mjs`: 144 pass / 0 fail
- `node scripts/build.mjs`: exit 0; 880 edits; `dist/dsh-purge-plus-0.3.0.tgz`
- `node scripts/upstream.mjs check`: OK
- `node scripts/gen-docs.mjs --check`: OK
- `node test/verify.mjs --compat`: EXIT=0 (16 new tests + 6 curated legacy regressions + build/docs/upstream/package)
- Web real-host: isolated `smoke` web profile with 0.3.0; page shows 0.3.0/95/95 and four policy cards; exclusive engine/compaction switches sync summary and restore; unified + 4 legacy routes 200; see `docs/current/host-acceptance-0.3.0.md`
- Desktop profile installed: `dsh-purge-plus@0.3.0` via `dsh plugin --profile desktop add file:/Users/wheming/Documents/dsh-purge-plus/dist/dsh-purge-plus-0.3.0.tgz`; dependency now points to `dist/dsh-purge-plus-0.3.0.tgz`; 284 installed files byte-identical to `dist/build/package`; running PID 46794 still has 0.2.5 in memory until the user restarts; candidate smoke pending restart

## Resume checklist

1. `git status --short --branch`
2. `git log -3 --oneline`
3. Read this file and `docs/current/0.3.0-progress.md`
4. Continue from Current phase / Next step.
