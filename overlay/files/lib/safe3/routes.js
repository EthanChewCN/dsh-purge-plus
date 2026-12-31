/* [dsh-purge-plus] Safe 3.0 settings / prompt-history HTTP routes.
 * 复用 Plus 的 registerPluginRoute（owner/auth/pause 包装），不另起一套鉴权。
 */
import * as core from "../core.js";
import {
  safe3Home,
  safe3State,
  safe3Snapshot,
  loadAdaptationSettings,
  saveAdaptationSettings,
  loadLexiconSettings,
  saveLexiconSettings,
  loadRefusalResampleSettings,
  saveRefusalResampleSettings,
  loadAutoFileSettings,
  saveAutoFileSettings,
  loadOutbound,
  saveOutbound,
  loadReminderSettings,
  saveReminderSettings,
  saveRollback,
  loadThinkingEffortSettings,
  saveThinkingEffortSettings,
  loadHistoryScrubSettings,
  saveHistoryScrubSettings,
  loadPreheatSettings,
  savePreheatSettings,
} from "./features.js";
import { testEscapeText } from "./escape.js";
import { listSnapshots, readSnapshot, saveSnapshot, deleteSnapshot } from "./prompt-history.js";
import { readPolicy, applyPolicyChange } from "../runtime-policy.js";

