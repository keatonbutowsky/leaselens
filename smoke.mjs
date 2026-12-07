import Anthropic from "@anthropic-ai/sdk";
const client = new Anthropic();
const t0 = Date.now();
const { data: r, response } = await client.beta.messages.create({
  model: "claude-opus-5-5", max_tokens: 2000,
  betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
  output_config: { effort: "low", format: { type: "json_schema", schema: { type: "object", additionalProperties: false, required: ["a", "n"], properties: { a: { type: "string" }, n: { anyOf: [{ type: "number" }, { type: "null" }] } } } } },
  messages: [{ role: "user", content: "Return a='ok' and n=null." }],
}).withResponse();
console.log(r.stop_reason, r.content.filter((b) => b.type === "text").map((b) => b.text).join(""), Date.now() - t0, "ms");
for (const [k, v] of response.headers.entries()) if (k.startsWith("anthropic-ratelimit")) console.log(k, v);
