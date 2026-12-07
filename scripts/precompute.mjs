// Pre-build abstracts for the sample library: node --env-file=<.env> scripts/precompute.mjs [--force] [--effort medium] [id ...]
import fs from "node:fs";
import path from "node:path";
import { library, abstractLease } from "../api/_lib.js";

const args = process.argv.slice(2);
const force = args.includes("--force");
const effIdx = args.indexOf("--effort");
const effort = effIdx >= 0 ? args[effIdx + 1] : "medium";
const conc = Number((args.find((a) => a.startsWith("--concurrency=")) || "--concurrency=2").split("=")[1]);
const only = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--effort");

const lib = library();
const outDir = path.join(process.cwd(), "data", "abstracts");
fs.mkdirSync(outDir, { recursive: true });
const ids = Object.keys(lib.leases).filter((id) => !only.length || only.includes(id));
const queue = ids.filter((id) => force || !fs.existsSync(path.join(outDir, `${id}.json`)));
console.log(`Abstracting ${queue.length} of ${ids.length} leases at effort=${effort}, concurrency=${conc}`);

let totalIn = 0, totalOut = 0, totalCacheR = 0, totalCacheW = 0;
async function worker() {
  while (queue.length) {
    const id = queue.shift();
    const l = lib.leases[id];
    const t0 = Date.now();
    try {
      const a = await abstractLease(l.text, l.meta.title, effort);
      fs.writeFileSync(path.join(outDir, `${id}.json`), JSON.stringify(a, null, 1));
      const u = a.stats.usage;
      totalIn += u.input_tokens || 0; totalOut += u.output_tokens || 0; totalCacheR += u.cache_read_input_tokens || 0; totalCacheW += u.cache_creation_input_tokens || 0;
      console.log(`OK  ${id}  ${((Date.now() - t0) / 1000).toFixed(1)}s  fields ${a.stats.fields_found}/${a.stats.fields_total}  quotes verified ${a.stats.verified}/${a.stats.quotes}  flags ${a.flags.length}  usage ${JSON.stringify(u)}`);
    } catch (e) {
      console.log(`ERR ${id}  ${e?.status || ""} ${e?.message}`);
    }
  }
}
await Promise.all(Array.from({ length: conc }, worker));
// Opus 5.5 list prices: $4/M input, $20/M output, cache write 1.25x, cache read $0.20/M
const cost = (totalIn * 4 + totalOut * 20 + totalCacheW * 5 + totalCacheR * 0.2) / 1e6;
console.log(`Totals: input ${totalIn}, output ${totalOut}, cache write ${totalCacheW}, cache read ${totalCacheR}, est. cost $${cost.toFixed(2)}`);
