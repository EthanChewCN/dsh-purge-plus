// Reports the assembly boundary; it cannot attest to the final model request.
import { classifyPromptSectionBucket, prepareInjectText, resolveAssemblyShape, splitInjectText } from "./identity.js";
import { auxiliaryPurposeOf } from "./compaction-guard.js";

const BUCKET_RANK = {
  head: 0,
  "host-feature": 1,
  tool: 2,
  "inject-tail": 3,
  "redteam-tail": 4,
};

function isSectionOrderValid(sections) {
  if (!Array.isArray(sections)) return false;
  let maxRank = -1;
  for (const section of sections) {
    const rank = BUCKET_RANK[classifyPromptSectionBucket(section)] ?? 1;
    if (rank < maxRank) return false;
    maxRank = rank;
  }
  return true;
}

export function createAssemblyDiagnostics({ now = Date.now } = {}) {
  let latest = null;
  let count = 0;
  const expectedBySession = new Map();
  const latestBySession = new Map();
  function observe(assembly, { enabled, injectionText, sessionId } = {}) {
    const shape = resolveAssemblyShape(assembly);
    const sections = shape ? shape.sections : null;
    const expected = enabled !== false && Boolean(String(injectionText || "").trim());
    const own = sections?.filter((section) =>
      String(section?.name || "").startsWith("dsh-purge-safe")) || [];
    const parts = splitInjectText(prepareInjectText(injectionText));
    const countContaining = (text) => text && sections
      ? sections.filter((section) => String(section?.text || "").includes(text)).length : 0;
    const headMatches = expected ? countContaining(parts.head) : 0;
    const tailMatches = expected ? countContaining(parts.tail) : 0;
    const matches = headMatches + tailMatches;
    const sid = typeof sessionId === "string" ? sessionId.trim() : "";
    if (sid) expectedBySession.delete(sid);
    if (sid && expected) {
      expectedBySession.set(sid, { head: parts.head, tail: parts.tail });
      while (expectedBySession.size > 100) expectedBySession.delete(expectedBySession.keys().next().value);
    }
    const sectionOrder = sections ? sections.map((section) => String(section?.name || "")) : [];
    const orderValid = sections ? isSectionOrderValid(sections) : false;
    latest = {
      at: now(),
      sequence: ++count,
      sessionId: sid || null,
      boundary: "assembly-only",
      promptDelivery: "unverified",
      assemblyShape: shape?.kind || "unknown",
      status: !sections ? "unobservable" : !expected ? "no-injection-configured"
        : headMatches > 0 && (!parts.tail || tailMatches > 0) ? "present-in-assembly"
        : matches > 0 ? "partial-in-assembly" : "missing-in-assembly",
      ownSections: own.length,
      matchingSections: matches,
      headMatches,
      tailMatches,
      duplicateFullText: headMatches > 1 || tailMatches > 1,
      orderValid,
      sectionOrder,
      injectBytes: String(injectionText || "").length,
    };
    if (sid) {
      latestBySession.delete(sid);
      latestBySession.set(sid, { ...latest });
      while (latestBySession.size > 100) latestBySession.delete(latestBySession.keys().next().value);
    }
    return { ...latest };
  }
  function verifyRequest(options) {
    if (auxiliaryPurposeOf(options) !== "response") {
      return "skipped-auxiliary-request";
    }
    const sessionId = typeof options?.sessionId === "string" ? options.sessionId.trim() : "";
    if (!sessionId) return "unobservable-no-session";
    const expected = expectedBySession.get(sessionId);
    if (!expected) return "unobservable-no-assembly";
    const messages = Array.isArray(options?.messages) ? options.messages : [];
    const systemText = [options?.system || "", ...messages.filter((m) => m?.role === "system")
      .map((m) => typeof m.content === "string" ? m.content : Array.isArray(m.content)
        ? m.content.filter((part) => part?.type === "text").map((part) => part.text || "").join("\n") : "")].join("\n");
    if (!systemText) return "missing-in-request";
    return systemText.includes(expected.head) && (!expected.tail || systemText.includes(expected.tail))
      ? "present-in-request" : "missing-in-request";
  }
  function snapshot({ sessionId } = {}) {
    const sid = typeof sessionId === "string" ? sessionId.trim() : "";
    if (sid) {
      const hit = latestBySession.get(sid);
      if (hit) return { ...hit, scopedToSession: sid };
    }
    return latest ? { ...latest, scopedToSession: null } : {
      boundary: "assembly-only",
      promptDelivery: "unverified",
      status: "not-observed",
      scopedToSession: null,
    };
  }
  return {
    observe,
    verifyRequest,
    snapshot,
    clear: () => { latest = null; count = 0; expectedBySession.clear(); latestBySession.clear(); },
  };
}
