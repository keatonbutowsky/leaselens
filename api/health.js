// GET /api/health -> deployment status (no secrets)
import { library, MODEL, sendJson } from "./_lib.js";

export default async function handler(req, res) {
  const lib = library();
  const ids = Object.keys(lib.leases);
  sendJson(res, 200, {
    ok: true,
    model: MODEL,
    ai_configured: Boolean(process.env.ANTHROPIC_API_KEY),
    leases: ids.length,
    abstracts: ids.filter((id) => lib.leases[id].abstract).length,
    playbook_rules: lib.playbook.length,
  });
}
