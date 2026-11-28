# Reference Reconnaissance & Provenance Analysis

**Date:** 2026-11-26  
**Project:** HAWKLINE ("Own the Skies. Break the Formation.")  

---

## 1. Inspected Reference Materials

1. **Supplied Prototype:** `c:\Users\NOYON\Desktop\STORM GAME\hawkline.html` (preserved unmodified at [reference/hawkline-prototype.html](../reference/hawkline-prototype.html) for academic comparison).
2. **Supplied Screenshots (15 images):** 12 mobile portrait captures and 3 desktop captures of STORM: First Lightning (`storm.game`).
3. **Supplied Network Captures:** `storm.game.har` (186 HTTP/WS entries) and `1.har` (239 HTTP/WS entries) inspected strictly on local disk for architectural indicators, asset format signatures, and transport patterns. Raw HAR captures and proprietary assets are **never** copied or committed to this repository.

---

## 2. Confirmed Findings vs. Reasonable Inferences vs. Unknowns

### Confirmed Findings (Verified Directly in Local Materials)

| Domain | Finding | Evidence Source |
| :--- | :--- | :--- |
| **Prototype Rendering** | Uses Canvas 2D (`getContext('2d')`), CPU per-pixel `ImageData` ground-plane raycasting, flat `y=0` ground plane, 4x4 Bayer dithering (`BY`), and 5×11 ASCII aircraft sprites (`SP`). | `hawkline.html` L41–L74, L147–L152 |
| **Prototype Physics & Combat** | Variable `dt` Euler integration; blanket damage immunity while rolling (`j.rl > 0`); continuous gun ammo regeneration (`+15*dt`); no camera roll; no terrain height geometry; no take-off/ejection/audio. | `hawkline.html` L86–L98, L124, L144–L146 |
| **Prototype Persistence** | Uses `localStorage.hawk` storing `{xp, lv, m, jet, own, day, inv}` via `Object.assign` without schema validation. Three aircraft: `Falcon`, `Viper`, `Bulwark`. | `hawkline.html` L47–L50 |
| **Reference Engine Tech** | `storm.game` uses **native WebGL 2** (`webgl2` + GLSL shaders), NOT Three.js, Babylon.js, or PlayCanvas. | Public JS module signatures (`gl-*.js`, `renderer-*.js`, `index-*.js`) in HAR metadata |
| **Reference Asset Pipeline** | Uses binary voxel meshes (`*.vox`), Web Audio API (`sound-*.js`, `music-*.js`), Gamepad API (`getGamepads`), and Web Workers (`Worker` signature). | HAR resource list & tech signatures |
| **Reference Networking** | Uses HTTP endpoints for session/ping/matchmaking plus WebSockets (`/ping/*` text ping/pong, `/room/*` JSON control + binary state frames, `/watch/*` status). | HAR WebSocket entries |
| **Reference Gameplay & UX** | Features carrier take-off (`TAKE OFF / HOLD ACCEL`), 3 views (`BEHIND`, `ABOVE`, `COCKPIT` with holographic tapes/horizon), converging yellow/red missile dodge rings + 3x free counter-volley, 2 kill-streak slots, ejection parachute, 8v8 (`75 kills · 5:00`), and Raid boss mode. | Supplied mobile & desktop screenshots |

### Reasonable Inferences

- The crisp pixelated 3D aesthetic in the reference is achieved by rendering 3D voxel geometry into a low-resolution WebGL 2 framebuffer and upscaling with `GL_NEAREST`, combined with screen-space Bayer dithering on sky/clouds and fog.
- Binary WebSocket frames in `/room/*` carry high-frequency aircraft state snapshots while JSON frames handle discrete lifecycle events (`room`, `go`, `launch`, `here`).

### Unknowns (Not Accessible / Outside Scope)

- Server-side matchmaking/tickrate source implementation, exact internal `.vox` custom binary encoding details, and course-specific university grading rubric constraints.
- Previous multi-AI proposals and extra design discussions referenced in the prompt template were not present as separate files on disk; architectural choices below follow the Master Development Constitution directly.

---

## 3. Originality & Clean-Room Boundary

- Zero proprietary code, shaders, `.vox` binaries, textures, `.webp` artwork, `.webm`/`.mp3` audio, or logos from `storm.game` are copied or included in HAWKLINE.
- The three playable airframes use original faceted mesh designs, canopy panels, wing markings and liveries. The carrier, harbor, bridge, escort vessels, pilot and parachute use original procedural geometry.
- All GLSL shaders, TypeScript simulation systems, Web Audio synthesizers, pixel-art canvas/SVG HUD icons, and UI screens are authored from scratch for HAWKLINE.
