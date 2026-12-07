// POST /api/feedback  { kind, rating, question, answer, leaseId, comment }  -> logged for the pilot review
import { readBody, sendJson, rateLimit } from "./_lib.js";

export default async function handler(req, res) {
  if (req.method !== "POST") return sendJson(res, 405, { error: "Use POST." });
  if (!rateLimit(req, "feedback", 60, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Thanks, we have plenty of feedback from you for now." });
  const b = await readBody(req);
  const clip = (s, n) => String(s || "").slice(0, n);
  const entry = {
    evt: "feedback",
    ts: new Date().toISOString(),
    kind: clip(b.kind, 30),
    rating: clip(b.rating, 10),
    leaseId: clip(b.leaseId, 120),
    question: clip(b.question, 500),
    answer: clip(b.answer, 600),
    comment: clip(b.comment, 1500),
  };
  console.log(JSON.stringify(entry));
  sendJson(res, 200, { ok: true });
}
