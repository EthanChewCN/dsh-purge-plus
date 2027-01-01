<div align="center">

# dsh-purge-plus

**Prompt-purge and red-team drill plugin for DeepSeek Harness**

Make host state visible, turn repeated confirmations into one setting, and run authorized red-team drills from one panel.

[![Release](https://img.shields.io/github/v/release/EthanChewCN/dsh-purge-plus?label=release&color=6E56CF)](https://github.com/EthanChewCN/dsh-purge-plus/releases)
[![DSH](https://img.shields.io/badge/DSH-0.4.0--rc.2-22D3EE)](https://github.com/deepseek-ai/deepseek-harness)
[![License](https://img.shields.io/badge/license-MIT%20%2B%20Apache--2.0-green)](#license-and-attribution)
<br>
[中文](README.md)

</div>

---

## Contents

- [What this is](#what-this-is)
- [Features](#features)
- [Before you install](#before-you-install)
- [Install](#install)
- [How to use it](#how-to-use-it)
- [Updates](#updates)
- [Uninstall and roll back](#uninstall-and-roll-back)
- [FAQ](#faq)
- [Acceptable use and legal notice](#acceptable-use-and-legal-notice)
- [License and attribution](#license-and-attribution)

---

## What this is

DeepSeek Harness rewrites prompts, inserts approval gates, and tightens sandbox policy at runtime. Asking only "will the model answer?" mistakes a host-layer block for a model refusal.

dsh-purge-plus does two things:

1. **Make state visible** — see whether installation, patches, and prompt injection are ready on one panel.
2. **Collapse the friction** — turn repeated confirmations and interruptions into one setting, with a way back to the original text.

It combines three layers: **prompt purge**, a **red-team drill console**, and an **operations toolchain** (patch management, backup/rollback, and in-app updates).

It does not change the model or your cloud account, and it does not upload prompts or configuration. Everything runs locally and touches only the local `@deepseek-ai` packages and local config.

The UI follows the DSH language setting and supports **Chinese** and **English**.

> **Lawful use and strict prohibition on abuse:** This project modifies local DSH prompt, approval, and execution-boundary configuration. Use it only in environments you own or are expressly authorized to control. Unauthorized access, intrusion, interference, control, data extraction, or circumvention of security measures is strictly prohibited. See [Acceptable use and legal notice](#acceptable-use-and-legal-notice).

---

## Features

| Area | What you get |
| :--- | :--- |
| **Host patches** | **109 patches**: 73 from the Community base, 13 retired execution-boundary patches retained here, and 23 own patches. The execution-boundary layer can be switched with `permissionPatches`. |
| **Panel** | **7 tabs**: Status, Presets, Prompt, Rules, Skills, Drill console, and More. Apply, rollback, backups, audit, drift detection, and layered self-checks live on the Status tab. |
| **Red-team drill console** | **15 tabs / 6 groups**: overview, assets, environment, proxy pool, agents, team board, sessions, findings, artifacts, evidence, attack chain, scoring, report, knowledge, and skills. |
| **Fact store and tools** | SQLite fact store, four-part reports, team board, KEV/CVE/template intelligence, evidence ledger, session graph, and proxy pool. **113 backend ops** plus **86** `redteam_*` tools for agents. |
| **Skills and prompt enhancement** | **40** red-team skills. Prompt enhancement runs from the composer; when no model is available it reports a clear error instead of pretending to rewrite. |
| **Safe 3.0 parity** | Tail delivery reminder with tool-first (on by default), pre-send lexicon rewrite/task envelope, per-session refusal memory, same-turn refusal resampling, automatic deliverable files, and prompt version history; controls live under **Status → Runtime policy**. |
| **In-app updates** | Follows GitHub Latest by default; the archive must pass SHA-256 verification. Manual checks bypass the cache. |
| **Backup and rollback** | Backs up before applying, and supports rolling back the plugin or restoring the original host text. |
| **Bilingual UI** | Fixed copy in the panel, drill console, badges, and settings follows the DSH language setting and switches between Chinese and English. |

<details>
<summary><strong>Expand: the 15 drill-console tabs</strong></summary>

overview · assets · environment · proxy pool · agents · team board · sessions · findings · artifacts · evidence · attack chain · scoring · report · knowledge · skills.

</details>

---

## Before you install

1. **DSH >=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2**, started at least once. `engines.dsh` declares the exact range `>=0.3.0-rc.1 <0.4.0-0 || 0.4.0-rc.1 || 0.4.0-rc.2`; it has been live-verified on DSH 0.3.0-rc.4, 0.4.0-rc.1, and 0.4.0-rc.2. DSH 0.3.0-rc.5 has only a historical test record. Versions outside the declared range are unsupported.
2. **If `dsh-purge-community` or `dsh-purge-safe` is installed:** follow "Migrating from community or safe" below to restore and remove the old package first; do not delete its binaries before restoring. All three packages patch the same host files and cannot coexist safely.
3. **Node ≥ 22.5** for source builds only. Command-line installation uses `dsh plugin`, which runs DSH's bundled runtime and pnpm; a global pnpm is not required.

> Platform: tested on macOS only so far. Windows, Linux, and other architectures are not independently verified yet.

---

## Install

### Option A: install from the panel (recommended)

Everything happens in the DSH UI; no terminal is required.

1. **Download** — open [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest) and download `dsh-purge-plus-<version>.tgz` from **Assets**. For checksum verification, also download `SHA256SUMS.txt` from the same release.
2. **Copy the absolute path** — the DSH install box has no file picker and expects path text.
   - macOS: right-click the file in Finder → hold <kbd>Option</kbd> → **Copy "…" as Pathname**.
   - Windows: <kbd>Shift</kbd> + right-click the file → **Copy as path**.
3. **Install** — sidebar **Plugins** → **Add plugin** → paste the absolute tgz path → **Install** → **Enable now**.
4. **Restart** — quit DSH completely (<kbd>Cmd</kbd>+<kbd>Q</kbd> on macOS), then reopen it.
5. **Apply** — open the **Purge** panel in the sidebar and click **Apply**. Patch states change from `pending` to `applied`.

Optional checksum check:

```bash
cd ~/Downloads && shasum -a 256 -c SHA256SUMS.txt
```

#### If the install does not go through

| Symptom | Cause | Fix |
| :--- | :--- | :--- |
| `the tarball does not exist` | wrong path or incomplete download | copy the absolute path again |
| `a local path must be absolute` | you used `~/...` or a relative path | use a full path starting with `/` |
| `not-a-bundle` | wrong asset file | confirm it is `dsh-purge-plus-<version>.tgz` |
| no **Purge** panel after restart | **Enable now** was not clicked, or DSH was not fully quit | restart DSH and check again |
| plugin is there but no patch is applied | `name:` in `cordis.patch.yml` does not match the package name | confirm both package and directory names are `dsh-purge-plus` |

### Option B: command line (DSH plugin manager)

`dsh plugin` runs DSH's bundled pnpm and maintains both dependencies and `dsh.profile.bundles`. Do not substitute bare `pnpm add/remove`: the package may install without being selected, or removal may leave a dangling bundle name.

```bash
# The desktop profile is owned by the desktop app: fully quit DSH first
dsh plugin --profile <profile> add "$HOME/Downloads/dsh-purge-plus-<version>.tgz"
```

Afterwards confirm `package.json` lists `dsh-purge-plus` in both `dependencies` and `dsh.profile.bundles`, then restart DSH. If an older package is installed, run the migration steps below first.

### Option C: build from source

Requires Node ≥ 22.5.

```bash
git clone https://github.com/EthanChewCN/dsh-purge-plus.git
cd dsh-purge-plus
node scripts/build.mjs      # produces dist/dsh-purge-plus-<version>.tgz
```

Then feed the generated tgz through steps 3–5 of Option A. The repository root is not an installable package, so `pnpm add git+…` does not work.

### Migrating from community or safe

Restore while the old package is still installed, then remove the old package, then install plus. Do not delete the old `node_modules` first.

```bash
# 0) fully quit DSH first for the desktop profile
cd ~/.dsh/profiles/<profile>   # both the old package and plus live in this profile
# 1) restore the original host text with the still-installed old plugin (pick one)
node node_modules/dsh-purge-community/bin/dsh-purge.js --revert
# Safe: node node_modules/dsh-purge-safe/bin/dsh-purge-safe.js --revert

# 2) remove the old package through DSH's plugin manager (clears dependencies and dsh.profile.bundles)
dsh plugin --profile <profile> remove dsh-purge-community
# Safe: dsh plugin --profile <profile> remove dsh-purge-safe

# 3) install plus (Option A UI also works)
dsh plugin --profile <profile> add "$HOME/Downloads/dsh-purge-plus-<version>.tgz"
# 4) restart DSH and click Apply in the Purge panel
```

---

## How to use it

### First run

The first visit to the drill console requires you to confirm that you own the target or have express authorization; that confirmation does not replace actual authorization from any target owner. After that, the Status tab shows host compatibility, patch health, and layered self-check results; click **Apply** to write the patches.

### Panel tabs

| Tab | Purpose |
| :--- | :--- |
| **Status** | Host compatibility, patch details, apply/rollback, backups, in-app updates, and layered self-checks. |
| **Presets** | Select all, allowlisted, or excluded Agent presets; old settings keep their behavior and a new allowlist starts empty. |
| **Prompt** | Edit the prompt text injected into sessions; save or restore defaults. |
| **Rules** | Manage rule sets, workspace policy, and `AGENTS.md` / `CLAUDE.md` scanning. |
| **Skills** | Browse, edit, and delete DSH skills; import a zip or folder. |
| **Drill console** | Red-team console: asset mapping, environment, agents, sessions, findings, evidence, scoring, reports, knowledge, and team board. |
| **More** | Composer rewind-button visibility and your own server allowlist (IP / hostname). |

### Pause and preset scope

The Status tab can fully pause Purge for the current profile while keeping personal configuration. Apply resumes it; host-file changes require a manual restart. An optional preset allowlist leaves unselected, new, and unknown presets untouched; an empty list selects no sessions. Saving verifies backups before selectively restoring shared patches, while keeping existing desktop-shell fixes. This is not equivalent to global mode; Plus global extensions that cannot be scoped per session are not installed in allowlist mode.

Known limits: save allowlists through the panel. A range handwritten only in home/group configuration may not be recognized by standalone CLI guards. Setting `layers.main=false` also disables session compatibility hooks.

### Drill console

The drill console organizes data by **target**. Create a target on the overview tab first, then use assets, findings, evidence, scoring, and report tabs. Each session can bind its own target, so parallel sessions do not mix reports.

- The drill console is only for lawfully authorized security testing. Unauthorized access, intrusion, interference, control, or data extraction is strictly prohibited.
- Target-side entry points, tunnels, credentials, cleanup items, and evidence are stored locally under `~/.dsh/redteam/`.
- The team board shows agent tasks and write-scope conflicts; the panel does not execute tasks on the agent's behalf.
- The proxy pool only stores configuration and performs TCP probes; it does not change system networking or start a proxy engine.

### Prompt enhancement

The enhance button next to the composer calls an available model to rewrite the draft. If no model is available, the model only asks a question, or returns malformed output, you get a clear message and the original text is kept.

### Safe 3.0 capabilities

The **Runtime policy** panel on the Status page exposes runtime switches for the delivery reminder/tool-first, lexicon rewrite (self-test endpoint retained), session adaptation (outbound-copy cleanup, refusal memory, re-anchor after refusal), same-turn refusal resampling, automatic deliverable files, outbound task reframing, and background reasoning orchestration. Settings are stored under `$DSH_HOME/dsh-purge-plus/` and apply on the next request; saving a prompt also records a snapshot, and the history snapshot endpoints remain available. Tool-first is on by default: for code, files, and commands, use tools first and report paths and verification in the reply.

### Language

Switch between Chinese and English in DSH **Settings → General → Language**. Fixed copy in the panel, drill console, badges, and settings follows immediately; target names, asset data, model output, and other server-provided dynamic content stay as returned.

---

## Updates

Open **Purge → Status** and click **Check for updates**. When a new version is available, update from there; after installation, restart DSH manually as prompted and click **Apply** again.

You can also download the new tgz from [Releases](https://github.com/EthanChewCN/dsh-purge-plus/releases/latest) and reinstall with Option A. The updater follows GitHub Latest and verifies `SHA256SUMS.txt` or the GitHub asset digest.

---

## Uninstall and roll back

```bash
cd ~/.dsh/profiles/<profile>                                   # enter the profile that holds the plugin
node node_modules/dsh-purge-plus/bin/dsh-purge.js --revert   # restore the official host text
dsh plugin --profile <profile> remove dsh-purge-plus         # remove dependency and bundle selection
```

The `desktop` profile is owned by the desktop app: fully quit DSH first. Do not use bare `pnpm remove`; it does not maintain `dsh.profile.bundles`.

The **Status → Rollback** section can roll back the plugin version while keeping prompts and settings.

---

## FAQ

**The panel says "not running / package unavailable" with `cannot resolve profile bundle`?**
The directory under `node_modules/` must equal the package name `dsh-purge-plus`, and `dsh.profile.bundles` must use the same name. Restart DSH after renaming.

**A patch shows `pending`?**
It has not been applied yet. Open the Purge panel and click **Apply**, or run `node node_modules/dsh-purge-plus/bin/dsh-purge.js --apply`.

**A patch shows `drift`?**
Its anchor no longer matches after a host upgrade. Check the patch details in the panel; if the host version changed, wait for a plugin update that supports it.

**"Check for updates" always says up to date?**
Make sure the GitHub repository is public; the plugin reads Releases anonymously, and private repositories return 404.

**Installed without errors, but no patch is applied?**
Check that `name:` in `cordis.patch.yml` equals `dsh-purge-plus`. On a mismatch the host silently skips the whole bundle.

---

## Acceptable use and legal notice

> This section sets out use boundaries and risk allocation. It does not modify the open-source licenses in [License and attribution](#license-and-attribution). An open-source license grants software-use permissions; it is not permission to access any system, account, network, or data, and it does not authorize unlawful conduct. Mandatory law always prevails.

### Project scope and prohibited uses

dsh-purge-plus is a locally run prompt, configuration, and operations tool for DeepSeek Harness, with a red-team drill console intended for authorized security testing. It is not an official DeepSeek, dsh-purge Community, or dsh-purge safe project, and it is not endorsed or authorized by them.

The following uses are strictly prohibited:

1. Accessing, scanning, intruding into, interfering with, controlling, or damaging any system, account, network, device, or data without authorization or beyond the scope of authorization.
2. Obtaining, altering, deleting, disclosing, or trading data, personal information, trade secrets, or state secrets without authorization.
3. Circumventing identity authentication, access control, auditing, risk control, anti-cheat, or other security measures, or creating, providing, or distributing tools, tutorials, or services for those purposes.
4. Conducting telecom or online fraud, phishing, extortion, ransomware, distributed denial-of-service attacks, malicious code activity, or other criminal or unlawful activity.
5. Infringing intellectual property, privacy, reputation, or other lawful rights and interests.
6. Any other use that violates the laws, administrative regulations, or departmental rules of the People's Republic of China or the laws applicable to you.

Do not aid, abet, or facilitate any of the above. Violation may result in civil, administrative, or criminal liability under applicable law; where a crime is constituted, criminal liability may be pursued.

The project does not authorize access to any particular target and does not create any authorization, agency, employment, or partnership relationship between you and any target owner. Upstream authors, DeepSeek, and target system owners do not grant you authorization, endorsement, or any commitment by virtue of this project.

### Your responsibilities

1. Use the project only on machines, accounts, targets, networks, and data that you own or are expressly authorized to use, including any required written authorization. Authorization should define the scope, duration, and methods.
2. Comply with applicable laws and regulations, including the Cybersecurity Law, Data Security Law, Personal Information Protection Law, Criminal Law, and Civil Code of the People's Republic of China. If you use the project to provide a generative AI service to the public in mainland China, you are responsible for applicable filing, security assessment, content labeling, and other obligations.
3. Ensure that targets, credentials, findings, evidence, reports, and other data entered into the drill console are lawfully sourced and are collected, used, stored, shared, and deleted in compliance with law. Do not unlawfully process personal information, trade secrets, or state secrets.
4. Bear the risks of using the project. Back up, test, and obtain necessary professional review before using it in production.

### Provided "as is"; limitation of liability

The project is provided "AS IS" and "AS AVAILABLE", without warranties of any kind, express or implied, including merchantability, fitness for a particular purpose, non-infringement, accuracy, or uninterrupted or error-free operation. To the maximum extent permitted by applicable law, the maintainers, contributors, and copyright holders are not liable for any direct, indirect, incidental, special, consequential, or punitive damages arising out of or relating to the use of or inability to use the project, including data loss, business interruption, lost profits, third-party claims, or reputational harm.

Nothing in this section excludes or limits liability that cannot be excluded or limited under applicable law (including liability for personal injury or property damage caused by intent or gross negligence, and other mandatory liability), and nothing in this section permits, tolerates, or encourages unlawful conduct.

### Third-party components and abuse reports

The project includes or adapts third-party open-source components. Their licenses and attribution are in [License and attribution](#license-and-attribution) and in the `LICENSE` and `NOTICE` files in the release package; you must comply with those licenses as well. Their authors do not endorse this project; their licenses and any liability are governed by those licenses and applicable law.

If you believe the project is being used for unlawful or infringing activity, or if you find a security issue, contact the maintainers through this repository's GitHub Issues or Security Advisories. The maintainers may stop distributing future versions, decline support, remove links, and cooperate with competent authorities as required by law. This does not constitute approval or a warranty regarding any third party's conduct, and it does not change open-source licenses already granted.

---

## License and attribution

This repository is an independently maintained variant. It is not affiliated with, or endorsed by, the authors of either upstream.

| Source | License | Role |
| :--- | :--- | :--- |
| dsh-purge Community | MIT | Base, patch engine, host adaptation, and operations layer |
| dsh-purge safe | Apache-2.0 | Porting source for telemetry switches, team board, intelligence layer, artifacts UI, and more |
| redteam module | MIT | Copyright notice retained |
| historical upstream dsh-purge 1.1.71 | MIT | Inherited via Community's NOTICE |

The release package contains the full license texts, NOTICE files, and the per-file change record (assembled from overlay/files; the repo root keeps only its own LICENSE / NOTICE and CONTRIBUTORS): `LICENSE-PLUS.txt` (Plus original portions, MIT), `LICENSE` (Community upstream MIT), `LICENSE-SAFE-APACHE-2.0.txt` (Apache-2.0), `NOTICE`, `NOTICE-PLUS.md`, `NOTICE-SAFE.txt`, `NOTICE.md`, and `CONTRIBUTORS.md`.

## Credits

- [dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge) (Community line)
- [dsh-purge-safe](https://github.com/CallMeGuLab/dsh-purge-safe)
- [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness)

<div align="center">
<sub>Not an official DeepSeek project. Use only in environments you own or are expressly authorized to control. Unlawful use is strictly prohibited.</sub>
</div>
