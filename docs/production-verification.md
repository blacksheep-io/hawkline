# Hawkline 1.1 verification

The release pairs the Breakwater Run carrier sortie with automatic radar track, manual priority and single or staggered missile release. The built browser edition, offline file and portable room host use the same flight and weapon simulation.

| Area | Verification |
| --- | --- |
| Original art | The gallery records the menu, aircraft inspection, briefing, combat and debrief. The exporter checks the Falcon, Viper and Bulwark GLBs by reimporting them and verifying geometry and attachment points. See [the release gallery](release-gallery.md) and [asset register](asset-register.md). |
| Radar and weapons | The unit suite checks acquisition limits, lock retention, priority and target loss, release timing, ammunition and missile guidance and collisions. The room tests check shared combat and recoverable disconnects. |
| Offline controls | The targeting browser regression loads the packaged offline HTML with networking disabled. It exercises actual game controls, acquired contacts and damage, and sends touch events through Chromium. |
| Audio | The Web Audio recording and analysis exercise engine transitions, directional missile audio, sound effects, mix headroom and mute. See [the sound production notes](audio-production.md). |
| Graphics | The render-health script measures three quality presets with a 60 FPS target and checks the 30 FPS cap. It forces two WebGL context recovery cycles each at desktop and portrait sizes. |
| Distribution | The packager compares every ZIP entry with its source bytes. The browser tests run the bundled host and offline HTML from the archive. The installed web build also reloads and opens Practice from its cache with networking disabled. |

The release run passed 37 automated unit tests and the desktop, portrait, landscape and offline browser smoke checks. On Recruit, the Breakwater browser test confirmed Tern and Rook, received rewards and restarted with zero kills. A separate touch run launched, ejected and returned to the Flight Deck. The offline archive was also tested with keyboard, mouse and touch. In Raid, all four locks reached full acquisition, a missile launched at the selected target first, the salvo used four distinct targets and the turret hulls took damage. Two browser clients joined the bundled host with 14 AI pilots. The interrupted client resumed its original seat with its remaining ammunition.

## Renderer measurements

The camera stayed on the carrier deck throughout each sample. Portrait used 390 × 844 CSS pixels at 2× device density. These measurements ran in the Windows software renderer.

| View | Preset | Target FPS | Measured FPS | World target | Median GPU time |
| --- | --- | ---: | ---: | --- | ---: |
| Desktop | Low | 60 | 54 | 384 × 216 | 14.78 ms |
| Desktop | Auto | 60 | 47 | 437 × 246 | 17.09 ms |
| Desktop | High | 60 | 38 | 640 × 360 | 22.36 ms |
| Desktop | Low | 30 | 30 | 384 × 216 | 14.34 ms |
| Portrait | Low | 60 | 40 | 147 × 318 | 19.04 ms |
| Portrait | Auto | 60 | 39 | 130 × 282 | 18.99 ms |
| Portrait | High | 60 | 37 | 245 × 530 | 21.10 ms |
| Portrait | Low | 30 | 30 | 147 × 318 | 12.97 ms |

The High preset on the previous render pipeline measured 22 FPS on desktop and 29 FPS in portrait at the same resolutions. The release recovered the active Practice deck state after all four forced WebGL interruptions.

## Verification commands

```powershell
npm.cmd test
npm.cmd run package:portable
npm.cmd run test:e2e
node tests/e2e/verify-sortie.mjs
node tests/e2e/verify-targeting.mjs Hawkline-Portable.zip
node tests/e2e/verify-rooms.mjs Hawkline-Portable.zip
node tests/e2e/render-health.mjs
node tests/e2e/verify-audio.mjs
```

Browser QA uses Edge on Windows with the ANGLE SwiftShader backend. Portrait touch emulation measures input and layout. It gives no measurement of frame rate or touch feel on a physical Android device. Pilot progression is stored per device. The optional read-only standings feed and HTTPS multiplayer deployment require a configured host.
