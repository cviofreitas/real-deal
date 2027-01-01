# Real Deal

A multiplayer property game in a painted New England town, for 2 to 7 friends. It runs on Cloudflare: one small Worker, plain files, and a little database for every game.

Cloudflare watches this repository, and every push to `main` updates the site.

- Build command: leave empty
- Deploy command: `npx wrangler deploy`

| Folder | What it is |
| --- | --- |
| `public/` | The finished page. It is built somewhere else and never edited here |
| `src/worker.js` | The game rooms: codes, saving moves, passing them on to everybody |

All rights reserved.
