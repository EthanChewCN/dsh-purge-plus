# 当前上游接入流程

固定流程：`fetch → diff → triage → decide → integrate → build → test → docs → verify --full`。

```sh
node scripts/upstream.mjs check
node scripts/upstream.mjs fetch community --ref vX.Y.Z --dest /tmp/upstream-community
node scripts/upstream.mjs diff community /tmp/upstream-community
node scripts/upstream.mjs triage community /tmp/upstream-community
```

- `upstream.lock.json` 钉住版本、ref/commit、vendor 路径、内容摘要、许可与决策记录。
- `diff` 输出文件增删改、路由变化、候选能力（新 lib/skills/presets 文件与新路由），写入 `reports/upstream/`。
- `triage` 生成/更新 `upstream-decisions/<name>-<version>.json`；候选必须登记 `adopt / adapt / defer / reject / upstream-only`。
- `check` 校验 vendor 内容摘要与决策记录；未决策候选会失败。
- 重叠能力沿用既有 capability id，不新增第二个 UI 开关；纯补丁锚点变化只改 overlay；拒绝要写理由。
- 永不直接编辑 `vendor/`。

当前锁见 [generated/upstream.md](../generated/upstream.md)。
