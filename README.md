# Neon Labyrinth

A first-person 3D maze game served as a Cloudflare Worker. Every round carves a new maze, hides a
portal in its farthest corner, and times your escape.

**Play it live: [neon-labyrinth.supertrevlig.workers.dev](https://neon-labyrinth.supertrevlig.workers.dev)**

## Play

Open the [live site](https://neon-labyrinth.supertrevlig.workers.dev) and press **Space**. The title
screen explains the controls.

| Key       | Action                  |
| --------- | ----------------------- |
| ↑ / W     | Walk forward            |
| ↓ / S     | Walk backward           |
| ← → / A D | Turn 90°                |
| Esc / P   | Pause · resume          |
| R         | New maze (while paused) |
| M         | Sound on or off         |
| ?         | Field manual            |

The minimap reveals corridors as you explore, and the **Portal Signal** meter brightens as the
portal gets closer. Step through the portal to finish the run; your best time is saved locally.

Add `#seed=1` to the URL to replay the same maze every time — handy while developing.

## Develop

```bash
npm install
npm run dev        # local Worker at http://localhost:5173
npm test           # Worker route tests
npm run check      # format, lint, and type checks
npm run build      # bundle the Worker
npm run deploy     # publish to Cloudflare
```

## Layout

- `src/index.ts` — the Worker routes: `/`, `/game.js`, `/three.min.js`
- `src/page.html` — HUD, title, pause, result, and help screens plus the page styles
- `src/game.js` — maze generation, first-person movement, portal, minimap, and sound
- `src/three.min.js` — vendored three.js 0.180 with bloom passes, served as a global `THREE`
