# HAWKLINE — Project Constitution & Architectural Decisions

**Title:** HAWKLINE  
**Tagline:** Own the Skies. Break the Formation.  
**Academic Focus:** Undergraduate Computer Graphics Capstone — Purpose-Built WebGL 2 Retro 3D Graphics & Flight Engine  

---

## 1. Core Architectural Pillars

1. **Pixel rendering pipeline.** Three.js draws the aircraft, terrain and structures with custom GLSL materials. Native WebGL 2 draws the sky, ocean, instanced scenery and particles into the same low-resolution color and depth buffers. A fullscreen shader samples individual texels, applies the palette and ordered dithering, and scales the result to the display. The game owns its flight math, mesh generation, culling and camera transforms.
2. **Coordinate System Convention:** Standard right-handed Y-up 3D world space:
   - `+Y`: Altitude (Up), ocean plane at `y = 0`.
   - `+X`: East (Right), `+Z`: South.
   - Local aircraft space: `-Z` nose forward, `+X` right wing, `+Y` canopy up.
   - All matrices are 4×4 column-major `Float32Array` compatible directly with `gl.uniformMatrix4fv`.
3. **Deterministic Decoupled Simulation:** Fixed timestep `FIXED_DT = 1 / 60` s (`16.667 ms`) with frame accumulator and render interpolation (`alpha`), cleanly separated from WebGL 2 rendering so offline bots and optional authoritative multiplayer share identical physics rules.
4. **Dual Distribution Targets:**
   - **Hosted Edition (`npm run build`):** Modular Vite ES build, PWA service worker, optional published standings from Supabase and an optional authoritative WebSocket room server. Pilot progression is stored locally.
   - **Offline Academic Edition (`npm run build:offline`):** Self-contained single HTML file (`dist-offline/hawkline-offline.html`) bundled as classic IIFE JS + inline CSS so it runs directly via `file://` with zero network dependencies.
   - **Local multiplayer.** With `npm run dev`, two browsers can open Multiplayer and join the same room. An empty room code joins PUBLIC. The server runs both flight physics and combat at 60 ticks per second and fills empty seats with AI pilots. For a hosted build, set `VITE_MULTIPLAYER_WS_URL` before building and run the room service with `npm run server`.
5. **Backward-Compatible Validated Persistence:** Preserves `localStorage.hawk` save progress through strict schema validation and non-destructive v1 → v2 migration.
6. **Distinct Desktop & Mobile Layouts:** Native multitouch drag steering + 4-button action cluster + safe-area awareness on mobile portrait/landscape; crisp tactical corner clusters & keybind prompts on desktop; full Gamepad API support.
