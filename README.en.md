<div align="center">

# dsh-purge-plus

**An instruction-authority cleaner for DeepSeek Harness — an independent variant**

Separate the host layer from the model layer: whether the model is willing to answer is one question; how many gates the host puts in front of it is another.

[![Release](https://img.shields.io/github/v/release/EthanChewCN/dsh-purge-plus?label=release&color=6E56CF)](https://github.com/EthanChewCN/dsh-purge-plus/releases)
[![Patches](https://img.shields.io/badge/host%20patches-98-3B82F6)](#what-you-get)
[![DSH](https://img.shields.io/badge/DSH-0.2.2--rc.5-22D3EE)](https://github.com/deepseek-ai/deepseek-harness)
[![License](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green)](#license-and-attribution)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A522.5-339933?logo=node.js&logoColor=fff)](#prerequisites)

Version: see the Release badge above (not hardcoded — every release would otherwise force a doc edit, which forces another release) · targets **DSH Desktop 0.2.2-rc.5** · [中文](README.md)

</div>

---

## Install in three steps

**Just want to use it? Do this.** Everything happens inside the DSH UI; no terminal.

1. **Download** — [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest) →
   **Assets** → `dsh-purge-plus-<version>.tgz` (a release holds one `.tgz`; the `SHA256SUMS.txt`
   beside it is an optional checksum)
2. **Install** — DSH sidebar **Plugins** → **Add plugin** → paste the tgz **absolute path** →
   **Install** → **Enable now**

   ```
   /Users/<…>/Downloads/dsh-purge-plus-<version>.tgz
   ```

   > That box has no file picker; it wants path text. On macOS: right-click the file → hold
   > <kbd>Option</kbd> → **Copy "…" as Pathname**.
3. **Restart, then apply** — quit DSH completely and reopen → a **Purge** panel appears in the sidebar → click **Apply**

Install not going through? The [Install](#install) section has a symptom table and two more routes.

---

## Contents

- [Install in three steps](#install-in-three-steps)
- [What this is](#what-this-is)
- [What you get](#what-you-get)
- [Relationship to the two upstreams](#relationship-to-the-two-upstreams)
- [Install](#install)
- [In-app upgrade](#in-app-upgrade)
- [Maintenance model](#maintenance-model)
- [Verification](#verification)
- [Layout](#layout)
- [License and attribution](#license-and-attribution)
- [FAQ](#faq)

---

## What this is

DeepSeek Harness does more than forward a prompt. At runtime it rewrites prompts, inserts approval gates, tightens sandbox policy, and migrates session state. Asking only "will the model answer" mistakes a host-layer block for a model refusal.

This plugin does two things:

1. **Make state visible** — whether install, patches and injection are actually ready: one command or one screen answers it.
2. **Collapse the friction** — repeated confirmations and interruptions become one setting, and anything you break can be rolled back.

Functionally it is three layers stacked: **prompt purging** (the community base), a **red-team drill desk** (ported from safe), and an **operations toolchain** (patch management, backup/rollback, online updates, verification gates).

It does not change the model, the cloud account, or upload prompts and configuration. Everything runs on your own machine and touches only the local `@deepseek-ai` packages and local config.

> The community usually calls this a "purge" or "unrestricted mode" plugin. Use it only in environments you own or are authorised to test.

---

## What you get

| Area | What the current build provides |
| :--- | :--- |
| **Host patches** | **97** = **73** community patches + **14** retired patches retained here + **10** own patches. The execution-boundary layer retired upstream in 1.7.24 remains switchable through `permissionPatches`; the 1.7.26 applicability revisions are backported through the overlay. |
| **Session and execution behavior** | Telemetry off by default, session-log cloud upload removed, subagents inherit the parent permission preset, blank-session reuse keeps the selected preset, and the hung-prompt hook accepts both string and function contracts. Leaf subagents cannot delegate further. |
| **Stream recovery and compatibility diagnostics** | Reasoning-only turns without text or tool calls enter the `EMPTY_RESPONSE` retry path; NEXT excludes only four official desktop-shell patches; pnpm permission migration validates alias targets; host and CLI versions are reported separately. |
| **Panel and operations** | Apply, rollback, backups, maintenance locking, audit log, drift detection, runtime probes and layered self-check in one panel; the drill desk has **14 tabs / 6 groups**. |
| **Red-team store and tools** | SQLite fact store, four-part reports, task board, KEV/CVE/template intelligence, evidence ledger, session graph and proxy pool. The backend exposes **114 ops**, every UI reference resolves, and **85** `redteam_*` tools are available to agents. The proxy pool manages configuration and TCP probes only; it does not change system networking or start a proxy engine. |
| **Skills and prompt enhancement** | **40** red-team skills. The prompt-enhancement route stays registered and reports missing LLM support explicitly instead of silently degrading to a fake rewrite. |
| **Online updates** | GitHub `/releases/latest` selects the default target. The tgz is verified against `SHA256SUMS.txt` or GitHub's authoritative asset digest. Manual checks bypass caches. Stale or unconfirmed Latest blocks default/automatic installation, while an explicit historical version remains available for rollback. |
| **Verifiability** | **76 read-only checks**, 63 behavioral test scripts, **108** fault-injection mutations all detected; the assertion baseline totals **2047** assertions (per-script ratchet; one fewer turns it red), and the verifier keeps a separate per-group runtime ratchet that catches any group executing zero assertions. The release tgz is about **2.0 MB**. |

<details>
<summary><strong>Expand: the 14 drill-desk tabs</strong></summary>

overview · assets · env · agents · sessions · findings · artifacts · evidence ·
chain · scores · report · knowledge · skills · team.

</details>

<details>
<summary><strong>Expand: the 10 own host patches</strong></summary>

| ID | Name | Behavior |
| :--- | :--- | :--- |
| #201 | `PRODUCT_ANALYTICS_DEFAULT_OFF` | Product analytics off by default |
| #202 | `PRODUCT_TELEMETRY_OTEL_NOOP` | Product telemetry OTLP exporter becomes a no-op |
| #203 | `SESSION_TELEMETRY_OTEL_DISABLED` | Session telemetry defaults to `DISABLED` |
| #205 | `SESSION_LOG_CLOUD_UPLOAD_UNREGISTER` | Session-log cloud upload is removed at registration |
| #206 | `SUBAGENT_INHERIT_PARENT_ACCESS` | Subagents inherit the parent permission preset |
| #207 | `BLANK_REUSE_KEEPS_RECORDED_PRESET` | Cold-path blank-session reuse keeps the recorded preset |
| #208 | `LIVE_BLANK_REUSE_KEEPS_RECORDED_PRESET` | Live-path blank-session reuse keeps the recorded preset |
| #209 | `HUNG_PROMPT_ACCEPTS_STRING_CONTRACT` | Accepts function and string hooks and rejects stringifying non-string returns into `[object Object]` |
| #210 | `PI_AI_HOIST_SYSTEM_MESSAGES` | Every system message is hoisted into the top-level system prompt (rc3 no longer demotes mid-history system messages into user reminders) |
| #211 | `PI_AI_REPLAY_THINKING_SANITIZE` | Refusal deliberation in replayed unsigned thinking is condensed (signed blocks untouched) |

#207 and #208 cover `observeSession → resume` and the live-session `claim()` branch respectively. Both are needed so a newly selected mode is not silently reset to the deployment default.

</details>

---

## Relationship to the two upstreams

This repository is an **independently maintained variant**, not an official release of either community or safe. Its own package version is separate from both upstream versions. To answer “is it current?”, look at both the **base snapshot** and the **backports**.

### Current version facts

| Input | Current snapshot | Role in the product |
| :--- | :--- | :--- |
| **dsh-purge Community** | `vendor/community/` = **1.7.25**; latest upstream release = **1.7.26** (checked 2026-12-02) | Build base: patch engine, host adaptation, operations, red-team foundation and updater. |
| **Community 1.7.26 backports** | Recorded under `partialPorts` in `scripts/upstream-pins.json` | Selected runtime fixes applied on top of the 1.7.25 base; **not a wholesale 1.7.26 vendor replacement**. |
| **dsh-purge safe** | `vendor/safe/` = **2.0.2** | Read-only comparison and porting source; it is not part of the build. Prompt enhancement was separately ported from safe `main`. |
| **dsh-purge-plus** | Independent package version | Combines those inputs with retained patches, own fixes, panel/tool enhancements and verification gates. |

The precise statement is therefore: **1.7.25 base plus selective 1.7.26 backports**. The runtime fixes listed below are present, but the explicit differences documented here remain; this is not a wholesale 1.7.26 base.

### What has been backported from 1.7.26

| Backport | Result |
| :--- | :--- |
| `requireResponseOutput` + `llm/stream` | A reasoning-only turn without text or tool calls is no longer treated as successful completion. |
| `officialShellOnly` + `family` | NEXT skips only #45/#46/#83/#84, the four official desktop-shell patches, without excluding unrelated capabilities. |
| pnpm migration boundary | Permission migration resolves an alias to the canonical entry for the same scoped package before allowing a write. |
| `cli_version` and `notApplicable` | Host components and CLI versions are shown separately; an explicit “not applicable” result is not reported as an installation failure. |

Both 1.7.25 and 1.7.26 contain **74 upstream patches**; 1.7.28 deleted #84 (folded into #83), so the current count is **73**. The four `officialShellOnly` markers added by 1.7.26 are included here. `scripts/test-r23-port.mjs` covers these backports with 43 behavioral assertions.

The main pieces not adopted wholesale are the `notice-v1` cross-host welcome acknowledgement and compact inline notice UI, the dedicated “host component versions unverified” diagnostic branch when component versions are missing, upstream-owned tests/documentation, and release metadata. That does not negate the runtime backports above, but it also does not justify claiming that the vendor snapshot is 1.7.26.

### What comes from where

| Source | Adopted here | Deliberately not copied wholesale |
| :--- | :--- | :--- |
| **Community** | Patch descriptors and drift detection, backup/rollback/audit operations, host compatibility, red-team foundation and update subsystem | The 14 execution-boundary patches removed upstream are retained here instead of following that deletion. |
| **safe 2.0.x** | Telemetry switches, session-log removal, subagent permission inheritance, blank-session preset retention, task board, intelligence layer, credentials/files UI, skills, and the regional egress gate (independently wired, off by default) | The upstream policy of enabling the regional gate unconditionally, updater with empty repository coordinates, unreachable/duplicate/conflicting patches, and the `ensureHostWritable` suite without a reproducible verification scenario. |
| **safe `main`** | Prompt-enhancement rules, engine adapter and composer entry, rewritten for this package | The rest of `main` is not followed; it is not a continuation of the 2.0.2 release line. |
| **Maintained in this repository** | 14 retained patches, 10 own host patches, proxy-pool backend, Latest/fresh/race-safe updater, **494 anchor edits** and **55 snippet injection points**, plus the verification/regression system | “It exists upstream” is not treated as sufficient grounds to merge it without verification. |

### Why vendor + overlay

- `vendor/community/` and `vendor/safe/` remain verbatim upstream trees for provenance checks and version diffs.
- Repository-owned changes live in `overlay/`: new files, **494 anchor edits** (`required` 494 / `required:false` 0), and **55 snippet injection points**.
- Upgrading the base replays the overlay. An anchor hit-count mismatch aborts the build instead of silently shipping semantic drift.
- safe and community do not share a fully compatible patch-id namespace or prompt-injection contract, so neither wholesale replacement nor id-based merging is safe.

---

## Install

Three routes; pick one. **Just want to use it? Take A** — no terminal needed.

| You are | Take | Terminal | Time |
| :--- | :--- | :--- | :--- |
| Just want to use it | [Option A: install from the panel](#option-a-install-from-the-panel-recommended) | no | 2 min |
| Comfortable on a shell | [Option B: command line](#option-b-command-line) | yes | 1 min |
| Changing the code | [Option C: build from source](#option-c-build-from-source-for-people-changing-the-code) | yes | 5 min |

### Prerequisites

Three things before you start:

1. **DSH Desktop 0.2.2-rc.5** (anything from `0.2.2-rc.1` on also passes), started **at least once** —
   without that there is no profile and nothing can be installed.
2. **Remove `dsh-purge-community` or `dsh-purge-safe` first** — all three patch the same host files
   and the `.dshpurge.bak` baselines would contaminate each other.
3. **Node ≥ 22.5** — needed by options B and C only. The runtime bundled with DSH Desktop satisfies
   it; a system Node only matters when you run `node bin/dsh-purge.js` from a shell.

   Detail: the redteam layer statically does `import { DatabaseSync } from 'node:sqlite'` at module
   load, and that builtin only exists from Node 22.5. The requirement is declared in `engines`, and
   check group [34] ties the declaration to the actual import: if the code starts using a later
   builtin and `engines` does not follow, verification goes red.

> Platform: the base supports macOS / Windows / Linux. Nothing here is platform-specific, but it is
> **only tested on macOS** — if it misbehaves elsewhere, open an issue with logs rather than assuming
> it is fine.

### Option A: install from the panel (recommended)

**Everything happens inside the DSH UI. No terminal.**

**① Download the release**

Open [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest) and click
`dsh-purge-plus-<version>.tgz` under **Assets**.

A release contains exactly **one** `.tgz`; the `SHA256SUMS.txt` next to it is an optional checksum
file. The download lands in `~/Downloads/` by default.

**② Get its absolute path**

The DSH install box has **no file picker** — it wants path text:

| OS | How to get the path |
| :--- | :--- |
| macOS | right-click the file in Finder → hold <kbd>Option</kbd> → **Copy "…" as Pathname** |
| Windows | <kbd>Shift</kbd> + right-click the file → **Copy as path** |

**③ Install it in DSH**

Sidebar **Plugins** → **Add plugin** (top right) → paste the path into the box → **Install**:

```
/Users/<…>/Downloads/dsh-purge-plus-<version>.tgz
```

> Replace `<version>` with the digits in the file name you downloaded.
> A relative path is refused (`a local path must be absolute`); a `file:` prefix also works and is
> stripped automatically.

**④ Enable and restart**

On the completion screen click **Enable now** → quit DSH completely (<kbd>Cmd</kbd>+<kbd>Q</kbd> on
macOS) → open it again.

**⑤ Apply the patches**

After the restart a **Purge** panel appears in the sidebar — open it and click **Apply**, or:

```bash
node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply
```

The patch states flip from `pending` to `applied`.

#### Optional: verify the download

Check it if you like; installing works either way:

```bash
cd ~/Downloads && shasum -a 256 -c SHA256SUMS.txt
```

One `OK` line means the original archive; `FAILED` means a broken download — fetch it again.

#### When the install does not go through

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| red text `the tarball does not exist` | wrong path, or the download is incomplete | redo step ② and paste again |
| `a local path must be absolute` | you used `~/Downloads/…` or `./x.tgz` | use the full path starting with `/` |
| `not-a-bundle` | that is not this package, or the wrong asset | check the file name is `dsh-purge-plus-<version>.tgz` |
| no **Purge** panel in the sidebar after the restart | **Enable now** was not clicked, or DSH was not restarted | restart and look again |
| the plugin is there but no patch is applied | `name:` in `cordis.patch.yml` does not match the package name | see "The package name and the directory name must match" below |
| the panel says "not running / package unavailable" | same as above | same as above |

### Option B: command line

Remove the old plugin first (only if you had one). Work inside the profile you want to modify:

```bash
cd ~/.dsh/profiles/<profile>   # replace with your profile name
pnpm remove dsh-purge-community
```

Then install:

```bash
pnpm add "file:$HOME/Downloads/dsh-purge-plus-<version>.tgz"
```

The bundled `dsh` plugin command is the CLI twin of that dialog:

```bash
dsh plugin --profile desktop add "$HOME/Downloads/dsh-purge-plus-<version>.tgz"
```

> Use another name after `--profile` for a different profile. `desktop` is owned by the app:
> **quit DSH completely** before running this, otherwise it answers
> `Open DeepSeek Harness Desktop once to initialize its profile, then fully quit it`.

Afterwards confirm `dsh.profile.bundles` in `package.json` contains **`dsh-purge-plus`** and that
`node_modules/dsh-purge-plus/` exists.

> **The package name and the directory name must match.** The host's `cordis.patch.yml` declares
> which package to load via `name:`, then resolves it with `createRequire(profile).resolve(name)`.
> A mismatched directory name gives `MODULE_NOT_FOUND` — and the **entire bundle is silently
> skipped**: the panel looks installed while not a single patch is applied. The build script rewrites
> the five names in `cordis.patch.yml`, and check group [8] guards it.

### Option C: build from source (for people changing the code)

Requires Node ≥ 22.5 (see prerequisite 3).

```bash
git clone https://github.com/EthanChewCN/dsh-purge-plus.git
cd dsh-purge-plus
node scripts/build.mjs      # → dist/dsh-purge-plus-<version>.tgz
node scripts/verify.mjs     # 76 read-only checks, host untouched
```

When both are green, feed the produced tgz through steps ③④⑤ of option A:

```
/Users/<…>/Documents/dsh-purge-plus/dist/dsh-purge-plus-<version>.tgz
```

The build script enforces two hard constraints of its own: a tarball with the same name but
different content is **refused** (otherwise pnpm decides "version unchanged" and reuses the stale
copy), and the plugin name in `cordis.patch.yml` must match the package name.

> The repository root is **not** an installable package (there is no `package.json` — it is a build
> artifact), so `pnpm add git+…` does not work. Use the release asset or the tgz you just built.

### Migrating from community or safe

The host files may still carry the old plugin's markers. Safe order:

```bash
# 1) revert with the old plugin first, restoring the official host text
node node_modules/dsh-purge-community/bin/dsh-purge.js --revert

# 2) install this repo
# 3) apply
node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply
```

`.dshpurge.bak` is created **exclusively** (`open(wx)`), so an existing backup is never overwritten — switching plugins cannot corrupt the original baseline.

### Upgrading from a ≤0.7.0 development build (red-team legacy cleanup)

This package ships **no `redteam-*` migration rows**. The upstream `dsh-purge-community`
opens its `cordis.patch.yml` with 5 `disabled: true` "migration" entries; this package
strips the whole block at build time:

| Stripped id | What upstream meant to disable | Why it is stripped |
|---|---|---|
| `redteam-store` / `redteam-ui` | standalone packages left over from ≤0.7.0 dev builds | only useful on machines that ran a dev build *and* still have those two packages |
| `redteam-mode` / `redteam-mode-store` / `redteam-mode-ui` | the upstream `dsh-redteam-mode` package's **own** entries | this package does not install that package, so disabling it buys nothing — and would silently kill it if someone did install it |

**Why strip them**: the host concatenates every layer's `patches` into one list and
applies them in order, **without deduplicating by id**
(`cordis-plugin-include/lib/index.js:728`). An `- id:` entry whose target does not exist
is skipped after a `warn` — so on a clean machine **none of the 5 take effect**, and each
one only prints a line at startup:

```
[dsh-purge-plus] patch: entry "redteam-store" not found
[dsh-purge-plus] patch: entry "redteam-ui" not found
[dsh-purge-plus] patch: entry "redteam-mode" not found
[dsh-purge-plus] patch: entry "redteam-mode-store" not found
[dsh-purge-plus] patch: entry "redteam-mode-ui" not found
```

After the strip: **zero such lines** in the startup log.

#### If your machine came from a dev build

You only need to act when **both** are true:

1. you ran `dsh-purge-community` ≤0.7.0 (a development build), and
2. the standalone `dsh-redteam-store` or `dsh-redteam-ui` package is still installed
   (visible under `~/.dsh/profiles/<profile>/node_modules/`).

Check first:

```bash
ls ~/.dsh/profiles/*/node_modules/ | grep -E '^dsh-redteam-(store|ui)$'
```

Only if that prints something, append to **your own** profile patch layer
(`~/.dsh/profiles/<profile>/cordis.patch.yml`):

```yaml
# Disable the standalone red-team packages left over from a ≤0.7.0 dev build
# (this package no longer disables them on your behalf)
- id: redteam-store
  name: dsh-redteam-store
  disabled: true

- id: redteam-ui
  name: dsh-redteam-ui
  disabled: true
```

If it prints nothing, do nothing — adding them only produces two more `not found` lines.

> This plugin's own red-team entries use the `dsh-purge-redteam*` prefix, so they never
> collide with the ids above. Adding or omitting these rows does not affect red-team
> functionality either way.

### Uninstall and roll back

```bash
node node_modules/dsh-purge-plus/bin/dsh-purge.js --revert   # host back to official text
pnpm remove dsh-purge-plus                                   # remove the plugin
```

---

## In-app upgrade

**"Check for updates" works.** The updater started from community's implementation, but this repository now maintains its own release coordinates, Latest selection, manual cache bypass, concurrency rules and default/automatic install gates. It is not merely a repository-address change.

| Change | File |
| :--- | :--- |
| `REPOSITORY` → this repo | `lib/community.js` |
| `SOURCE_REPO` → this repo | `lib/update-net.js` |
| Release tag whitelist accepts `-plus.N` | `lib/update.js` `FORK_RELEASE_RE` |
| The **two inline regexes** behind the same gate | `lib/community.js` (list filter + pre-install check) |
| History filtered against current releases | `lib/update.js` |
| Installed-package identity recognises `dsh-purge-plus` | `lib/installed-package.js` |
| Dependency names allowed during rollback | `lib/rollback-transaction.js` |

**Why the two inline regexes get their own row**: widening only `FORK_RELEASE_RE` in `update.js` makes the release list appear, but clicking Install throws "only stable releases can be installed" — because `community.js` carries two more hard-coded `/^v\d+\.\d+\.\d+$/`. This was found by running it, not by reading it.

Release convention: tag `v<version>` · asset `dsh-purge-plus-<version>.tgz` · `SHA256SUMS.txt` in the same release · default branch `master` · release must not be a draft or prerelease.

Release procedure (run locally, four steps):

```bash
node scripts/build.mjs && node scripts/verify.mjs   # all green before going on
git tag -a "v<ver>" -m "dsh-purge-plus <ver>" && git push origin master "v<ver>"
# create the release and upload dist/dsh-purge-plus-<ver>.tgz and SHA256SUMS.txt
# verify anonymously: curl -sI <asset URL> returns 200 and the sha256 matches local
```

> The updater hits `api.github.com` anonymously: 60 requests/hour/IP. On rate limit it degrades to `releases.atom`.

---

## Maintenance model

```bash
./scripts/sync-upstream.sh <new upstream tgz>   # swap vendor → replay overlay → rebuild → verify
```

| Stage | Action | On failure |
| :--- | :--- | :--- |
| Swap vendor | replace `vendor/community` wholesale | — |
| Replay overlay | apply 494 anchor edits one by one | hit count mismatch → **build aborts**, prints file and anchor |
| Rebuild | vendor + overlay → `dist/package` → tgz | assertion mismatch → abort |
| Verify | 76 read-only checks | any red → non-zero exit |

"Exactly N hits" is a hard constraint: 0 hits means the anchor rotted after a host upgrade; ≥2 means it would patch the wrong place. Both fail the build.

`required: false` count: **0** — since R24 every anchor is hard. There used to be 3 (two user-visible
strings plus the update request's user-agent); a miss only printed a ⚠ and continued, while the user
was told to install the wrong package. The build now fails on `warned > 0`, so the category is empty.

> A de-duplication refactor landed in December 2026: dead code removed, the release tarball slimmed
> from 3.16 MB to about 2.0 MB, and verification layers that re-ran the very same scripts as the
> roll-up were dropped. The behavior contract (patches / ops / tools / tabs) was reconciled item by
> item and did not change. The working notes stay out of the public repo — see the Git history.

---

## Verification

```bash
node scripts/verify.mjs
```

All 76 groups live in `scripts/verify.mjs`; the table below is an **excerpt** (the ones a reader is most likely to hit):

On a machine **without DSH** (third-party review, CI, another OS), add `--no-host`:

```bash
node scripts/verify.mjs --no-host
```

The four host-dependent groups ([3] host lookup / [4] patch status / [5] anchor dry-run /
[6] entry loading) report "not applicable (--no-host)" and are counted **separately**, so they
do not consume the "not applicable" allowance. Every other group still runs: artifact integrity,
contracts, the patch table and doc reconciliation do not need a host.

| # | Check | A failure means |
| :--- | :--- | :--- |
| 1 | Patch table / fence / entry import | package structure broken |
| 2 | 97 patches, 10 own, no duplicate ids | patch table corrupted |
| 3 | Real host `--status` locates the `@deepseek-ai` root | host path moved |
| 4 | The 10 own patches appear in status | patches not wired into the index |
| 5 | Each own patch's anchor hits exactly once on the host | anchor stale after upgrade |
| 6 | Entry loads under DSH's resolution context | export shape changed |
| 7 | Update channel (tag whitelist / version compare / asset name / coordinate leftovers) | in-app upgrade would break |
| 8 | `cordis.patch.yml` plugin name matches the package name | bundle would be silently skipped |
| 26 | Doc numbers vs recomputed code counts (494 / 97 / 73 / 14 / 10) | the docs started lying |
| 28 | Op contract (upstream union 88 vs product 114) | an upstream capability is missing, or the UI names a wrong op |
| 32 | Docs vs product (tab count / group count / own-patch list / dead file references) | the README describes something the product does not have |
| 33 | Regression roll-up (all 63 `test-*.mjs` run together) | behaviour is broken while verification stays green |
| 34 | `engines.node` aligned with the `node:sqlite` import in the code | the declared Node version crashes on install |
| 46 | Fault-injection mutations (all 108 detected) | a regression script rots and nobody notices — the suite freewheels |
| 47 | Proof classes + **per-group assertion floors** | one group is hollowed out while the total still passes |
| 48 | Mutation-claim coverage (every behavioral group and every declared script has a mutation) | a fix is silently claimed by no verification group |
| 49 | Single source of build inputs (`build-inputs.mjs`) | the list is copied a second time (any quoting style) |
| 60 | Per-script assertion ratchet | assertions were deleted from a test |
| 61 | Assertion shape (inversion / extra args / weak / source-text / hollow / throw allow-list) | an assertion exists but tests nothing |
| 62 | Edits reach the product (all 494 anchor edits) | an edit was added but never applied |
| 63 | Updater follows GitHub Latest; manual checks bypass caches | an old list or largest semver impersonates the latest release |

**Why [33] exists**: the first 32 groups only inspect structure; none of them runs the `test-*.mjs` behavioural scripts. So "verify is green" and "nothing is broken" were two different claims — break `dispatch` and everything stays green as long as you avoid the verification assertions. A full run takes a few minutes, so there is no reason to skip it.

Everything is read-only: no host writes, no state changes.

**How the three assertion ratchets relate** (each owns one thing; none can replace another):

| Layer | What it pins | Baseline file |
| --- | --- | --- |
| [60] assertion baseline | how many assertions each regression script produces | `assertion-baseline.json` |
| [61] assertion shape | whether a source-level assertion actually tests something | `assertion-intent-baseline.json` |
| [47] per-group ratchet | how many assertions each group of `verify.mjs` itself has | `group-assertions-baseline.json` |

All three baselines shrink only through `--update --allow-shrink` ([60]/[61]) or `--update-groups --allow-shrink` ([47]),
and **only land on disk when every other check is green** — running `--update` during a red run cannot fossilise that shrink into a new baseline.

---

## Layout

```
vendor/community/          upstream base, verbatim, read-only at build time
vendor/safe/               porting source, verbatim, comparison only
overlay/files/             new files (copied over the product)
  ├─ lib/patches/overlay.mjs   own patch table #201–#211
  ├─ lib/subagent-fence.js     leaf-agent fence
  ├─ lib/redteam/              ported modules such as team-board-views.js
  ├─ skills/redteam/           skill library (40 .md files)
  └─ NOTICE-PLUS.md            attribution and per-file change record
overlay/snippets/          long code blocks injected into the product (tabs, charts, report rendering …)
overlay/edits.mjs          494 anchor edits
overlay/repo.json          repo coordinates + this repo's revision
scripts/build.mjs          vendor + overlay → dist → tgz
scripts/verify.mjs         76 read-only checks
scripts/check-rebuild.mjs  clone-rebuild consistency (before release)
scripts/test-*.mjs         63 behavioural regressions (run by verify [33])
scripts/build-cve-db.mjs   NVD + KEV + EPSS → local CVE base DB
scripts/sync-upstream.sh   upgrade: swap vendor → replay → rebuild → verify
```

`docs/` holds development-time maintenance notes (port verdicts, host compatibility report, release handbook, compliance checklist).
It is **local only**: not in the public repo and not shipped in the package (see `/docs/` in `.gitignore`).
That is why this README never references a file inside `docs/` — for a reader those would be dead links.

---

## License and attribution

This repo is an **independent variant**. It is not affiliated with, and not endorsed by, the authors of either upstream.

| Source | License | Obligation |
| :--- | :--- | :--- |
| `vendor/community/` · dsh-purge Community (current vendor snapshot) | MIT | keep copyright + full license + NOTICE |
| `vendor/safe/` · dsh-purge safe (current vendor snapshot) | Apache-2.0 | keep license + NOTICE + **per-file change marking** + no implied endorsement |
| redteam module | MIT | keep the copyright notice |
| historical upstream `dsh-purge` 1.1.71 | MIT | inherited via community's NOTICE |

The Apache-2.0 §4(b) **per-file change record** ships inside the package as section 2 of `NOTICE-PLUS.md`; the must-never-delete list and the five post-upgrade checks are kept as development-time records and are not published with this repo.

---

## FAQ

**The panel says "not running / package unavailable" with `cannot resolve profile bundle`?**
The directory under `node_modules/` must equal the package name `dsh-purge-plus`, and `dsh.profile.bundles` must use that same name. Restart DSH after renaming.

**A patch shows `pending`?**
It has never been applied — not an anchor problem. Open the plugin panel and click **Apply**, or `node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply`.

**A patch shows `drift`?**
Its anchor no longer matches after a host upgrade. Run `node scripts/verify.mjs`; group [5] names the patch and the file.

**"Check for updates" says up to date?**
Make sure the repo is **public** — the plugin queries the GitHub API anonymously, and private repos always 404.

**Installed with no error, but not a single patch is applied?**
Check that `name:` in `cordis.patch.yml` equals `dsh-purge-plus`. On a mismatch the host **silently skips the whole bundle** and the panel only shows "not running".

---

## Credits

- **[dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge)** (community line) — the base, the patch engine and the ops layer
- **[dsh-purge-safe](https://github.com/CallMeGuLab/dsh-purge-safe)** — the original design and implementation for the telemetry switches, session-log removal, subagent preset inheritance, the task board and the intel layer
- **[deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)** — the host itself

<div align="center">
<sub>Not an official project. Confirm you own or are authorised to use the target environment.</sub>
</div>
