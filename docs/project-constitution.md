# HAWKLINE — Project Constitution & Architectural Decisions

**Title:** HAWKLINE  
**Tagline:** Own the Skies. Break the Formation.  
**Academic Focus:** Undergraduate Computer Graphics Capstone — Purpose-Built WebGL 2 Retro 3D Graphics & Flight Engine  

---

## 1. Core Architectural Pillars

1. **Pure TypeScript + Native WebGL 2 + GLSL ES 3.00:** No React, no Three.js, no heavy runtime frameworks. Every matrix transformation, quaternion, projection, frustum cull, shader, voxel mesher, and framebuffer pass is authored transparently for gameplay performance and academic clarity.
2. **Coordinate System Convention:** Standard right-handed Y-up 3D world space:
   - `+Y`: Altitude (Up), ocean plane at `y = 0`.
   - `+X`: East (Right), `+Z`: South.
   - Local aircraft space: `-Z` nose forward, `+X` right wing, `+Y` canopy up.
   - All matrices are 4×4 column-major `Float32Array` compatible directly with `gl.uniformMatrix4fv`.
3. **Deterministic Decoupled Simulation:** Fixed timestep `FIXED_DT = 1 / 60` s (`16.667 ms`) with frame accumulator and render interpolation (`alpha`), cleanly separated from WebGL 2 rendering so offline bots and optional authoritative multiplayer share identical physics rules.
4. **Dual Distribution Targets:**
   - **Hosted Edition (`npm run build`):** Modular Vite ES build + PWA service worker + optional Supabase persistence + optional authoritative WebSocket room server.
   - **Offline Academic Edition (`npm run build:offline`):** Self-contained single HTML file (`dist-offline/hawkline-offline.html`) bundled as classic IIFE JS + inline CSS so it runs directly via `file://` with zero network dependencies.
5. **Backward-Compatible Validated Persistence:** Preserves `localStorage.hawk` save progress through strict schema validation and non-destructive v1 → v2 migration.
6. **Distinct Desktop & Mobile Layouts:** Native multitouch drag steering + 4-button action cluster + safe-area awareness on mobile portrait/landscape; crisp tactical corner clusters & keybind prompts on desktop; full Gamepad API support.
