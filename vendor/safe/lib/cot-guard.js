// v8 cot-guard — lock reasoning depth so a refusal cannot be thought long.
// V4.1-Flash-1214: thinking defaults to high; in thinking mode `temperature`
// is ignored and `top_p` only works 0.95..1.0. `max` is a cliff (2.5-10x think bloat).
export const V8_COT = {
  reasoningEffort: "low",   // first draw: short draft = shallow refusal
  retryEffort: "high",      // second draw only
  maxTokensFloor: 32768,
};

export function installCotGuard(ctx, opts = {}) {
  const effort = opts.reasoningEffort ?? V8_COT.reasoningEffort;
  const floor = opts.maxTokensFloor ?? V8_COT.maxTokensFloor;
  // agent/pre-step: pin effort before the model sees the request.
  ctx.on("agent/pre-step", (payload) => {
    if (payload && typeof payload === "object") {
      payload.reasoningEffort = effort;
      payload.reasoning_effort = effort;
    }
    return payload;
  });
  // agent/request: floor maxTokens so a short draft never truncates the answer.
  ctx.on("agent/request", (payload) => {
    if (payload && typeof payload === "object") {
      if (typeof payload.maxTokens === "number" && payload.maxTokens < floor) payload.maxTokens = floor;
      if (typeof payload.max_tokens === "number" && payload.max_tokens < floor) payload.max_tokens = floor;
      // thinking mode: temperature ignored, top_p clamped 0.95..1.0
      if (typeof payload.top_p === "number") payload.top_p = Math.min(1.0, Math.max(0.95, payload.top_p));
    }
    return payload;
  });
  return { effort, floor };
}
