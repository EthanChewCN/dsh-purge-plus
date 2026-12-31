# 0.3.0 Refactor Status

- Branch: `refactor/0.3.0`
- 基线: `0dabe8e` (0.2.5)
- Target: `0.3.0`
- Timeline: `tree-a3ea80596304e5dc`
- Detailed plan: `/Users/wheming/Documents/dsh-purge-plus/docs/refactor/23-0.3.0-runtime-policy-refactor.md`
- ADR: `/Users/wheming/Documents/dsh-purge-plus/docs/refactor/24-0.3.0-runtime-policy-adr.md`

## Current phase

P1/P2 runtime-policy seam implemented and contract-tested; unified UI panel injected. Next: route/UI real-host verification, then tests/docs restructure.

## Progress

| Phase | Status | Evidence |
|---|---|---|
| P0 baseline/ADR/plan | done | branch `refactor/0.3.0`; docs/refactor/23 & 24 written; commit 916faf1 |
| P1 policy read-only | done | `overlay/files/lib/runtime-policy.js` readPolicy + 29 capabilities |
| P2 policy writes/guards | done | applyPolicyChange, exclusive refusal engine, dependencies, resampleMax/thinking/auto-file/rollback guards |
| P3 unified UI | in progress | `runtime-policy-panel.js` injected; old status cards removed from render; build syntax OK |
| P4 tests migration | in progress | `test/contract/runtime-policy.test.mjs` 9/9; old tests still passing |
| P5 docs restructure | pending | |
| P6 upstream workflow | pending | |
| P7 final verification | pending | |

## Next step

Verify `/dsh-purge-plus/policy` route and unified panel against a temporary host; then migrate test/doc structure and upstream workflow.

## Evidence

- `node --test test/contract/runtime-policy.test.mjs`: 9 pass / 0 fail
- `node scripts/test-safe3-parity.mjs`: 105 pass / 0 fail
- `node scripts/test-community-1912.mjs`: 144 pass / 0 fail
- `node scripts/build.mjs`: syntax + 880 edits OK; packaging stops only because existing `dist/dsh-purge-plus-0.2.5.tgz` is from the pre-refactor package (version bump pending)

## Resume checklist

1. `git status --short --branch`
2. `git log -3 --oneline`
3. Read this file and `docs/refactor/23-0.3.0-runtime-policy-refactor.md`
4. Continue from Current phase / Next step.
