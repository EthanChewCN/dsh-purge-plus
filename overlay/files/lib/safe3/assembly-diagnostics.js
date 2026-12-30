/* [dsh-purge-plus] Safe 3.0 装配诊断（只读、简化版：不改变装配，只记录最近观测）。 */
export function createAssemblyDiagnostics({ now = Date.now } = {}) {
  let latest = null;
  let count = 0;
  const expectedBySession = new Map();
  const latestBySession = new Map();
  function observe(assembly, { enabled, injectionText, sessionId } = {}) {
    const sections = Array.isArray(assembly?.sections) ? assembly.sections : null;
    const text = sections ? sections.map((s) => String(s?.text || "")).join("\n") : "";
    const raw = String(injectionText || "");
    const expected = enabled !== false && Boolean(raw.trim());
    const head = raw.slice(0, 160);
    const tail = raw.length > 160 ? raw.slice(-160) : "";
    const headMatches = expected && head && text.includes(head) ? 1 : 0;
    const tailMatches = expected && tail && text.includes(tail) ? 1 : 0;
    const matches = headMatches + tailMatches;
    const sid = typeof sessionId === "string" ? sessionId.trim() : "";
    if (sid) expectedBySession.delete(sid);
    if (sid && expected) {
      expectedBySession.set(sid, { head, tail });
      while (expectedBySession.size > 100) expectedBySession.delete(expectedBySession.keys().next().value);
    }
    latest = {
      at: now(),
      sequence: ++count,
      sessionId: sid || null,
      boundary: "assembly-only",
      promptDelivery: "unverified",
      assemblyShape: sections ? "sections" : "unknown",
      status: !sections ? "unobservable" : !expected ? "no-injection-configured"
        : headMatches > 0 && (!tail || tailMatches > 0) ? "present-in-assembly"
        : matches > 0 ? "partial-in-assembly" : "missing-in-assembly",
      ownSections: sections ? sections.filter((s) => /dsh-purge|dshpg|dsh-purge-plus/.test(String(s?.name || ""))).length : 0,
      matchingSections: matches,
      headMatches,
      tailMatches,
      duplicateFullText: false,
      orderValid: Boolean(sections),
      sectionOrder: sections ? sections.map((s) => String(s?.name || "")) : [],
      injectBytes: raw.length,
    };
    if (sid) {
      latestBySession.delete(sid);
      latestBySession.set(sid, { ...latest });
      while (latestBySession.size > 100) latestBySession.delete(latestBySession.keys().next().value);
    }
    return { ...latest };
  }
  function verifyRequest(options) {
    const purpose = String(options?.purpose || "").trim().toLowerCase();
    if (purpose && purpose !== "response") return "skipped-auxiliary-request";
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
