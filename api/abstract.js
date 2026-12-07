// POST /api/abstract  { text, title }  -> NDJSON stream: progress events, then { type: "final", abstract }
import { abstractLease, readBody, sendJson, rateLimit, apiErrorMessage } from "./_lib.js";

const MIN_CHARS = 1500;
const MAX_CHARS = 400_000;

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST." });
  if (!process.env.ANTHROPIC_API_KEY) return sendJson(res, 503, { error: "The AI service is not configured on this deployment yet." });
  if (!rateLimit(req, "abstract", 25, 60 * 60 * 1000)) {
    return sendJson(res, 429, { error: "Upload limit reached for this pilot (6 per hour). Please try again later or explore the sample library." });
  }
  const body = await readBody(req);
  const text = String(body.text || "").replace(/\u0000/g, "");
  const title = String(body.title || "Uploaded lease").slice(0, 200);
  if (text.length < MIN_CHARS) return sendJson(res, 400, { error: "That document is too short to be a lease (needs at least 1,500 characters of text). If it is a scanned PDF, it has no text layer to read." });
  if (text.length > MAX_CHARS) return sendJson(res, 400, { error: `That document is too long for the pilot (${text.length.toLocaleString()} characters; limit ${MAX_CHARS.toLocaleString()}).` });

  res.statusCode = 200;
  res.setHeader("Content-Type", "application/x-ndjson; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Accel-Buffering", "no");
  const write = (o) => res.write(JSON.stringify(o) + "\n");
  write({ type: "progress", step: "start", chars: text.length });
  const keepAlive = setInterval(() => write({ type: "ping" }), 8000);
  try {
    const abstract = await abstractLease(text, title, "low", (call) => write({ type: "progress", step: call }));
    console.log(JSON.stringify({ evt: "abstract", chars: text.length, seconds: abstract.stats.seconds, verified_pct: abstract.stats.verified_pct, usage: abstract.stats.usage }));
    write({ type: "final", abstract });
  } catch (err) {
    console.error("abstract error", err?.status, err?.message);
    write({ type: "error", error: apiErrorMessage(err) });
  } finally {
    clearInterval(keepAlive);
    res.end();
  }
}
