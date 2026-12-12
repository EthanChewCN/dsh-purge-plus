  {
    id: 57,
    name: "DEEPSEEK_SYSTEM_ROLE",
    layer: "代码",
    layer_en: "Code",
    // Codex Responses 适配器自己决定 instruction role（包括
    // supportsDeveloperRole=false 的情况）。不能从 URL 反推协议。
    desc: "保留 Codex Responses 原生角色选择，兼容 OpenAI、Azure 和第三方网关 / preserve native Codex Responses role selection",
    file: ["pi-ai-completions", "pi-ai-responses-shared"],
    optional: true,
    skipIfMarked: true,
    // 两个文件都在决定 developer/system，缺一个就等于该通路仍然丢指令。
    fileAllRequired: true,
    replacements: developerRoleReplacements,
    markers: ["[dsh-purge] native Codex instruction role v2"],
  },