/* [dsh-purge-plus] Unified runtime-policy HTTP route plus Safe3 capability
 * endpoints. Settings writes go through /dsh-purge-plus/policy only; the old
 * settings write route is retired (410). Read-only snapshot diagnostics,
 * prompt history and lexicon self-test remain available.
 */
import * as core from "../core.js";
import { safe3Home, safe3Snapshot, loadLexiconSettings } from "./features.js";
import { testEscapeText } from "./escape.js";
import { listSnapshots, readSnapshot, saveSnapshot, deleteSnapshot } from "./prompt-history.js";
import { readPolicy, applyPolicyChange } from "../runtime-policy.js";

function jsonErrorStatus(error) {
  const message = String(error?.message || error);
  if (message === "request body too large") return 413;
  if (error instanceof SyntaxError || /Unexpected (?:token|end)|JSON/i.test(message)) return 400;
  return 500;
}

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
          sendJson(response, jsonErrorStatus(error), { ok: false, error: String(error?.message || error) });
        }
        return;
      }
      if (request.method === "POST") {
        sendJson(response, 410, { ok: false, error: "旧设置写入口已退役，请使用 /dsh-purge-plus/policy" });
        return;
      }
      response.writeHead(405, { allow: "GET" });
      response.end();
    },
  }, "dsh-purge-plus: safe3 snapshot");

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
        sendJson(response, jsonErrorStatus(error), { ok: false, error: String(error?.message || error) });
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
          const action = body && body.action !== undefined && body.action !== null && body.action !== ""
            ? String(body.action)
            : "restore";
          if (!["save", "restore", "delete"].includes(action)) {
            sendJson(response, 400, { ok: false, error: "未知 action；只允许 save / restore / delete" });
            return;
          }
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
          const restored = saved && typeof saved.content === "string" ? saved.content : content;
          sendJson(response, 200, { ok: true, restored: id, bytes: Buffer.byteLength(restored, "utf8"), items: listSnapshots(h) });
          return;
        }
        response.writeHead(405, { allow: "GET, POST" });
        response.end();
      } catch (error) {
        sendJson(response, jsonErrorStatus(error), { ok: false, error: String(error?.message || error) });
      }
    },
  }, "dsh-purge-plus: safe3 prompt history");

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
        sendJson(response, jsonErrorStatus(error), { ok: false, error: String(error?.message || error) });
      }
    },
  }, "dsh-purge-plus: runtime policy");
}
