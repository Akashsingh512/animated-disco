// Local stand-in for the Anthropic API, used ONLY for automated tests so no money
// is spent. Start it, then run the app with
//   ANTHROPIC_BASE_URL=http://localhost:4010 ANTHROPIC_API_KEY=mock-key
// It answers /v1/messages/count_tokens and /v1/messages like the real API shape,
// building a plausible plan from the transcript it receives.
import http from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";

const PORT = +(process.env.MOCK_PORT ?? 4010);
mkdirSync("test-output", { recursive: true });
let n = 0;

function textOf(body) {
  const parts = [];
  for (const m of body.messages ?? []) for (const b of Array.isArray(m.content) ? m.content : [{ type: "text", text: m.content }]) if (b.type === "text") parts.push(b.text);
  return parts.join("\n");
}

function makePlan(body) {
  const text = textOf(body);
  const lines = [...text.matchAll(/^\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)\] (.+)$/gm)].map((m) => ({ start: +m[1], end: +m[2], text: m[3] }));
  const change = /Change request: (.+)$/m.exec(text)?.[1]?.toLowerCase();
  const current = /Current plan:\n(.+)$/m.exec(text)?.[1];
  if (change && current) {
    const plan = JSON.parse(current);
    if (change.includes("no hook")) plan.hookText = "";
    if (change.includes("shorter")) plan.segments = plan.segments.slice(0, Math.max(1, plan.segments.length - 1));
    if (change.includes("1:1") || change.includes("square")) plan.aspect = "1:1";
    plan.summary = `Applied your change: ${change}`;
    return plan;
  }
  const good = lines.filter((l) => /living|light|kitchen|appliances|balcony|view|city|book|description/i.test(l.text));
  return {
    summary: "Kept the room highlights and the call to action, dropped the hesitation.",
    aspect: "9:16",
    segments: [
      ...good.map((l) => ({ start: l.start, end: l.end, reason: l.text.slice(0, 40) })),
      { start: 990, end: 999, reason: "deliberately out of range (validation test)" },
    ],
    removeSilences: true,
    captions: { enabled: true, style: "bold-center", uppercase: true },
    hookText: "City view apartment",
    musicVolume: 0.15,
    logoPosition: "top-left",
  };
}

http
  .createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      const body = raw ? JSON.parse(raw) : {};
      const tokens = Math.ceil(raw.length / 4);
      const send = (code, obj) => {
        res.writeHead(code, { "content-type": "application/json", "request-id": `req_mock_${n}` });
        res.end(JSON.stringify(obj));
      };
      const authed = req.headers["x-api-key"] === "mock-key" || req.headers.authorization === "Bearer mock-key";
      if (!authed) console.log("401 for", req.url, "auth headers:", Object.keys(req.headers).filter((h) => /key|auth|beta|version/.test(h)).map((h) => `${h}=${h === "x-api-key" || h === "authorization" ? String(req.headers[h]).slice(0, 12) + "…" : req.headers[h]}`).join(" "));
      if (!authed) return send(401, { type: "error", error: { type: "authentication_error", message: "invalid api key" } });
      if (req.url?.startsWith("/v1/messages/count_tokens")) return send(200, { input_tokens: tokens });
      if (req.url?.startsWith("/v1/messages")) {
        n++;
        writeFileSync(`test-output/mock-request-${n}.json`, JSON.stringify({ ...body, messages: body.messages?.map((m) => ({ ...m, content: m.content.map((b) => (b.type === "image" ? { ...b, source: { ...b.source, data: `<${b.source.data.length} base64 chars>` } } : b)) })) }, null, 2));
        if (body.model !== "claude-haiku-5-5") return send(400, { type: "error", error: { type: "invalid_request_error", message: `unexpected model ${body.model}` } });
        if (!body.output_config?.format) return send(400, { type: "error", error: { type: "invalid_request_error", message: "expected structured output format" } });
        return send(200, {
          id: `msg_mock_${n}`,
          type: "message",
          role: "assistant",
          model: body.model,
          content: [{ type: "text", text: JSON.stringify(makePlan(body)) }],
          stop_reason: "end_turn",
          stop_sequence: null,
          stop_details: null,
          usage: { input_tokens: tokens, output_tokens: 700, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        });
      }
      send(404, { type: "error", error: { type: "not_found_error", message: req.url } });
    });
  })
  .listen(PORT, () => console.log(`mock Anthropic API on http://localhost:${PORT}`));
