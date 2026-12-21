// [dsh-purge-plus] 0.1.425：适配 Community 1.8.18 新增的靶标归档管理。
const E = (file, find, replace, extra = {}) => ({ file, find, replace, required: true, ...extra });

export function r425Edits(repo) {
  const store = "lib/redteam/store-core.js";
  const edits = [];
  // 为归档后的持久绑定清理提供可回传的实际计数/失败原因。
  edits.push(E(store,
    "    const active = checked(this.engagementsDir, id)\n" +
    "    const lock = acquireMaintenanceLock(this.root)\n" +
    "    let warning\n" +
    "    try {",
    "    const active = checked(this.engagementsDir, id)\n" +
    "    let plusUnbound = 0\n" +
    "    let plusCleanupWarning = \"\"\n" +
    "    const lock = acquireMaintenanceLock(this.root)\n" +
    "    let warning\n" +
    "    try {"),
  );
  // 归档成功后清理 Plus 的持久会话绑定，避免面板跟随已归档靶标。
  edits.push(E(store,
    "          renameSync(active, dest)\n" +
    "          if (current) {\n" +
    "            try { unlinkSync(pointer) }\n" +
    "            catch (error) {\n" +
    "              try { renameSync(dest, active) }\n" +
    "              catch (rollback) { throw Error('当前指针清理失败：' + error.message + '；归档回退失败：' + rollback.message) }\n" +
    "              throw error\n" +
    "            }\n" +
    "          }\n" +
    "        } catch (error) {",
    "          renameSync(active, dest)\n" +
    "          if (current) {\n" +
    "            try { unlinkSync(pointer) }\n" +
    "            catch (error) {\n" +
    "              try { renameSync(dest, active) }\n" +
    "              catch (rollback) { throw Error('当前指针清理失败：' + error.message + '；归档回退失败：' + rollback.message) }\n" +
    "              throw error\n" +
    "            }\n" +
    "          }\n" +
    "          /* [dsh-purge-plus] 归档后清理 sessions.json 里仍指向它的绑定，返回实际清理回执。 */\n" +
    "          try {\n" +
    "            plusUnbound = withFileLockSync(this.sessionBindingsPath(), () => {\n" +
    "              const all = this.sessionBindings()\n" +
    "              let count = 0\n" +
    "              for (const [key, value] of Object.entries(all)) {\n" +
    "                if (value && value.engagement === id) { delete all[key]; count += 1 }\n" +
    "              }\n" +
    "              if (count > 0) atomicWriteSync(this.sessionBindingsPath(), JSON.stringify({ v: 1, agents: all }, null, 2))\n" +
    "              return count\n" +
    "            })\n" +
    "          } catch (error) { plusCleanupWarning = String((error && error.message) || error) }\n" +
    "        } catch (error) {"),
  );
  edits.push(E(store,
    "    const state = this.manageEngagements({ action: 'list' })\n" +
    "    if (warning) state.warnings.push('维护锁释放失败：' + warning.code)\n" +
    "    return state",
    "    const state = this.manageEngagements({ action: 'list' })\n" +
    "    if (warning) state.warnings.push('维护锁释放失败：' + warning.code)\n" +
    "    if (action === 'archive') state.unbound = plusUnbound\n" +
    "    if (plusCleanupWarning) state.warnings.push('会话绑定清理失败：' + plusCleanupWarning)\n" +
    "    return state"),
  );
  // 列表同步只和最新 UI 选择比较，迟到的管理/刷新响应不能把已成功的激活拉回旧靶标。
  edits.push(E("client.js",
    "      const id = list.some((x) => x.id === preferred) ? preferred : r.current || list[0]?.id || null;\n" +
    "      if (id !== eng) {\n" +
    "        setErr(null);\n" +
    "        setSnapshot(null);\n" +
    "        setDigest(null);\n" +
    "        setEng(id);\n" +
    "      }\n" +
    "      if (refresh || id !== eng) loadSnapshot(id);",
    "      rtEngagementsRef.current = list;\n" +
    "      const id = list.some((x) => x.id === preferred) ? preferred : r.current || list[0]?.id || null;\n" +
    "      const plusCurrent = rtEngRef.current ?? eng;\n" +
    "      if (id !== plusCurrent) {\n" +
    "        rtEngRef.current = id;\n" +
    "        setErr(null);\n" +
    "        setSnapshot(null);\n" +
    "        setDigest(null);\n" +
    "        setEng(id);\n" +
    "      }\n" +
    "      if (refresh || id !== plusCurrent) loadSnapshot(id);"),
  );
  // 管理操作采用最新 UI 选择（rtEngRef），不清掉仍在服务端生效的激活回调；归档后清理已失效的跟随状态。
  edits.push(E("client.js",
    "        ++listSeq.current;\n" +
    "        syncList(r, eng, false);\n" +
    "        setManager(r);",
    "        ++listSeq.current;\n" +
    "        const plusList = Array.isArray(r?.engagements) ? r.engagements : [];\n" +
    "        if (rtPendingActivationTarget.current && !plusList.some((x) => x.id === rtPendingActivationTarget.current)) {\n" +
    "          ++rtActivationGeneration.current;\n" +
    "          rtPendingActivation.current = null;\n" +
    "          rtPendingActivationTarget.current = null;\n" +
    "        }\n" +
    "        syncList(r, rtEngRef.current ?? eng, false);\n" +
    "        setManager(r);\n" +
    "        const plusStillListed = (target) => Boolean(target) && plusList.some((x) => x.id === target);\n" +
    "        if (rtBoundEngRef.current && !plusStillListed(rtBoundEngRef.current)) {\n" +
    "          rtBoundEngRef.current = null;\n" +
    "          setBoundEng(null);\n" +
    "          setFollowing(false);\n" +
    "        }\n" +
    "        const plusSid = action === \"list\" ? \"\" : rtSessionId();\n" +
    "        if (plusSid) {\n" +
    "          try {\n" +
    "            const boundNow = await api({ op: \"sessionBinding\", session: plusSid });\n" +
    "            const currentBound = boundNow && boundNow.ok === true && plusStillListed(boundNow.bound) ? boundNow.bound : null;\n" +
    "            rtBoundEngRef.current = currentBound;\n" +
    "            setBoundEng(currentBound);\n" +
    "            setFollowing(Boolean(currentBound));\n" +
    "          } catch { /* 权威绑定暂不可读时保留已按名册清理的本地状态 */ }\n" +
    "        }"),
  );
  // Windows 官方桌面更新：补丁 #45 的助手查找名单加入 Plus 自己的包名。
  edits.push(E("lib/patches/new-tools.mjs",
    String.raw`const helpers = [\"desktop\", \"web\"].flatMap(profile => [\"dsh-purge-community\", `,
    String.raw`const helpers = [\"desktop\", \"web\"].flatMap(profile => [\"dsh-purge-plus\", \"dsh-purge-community\", `));
  // 解绑在途时锁定靶标切换与管理操作，避免新激活的迟到回包重新点亮已解除的绑定。
  edits.push(E("client.js",
    "    const manage = async (action, row = {}) => {\n" +
    "      if (busy) return;\n" +
    "      setBusy(true);",
    "    const manage = async (action, row = {}) => {\n" +
    "      if (busy || rtUnbindingRef.current) return;\n" +
    "      setBusy(true);"),
  );
  edits.push(E("client.js",
    "            disabled: busy || creating,\n" +
    "            value: eng || \"\",",
    "            disabled: busy || creating || rtUnbinding,\n" +
    "            value: eng || \"\","),
  );
  return edits;
}