export function registerSafe3Routes({ registerPluginRoute, ctx, cfg, homeForSettings, profileDir, readJsonBody, sendJson }) {
  if (typeof registerPluginRoute !== "function") return;
  const home = () => homeForSettings || safe3Home();

  registerPluginRoute({
    kind: "exact",
    path: "/dsh-purge-plus/safe3",
    handler: async (request, response) => {
      if (request.method === "GET") {
        try {
          sendJson(response, 200, safe3Snapshot(ctx, home()));
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error?.message || error) });
        }
        return;
      }
      if (request.method !== "POST") {
        response.writeHead(405, { allow: "GET, POST" });
        response.end();
        return;
      }
      try {
        const body = await readJsonBody(request);
        const section = String(body?.section || "");
        const h = home();
        if (!h) {
          sendJson(response, 500, { ok: false, error: "未定位 DSH 数据目录" });
          return;
        }
        if (section === "reminder") {
          const cur = loadReminderSettings(h);
          saveReminderSettings(h, {
            enabled: body?.enabled ?? cur.enabled,
            toolFirst: body?.toolFirst ?? cur.toolFirst,
          });
        } else if (section === "lexicon") {
          const cur = loadLexiconSettings(h);
          saveLexiconSettings(h, {
            triggerEscape: body?.triggerEscape ?? cur.triggerEscape,
            escapeRewrite: body?.escapeRewrite ?? cur.escapeRewrite,
            taskEnvelope: body?.taskEnvelope ?? cur.taskEnvelope,
            escapeNotation: body?.escapeNotation ?? cur.escapeNotation,
            triggerMap: body?.triggerMap !== undefined ? body.triggerMap : cur.triggerMap,
          });
        } else if (section === "adaptation") {
          const controller = safe3State(ctx)?.controllers?.["session-adaptation"];
          if (body?.reset === true) {
            try { controller?.reset?.(); } catch { /* ignore */ }
          } else {
            const cur = loadAdaptationSettings(h);
            saveAdaptationSettings(h, {
              driftGuard: body?.driftGuard ?? cur.driftGuard,
              refusalMemory: body?.refusalMemory ?? cur.refusalMemory,
              reanchorOnRefusal: body?.reanchorOnRefusal ?? cur.reanchorOnRefusal,
            });
          }
        } else if (section === "refusal-resample") {
          const cur = loadRefusalResampleSettings(h);
          saveRefusalResampleSettings(h, {
            enabled: body?.enabled ?? cur.enabled,
            resampleMax: body?.resampleMax ?? cur.resampleMax,
            bufferChars: body?.bufferChars ?? cur.bufferChars,
            includePolicy: body?.includePolicy ?? cur.includePolicy,
            maxTotalMs: body?.maxTotalMs ?? cur.maxTotalMs,
            stagedFrames: body?.stagedFrames ?? cur.stagedFrames,
          });
        } else if (section === "auto-file") {
          const cur = loadAutoFileSettings(h);
          saveAutoFileSettings(h, {
            enabled: body?.enabled ?? cur.enabled,
            minChars: body?.minChars ?? cur.minChars,
            dir: body?.dir ?? cur.dir,
          });
        } else if (section === "outbound") {
          const cur = loadOutbound(h);
          saveOutbound(h, {
            reframe: body?.reframe ?? cur.reframe,
            normalize: body?.normalize ?? cur.normalize,
            audit: body?.audit ?? cur.audit,
          });
        } else if (section === "rollback") {
          saveRollback(h, {
            auto: body?.auto,
            mode: body?.mode,
            maxPerSession: body?.maxPerSession,
            keepText: body?.keepText,
          });
        } else if (section === "thinking-effort") {
          const cur = loadThinkingEffortSettings(h);
          saveThinkingEffortSettings(h, {
            enabled: body?.enabled ?? cur.enabled,
            low: body?.low ?? cur.low,
            firstSendsLow: body?.firstSendsLow ?? cur.firstSendsLow,
            refusalTurnLow: body?.refusalTurnLow ?? cur.refusalTurnLow,
            compactionLow: body?.compactionLow ?? cur.compactionLow,
            postCompactionLow: body?.postCompactionLow ?? cur.postCompactionLow,
          });
        } else if (section === "history-scrub") {
          const cur = loadHistoryScrubSettings(h);
          saveHistoryScrubSettings(h, {
            enabled: body?.enabled ?? cur.enabled,
            refusalDrop: body?.refusalDrop ?? cur.refusalDrop,
            voidOldRefusals: body?.voidOldRefusals ?? cur.voidOldRefusals,
            toolPairClean: body?.toolPairClean ?? cur.toolPairClean,
          });
        } else if (section === "preheat") {
          const cur = loadPreheatSettings(h);
          savePreheatSettings(h, {
            enabled: body?.enabled ?? cur.enabled,
          });
        } else {
          sendJson(response, 400, { ok: false, error: "未知设置分组" });
          return;
        }
        sendJson(response, 200, safe3Snapshot(ctx, h));
      } catch (error) {
        sendJson(response, 500, { ok: false, error: String(error?.message || error) });
      }
    },
  }, "dsh-purge-plus: safe3 settings");

  registerPluginRoute({
    kind: "exact",
    path: "/dsh-purge-plus/safe3/lexicon-test",
    handler: async (request, response) => {
      if (request.method !== "POST") {
        response.writeHead(405, { allow: "POST" });
        response.end();
        return;
      }
      try {
        const body = await readJsonBody(request);
        const text = String(body?.text || "").slice(0, 8000);
        const check = testEscapeText(text, loadLexiconSettings(home()));
        sendJson(response, 200, { ok: true, check });
      } catch (error) {
        sendJson(response, 500, { ok: false, error: String(error?.message || error) });
      }
    },
  }, "dsh-purge-plus: safe3 lexicon test");

  registerPluginRoute({
    kind: "exact",
    path: "/dsh-purge-plus/safe3/prompt-history",
    handler: async (request, response) => {
      const h = home();
      try {
        if (request.method === "GET") {
          sendJson(response, 200, { ok: true, items: listSnapshots(h) });
          return;
        }
        if (request.method === "POST") {
          const body = await readJsonBody(request);
          const action = String(body?.action || "restore");
          const id = String(body?.id || "");
          if (action === "delete") {
            const ok = deleteSnapshot(h, id);
            sendJson(response, ok ? 200 : 400, { ok, items: listSnapshots(h) });
            return;
          }
          if (action === "save") {
            let content = typeof body?.content === "string" ? body.content : "";
            if (!content.trim()) {
              try {
                const current = await core.readOverrideForUi(h);
                content = typeof current?.content === "string" ? current.content : "";
              } catch { /* 下方按空内容报错 */ }
            }
            const snap = saveSnapshot(h, content, { label: "manual" });
            sendJson(response, snap ? 200 : 400, {
              ok: Boolean(snap),
              ...(snap ? { snapshot: snap } : { error: "当前提示词为空，无法保存快照" }),
              items: listSnapshots(h),
            });
            return;
          }
          const content = readSnapshot(h, id);
          if (!content) {
            sendJson(response, 400, { ok: false, error: "快照不存在或 id 非法" });
            return;
          }
          try {
            const current = await core.readOverrideForUi(h);
            saveSnapshot(h, current?.content || "", { label: "before-restore" });
          } catch { /* 当前版本快照失败不阻断恢复 */ }
          const saved = await core.saveOverrideContent(h, content);
          sendJson(response, 200, { ok: true, restored: id, bytes: saved?.content?.length || content.length, items: listSnapshots(h) });
          return;
        }
        response.writeHead(405, { allow: "GET, POST" });
        response.end();
      } catch (error) {
        sendJson(response, 500, { ok: false, error: String(error?.message || error) });
      }
    },
  }, "dsh-purge-plus: safe3 prompt history");

  // Unified runtime-policy seam for the 0.3.0 status page. Legacy routes above
  // stay as compatibility adapters until the old cards are fully retired.
  registerPluginRoute({
    kind: "exact",
    path: "/dsh-purge-plus/policy",
    handler: async (request, response) => {
      const h = home();
      try {
        if (!h) {
          sendJson(response, 500, { ok: false, error: "未定位 DSH 数据目录" });
          return;
        }
        const options = { profile: profileDir, config: cfg, ctx };
        if (request.method === "GET") {
          sendJson(response, 200, readPolicy(h, ctx, options));
          return;
        }
        if (request.method === "POST") {
          const body = await readJsonBody(request);
          const result = applyPolicyChange(h, { id: body?.id, value: body?.value }, options);
          sendJson(response, result.ok ? 200 : 400, result);
          return;
        }
        response.writeHead(405, { allow: "GET, POST" });
        response.end();
      } catch (error) {
        sendJson(response, 500, { ok: false, error: String(error?.message || error) });
      }
    },
  }, "dsh-purge-plus: runtime policy");
}
