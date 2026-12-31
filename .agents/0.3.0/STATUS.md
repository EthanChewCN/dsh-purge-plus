# 0.3.0 Refactor Status

- Branch: `refactor/0.3.0`
- 基线: `0dabe8e` (0.2.5)
- Target: `0.3.0`
- Timeline: `tree-a3ea80596304e5dc`
- Detailed plan: `/Users/wheming/Documents/dsh-purge-plus/docs/current/0.3.0-progress.md`
- ADR: `/Users/wheming/Documents/dsh-purge-plus/docs/adr/0001-runtime-policy.md`

## Current phase

P0-P7 verification slice landed: runtime-policy seam, unified status panel, tiered test entry, docs structure, upstream intake workflow, new `test/verify.mjs`, version 0.3.0 build. Final host/UI verification and commit remain.

## Progress

| Phase | Status | Evidence |
|---|---|---|
| P0 baseline/ADR/plan | done | branch `refactor/0.3.0`; current docs + ADR written; commit 916faf1 |
| P1 policy read-only | done | `overlay/files/lib/runtime-policy.js` readPolicy + 29 capabilities |
| P2 policy writes/guards | done | applyPolicyChange, exclusive refusal engine, dependencies, resampleMax/thinking/auto-file/rollback guards |
| P3 unified UI | done (code) | `runtime-policy-panel.js` injected; old status cards removed from render; build syntax OK |
| P4 tests migration | done (first slice) | `test/run.mjs` + manifest; 13/13 new tests; legacy regression 105+144+52+60+34+54 pass |
| P5 docs restructure | done | `docs/current`, `docs/adr`, `docs/generated`, `docs/history`; old audit/refactor archived |
| P6 upstream workflow | done | `upstream.lock.json`, `scripts/upstream.mjs`, baseline decisions, zero-diff reports |
| P7 final verification | in progress | `node test/verify.mjs --compat` EXIT=0; 0.3.0 build OK; real host/UI smoke pending |

## Next step

Finish real host/UI smoke check (policy panel + policy route), update docs/current progress, commit and tag 0.3.0 when clean.

## Evidence

- `node test/run.mjs`: 13 pass / 0 fail
- `node scripts/test-safe3-parity.mjs`: 105 pass / 0 fail
- `node scripts/test-community-1912.mjs`: 144 pass / 0 fail
- `node scripts/build.mjs`: exit 0; 880 edits; `dist/dsh-purge-plus-0.3.0.tgz`
- `node scripts/upstream.mjs check`: OK
- `node scripts/gen-docs.mjs --check`: OK
- `node test/verify.mjs --compat`: EXIT=0 (13 new tests + 6 curated legacy regressions + build/docs/upstream/package)

## Resume checklist

1. `git status --short --branch`
2. `git log -3 --oneline`
3. Read this file and `docs/current/0.3.0-progress.md`
4. Continue from Current phase / Next step.
