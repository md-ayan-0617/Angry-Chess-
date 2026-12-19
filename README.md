# The Walnut Court — 3D Slingshot Chess

A photorealistic, single-page 3D **Real Chess + Pull-to-Move Slingshot** web experience built with React, Three.js, `chess.js`, Rapier3D (`@dimforge/rapier3d-compat`), Stockfish 19 WASM, and GSAP (`ScrollTrigger` & `Flip`), powered by custom Blender `.glb` assets with embedded PBR materials.

## Features
- **Full Legal Chess Rules (`chess.js`):** Standard `8×8` ruleset including captures, en passant, castling, pawn promotion modal, check detection, checkmate, stalemate, strict mode, and auto-flip.
- **Pull-to-Move Slingshot Controls:** Pull any legal piece backward to set force and angle with an exact gravity-matched dotted trajectory arc and color-coded landing square preview (`legal`, `capture`, `illegal`/`overshoot`). Captured pieces get physically knocked off the board via Rapier3D.
- **GSAP Scroll Choreography:** Pinned scroll stage seamlessly transitioning from an interactive **360° Hero Showcase** (`0%`) through a 3D weighted board flip (`15%–85%`) into the **Playable Chess Arena + Live Analytics Panel** (`100%`).
- **Built-in Client-Side Chess AI:** Zero-API-key **Stockfish 19 Lite WASM** running in a Web Worker with Easy / Medium / Hard presets and automatic pure-JS Alpha-Beta Minimax fallback, complete with animated bot slingshot throws.
- **5 Switchable Camera Views (`Keys 1–5`):** Classic 3/4, Top-Down Tactical, Behind-the-Piece Aim, Broadcast Side, and Dynamic Follow View with `Reset View` and pinch/`Ctrl+Scroll`/button zoom.

## Local Development

```bash
npm install
npm run dev
```

## Verification & Production Build

```bash
node verify_slingshot_chess.mjs
npm run build
```

## Deploying on Vercel
- **Root Directory:** `./` (when pushing the `game/` directory as the repository root)
- **Framework Preset:** `Vite`
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **Environment Variables:** None required
