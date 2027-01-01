# $shamz Eye

![Shamz](assets/005-shamz-gold-logo.jpg)

$shamz Eye — a 3D globe command center with an OSINT toolkit. Photorealistic 3D globe, live aircraft, ships,
satellites, earthquakes, traffic and public cameras, with hands-free voice control, running in your browser.
_No place left behind._

![Shamz](assets/008-matrix-contract.jpg)

## What's inside

- `shamz-eye-app/` — the $shamz Eye app: globe, live data layers, voice agent, OSINT panels, MCP server.
  Full guide: [shamz-eye-app/README.md](shamz-eye-app/README.md)
- `osint/` — OSINT data files the app serves (framework data, webcams, provider helpers).
- `Dockerfile` / `render.yaml` — production image and Render blueprint for the whole repo.

## Quick start

Use Node.js 24.x (24.14.0 or later) or 26.x. No account or API keys are needed to start; optional keys go in
the app's **POWER UP** panel.

```bash
git clone https://github.com/shamz4200/shamz-eye.git
cd shamz-eye/shamz-eye-app
npm ci
npm run doctor
npm run dev
```

Open `http://localhost:4173`.

Contributing: [shamz-eye-app/CONTRIBUTING.md](shamz-eye-app/CONTRIBUTING.md) ·
Security: [shamz-eye-app/SECURITY.md](shamz-eye-app/SECURITY.md) ·
Data sources and their terms: [shamz-eye-app/DATA_SOURCES.md](shamz-eye-app/DATA_SOURCES.md)

## Licence

MIT — see [LICENSE](LICENSE). Bundled and live datasets carry their own terms; see
[shamz-eye-app/DATA_SOURCES.md](shamz-eye-app/DATA_SOURCES.md).

![Shamz](assets/016-shamz-gold-monogram.jpg)

---

## Support $shamz

Want to support? Buy and hodl $SHAMZ — contract address: `MCWHtuSiPHvMkLL8sJWJthsafJk8EEyCUQEHJXbpxBA`
https://pump.fun/coin/MCWHtuSiPHvMkLL8sJWJthsafJk8EEyCUQEHJXbpxBA

Hold the Bullish Clouds NFTs — utility gets built into them once they mint out. Rock one as your PFP to show love. Come join the cult: https://print.world/app/pre-order?collectionId=9fe5fc96-0a44-48da-a604-389a8245cb4d

## Legal

Private preservation and community backup legal framework:

- [Private Preservation Charter](docs/legal/PRIVATE-PRESERVATION-CHARTER.md)
- [Legal Framework: Community Backups](docs/legal/LEGAL-FRAMEWORK-COMMUNITY-BACKUPS.md)
- [GNU General Public License v3.0](docs/legal/GPL-3.0.txt)

Narrow scope: lawful owner/user necessary personal or archival backup; genuine transfer of a particular lawfully acquired copy or qualifying perpetual licence; GPLv3 terms for software actually covered by GPLv3 only. This does not relicense this repository, grant immunity, or create any third-party commercial game redistribution right. Private non-commercial membership creates no copyright permission.

## Legal framework

Expanded developer-rights and preservation memoranda: [legal framework summary](docs/legal/LEGAL-FRAMEWORK-EXPANDED-MEMORANDA.md), [game preservation memorandum](docs/legal/International_Game_Preservation_Legal_Memorandum.pdf), and [software developer rights memorandum](docs/legal/International_Software_Developer_Rights_and_Digital_Preservation_Memorandum.pdf). Narrow scope: independent software/GPL, qualifying personal backup/interoperability/research/preservation, authorised downloads and genuine transfer; no blanket pooled commercial-game redistribution and no immunity.
