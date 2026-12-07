# LeaseLens

Cited lease abstracts, owner-side red flags, and lease Q&A for small and mid-size commercial landlords.

Pilot built for ITOM 6216 Generative AI for Business (SMU Cox School of Business, December 2026) by Keaton Butowsky, Enrique Elias, and Andrew Meng.

- `index.html`, `app.js`, `styles.css`: the web app (no build step)
- `api/`: Vercel serverless functions (`abstract`, `ask`, `portfolio`, `feedback`, `health`) calling Claude Opus 5.5 through the Anthropic SDK
- `data/leases/`: 11 commercial leases filed as exhibits with the SEC (source URLs in `index.json`)
- `data/kb/`: the 44-rule owner-side playbook and its 25 public references
- `data/abstracts/`: pre-built abstracts for the sample library

Set `ANTHROPIC_API_KEY` in the deployment environment. Not legal advice.
