# 3.0.0

- **尾部提醒加「工具優先」開關（預設開）**：2.1.38 移植青嵐的 `delivery-reminder` 位在系統提示詞最尾端（order 99999），其「回答只交成品／技術題完整代碼可直接貼」會蓋過提示詞前段的 TOOL FIRST，導致有 37 個工具（含 write/edit/bash）仍只在聊天回覆整段代碼。現在 `REMINDER_TEXT` 經 `renderReminderText()` 產生，預設多一條「工具優先：寫程式／建檔／改檔／跑命令／操作工作區先用工具落地，回覆只報路徑、結果與驗證；無工具或明說『貼在回覆裡』才直出」，並把技術題條款改成先用工具寫檔驗證；`toolFirst` 可在面板 toggle，設定落 `~/.dsh/dsh-purge-safe/reminder.json`，關閉後回到原青嵐 8 條文本（494 字）。`/status` 與 `/dsh-purge-safe/reminder` 的 `chars/text` 依設定動態產生。
- 面板「尾部強化／注入探針」卡新增「工具优先」核取方塊；`scripts/test-reminder-probe.mjs` 增工具優先／關閉回落／設定持久化測試；`npm test` 全綠。

# 2.1.38
