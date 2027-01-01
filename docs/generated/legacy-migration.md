# 旧测试迁移/退役清单（生成物）

> 来源：`test/legacy-migration.json`。不要手改。

- 基线：0.2.5 / 0dabe8e
- 总数：86
- migrate：73
- planned：0
- compat-retained：6
- retire：7
- 旧 verify 归档：`.upstream-backup/legacy-verify-0.2.5.mjs`（local archive only; not a 0.3.0 gate）

| 旧测试 | 领域 | 处置 | 目标 | 理由 |
|---|---|---|---|---|
| `test-anchor-idempotent.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-anchor-mnemon.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-artifacts-tab.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-assertion-baseline.mjs` | test-gates | retire | — | 旧验收器/断言基线/组号解析器的自测；0.3.0 改用 node:test、manifest 与精选兼容回归，不再把这些元门禁当产品验收。 |
| `test-assertion-intent.mjs` | test-gates | retire | — | 旧验收器/断言基线/组号解析器的自测；0.3.0 改用 node:test、manifest 与精选兼容回归，不再把这些元门禁当产品验收。 |
| `test-attention-badge.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-attention.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-blank-preset.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-board-clock.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-build-syntax-gate.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-cleanup.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-community-1813.mjs` | community-history | migrate | test/integration/community-history.test.mjs | 旧版本回归包含仍存活的上游行为；按迁移时 1.9.13 基线筛选后迁入，纯版本号/旧签名断言退役。 |
| `test-community-1816.mjs` | community-history | migrate | test/integration/community-history.test.mjs | 旧版本回归包含仍存活的上游行为；按迁移时 1.9.13 基线筛选后迁入，纯版本号/旧签名断言退役。 |
| `test-community-1820.mjs` | community-history | migrate | test/integration/community-history.test.mjs | 旧版本回归包含仍存活的上游行为；按迁移时 1.9.13 基线筛选后迁入，纯版本号/旧签名断言退役。 |
| `test-community-1822.mjs` | community-history | migrate | test/integration/community-history.test.mjs | 旧版本回归包含仍存活的上游行为；按迁移时 1.9.13 基线筛选后迁入，纯版本号/旧签名断言退役。 |
| `test-community-1823.mjs` | community-history | migrate | test/integration/community-history.test.mjs | 旧版本回归包含仍存活的上游行为；按迁移时 1.9.13 基线筛选后迁入，纯版本号/旧签名断言退役。 |
| `test-community-1912.mjs` | compatibility | compat-retained | test/verify.mjs --compat | 0.3.0 保留的精选行为回归；从 legacy-migration.json 读取，不再依赖旧 verify 组号。 |
| `test-community-194.mjs` | compatibility | compat-retained | test/verify.mjs --compat | 0.3.0 保留的精选行为回归；从 legacy-migration.json 读取，不再依赖旧 verify 组号。 |
| `test-community-196.mjs` | compatibility | compat-retained | test/verify.mjs --compat | 0.3.0 保留的精选行为回归；从 legacy-migration.json 读取，不再依赖旧 verify 组号。 |
| `test-community-197.mjs` | compatibility | compat-retained | test/verify.mjs --compat | 0.3.0 保留的精选行为回归；从 legacy-migration.json 读取，不再依赖旧 verify 组号。 |
| `test-community-198.mjs` | compatibility | compat-retained | test/verify.mjs --compat | 0.3.0 保留的精选行为回归；从 legacy-migration.json 读取，不再依赖旧 verify 组号。 |
| `test-composite-tools.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-coverage.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-edit-effect.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-engagement-delete.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-env-sections.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-evidence-ledger.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-extract-resigned.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-f7-skill-parity.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-fullscreen.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-host-414-fixes.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-inject-controls.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-intel-cve-sync.mjs` | intel | migrate | test/integration/intel.test.mjs | 情报下载与落盘的真实行为，迁入集成层并保持网络夹具隔离。 |
| `test-intel-net.mjs` | intel | migrate | test/integration/intel.test.mjs | 情报下载与落盘的真实行为，迁入集成层并保持网络夹具隔离。 |
| `test-l10n.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-mutation-coverage.mjs` | test-gates | retire | — | 旧验收器/断言基线/组号解析器的自测；0.3.0 改用 node:test、manifest 与精选兼容回归，不再把这些元门禁当产品验收。 |
| `test-nav-groups.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-op-contract.mjs` | op-contract | migrate | test/contract/op-contract.test.mjs | op 契约仍是对外行为；重写为针对当前包路由/处理器的契约测试，不保留旧扫描器自测。 |
| `test-p20.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-panel-error-guard.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-patch-rollup.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-preset-diagnostic.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-preset-repair.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-prompt-enhance.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-proof-classes.mjs` | test-gates | retire | — | 旧验收器/断言基线/组号解析器的自测；0.3.0 改用 node:test、manifest 与精选兼容回归，不再把这些元门禁当产品验收。 |
| `test-proxy-pool.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r11-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r13-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r14-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r15-tools.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r19-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r20-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r21-features.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r22-alias.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r23-audit.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r23-port.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r29-runtime.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r37-p0.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r38-p2.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r39-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r42-423.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r42-data.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r42-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-r43-424.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-redo-20261216-fixes.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-redteam-api-timeout.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-redteam-origin.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-release-notes.mjs` | update-release | migrate | test/integration/update-release.test.mjs | 更新通道与发布说明行为，迁入集成层。 |
| `test-report-v2-ui.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-report-v2.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-runtime-ensure.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-safe3-parity.mjs` | compatibility | compat-retained | test/verify.mjs --compat | 0.3.0 保留的精选行为回归；从 legacy-migration.json 读取，不再依赖旧 verify 组号。 |
| `test-sandbox-net.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-session-binding.mjs` | runtime-config | migrate | test/integration/runtime-config.test.mjs | 配置写回路、预设自愈、提示词增强、会话绑定与沙箱边界，迁入集成层。 |
| `test-silent-failures.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-single-source.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-slot-kev.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-status-labels.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-switch-chips.mjs` | ui | retire | test/contract/runtime-policy.test.mjs | 0.3.2 统一运行策略面板替换旧权限/会话容错状态页，旧 PatchGroupSwitches chip 算术不再存在；权限总闸与策略读写契约由 runtime-policy.test.mjs 覆盖。 |
| `test-theme-toggle.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
| `test-tracked.mjs` | build-inputs | migrate | test/integration/build-inputs.test.mjs | 构建输入、锚点幂等、解包与受控输入的真实行为，迁入集成层；删除对旧门禁脚本的自指断言。 |
| `test-update-latest.mjs` | update-release | migrate | test/integration/update-release.test.mjs | 更新通道与发布说明行为，迁入集成层。 |
| `test-upstream-diff.mjs` | upstream | retire | scripts/upstream.mjs + test/contract/upstream.test.mjs | 旧 1.7.28 差分快照，已由 upstream.lock + fetch/diff/triage/check 流程取代。 |
| `test-vault-equivalence.mjs` | redteam-core | migrate | test/integration/redteam-core.test.mjs | 演练台/数据层/运行时真实行为，迁入集成层；保留行为断言，去掉旧组号和源码存在性计数。 |
| `test-verify-gates.mjs` | test-gates | retire | — | 旧验收器/断言基线/组号解析器的自测；0.3.0 改用 node:test、manifest 与精选兼容回归，不再把这些元门禁当产品验收。 |
| `test-version-notice.mjs` | ui | migrate | test/integration/ui.test.mjs | 界面渲染/主题/本地化/错误边界行为迁入集成层；真实宿主交互另放 test/host。 |
