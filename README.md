# Hawkline — Air Dominance

Breakwater Run takes a fighter from the carrier deck past Lantern Cay to the Split Crown channel. Choose **Practice** for the briefing, hold **Left Shift** or the flame button to launch, and follow the intercept orders. The results screen records the engagement and awards pilot progression.

## Present the portable edition

Extract the entire ZIP, open the **Hawkline** folder in VS Code and press **F5**. Pick the Edge or Chrome offline configuration. You can also open **dist-offline/hawkline-offline.html** directly in a WebGL 2 browser. Solo play and its local pilot record work offline.

| Control | Keyboard |
| --- | --- |
| Turn, climb and dive | A/D, W/S or arrow keys |
| Boost | Hold Left Shift |
| Cannon | Hold Space |
| Missile | Tap F or right-click for one missile. Hold and release for a salvo against up to four ready locks |
| Cycle target, camera | Tab, C. Click a target marker to give it priority |
| Roll, pause | Q, Esc |

The radar tracks up to four enemies within 1,500 m and a 45° forward cone. Keep contacts ahead until their lock bars fill. Guided releases require a completed lock and a contact within 1,200 m. A missile fired without a launch-ready lock travels straight ahead. On touchscreens, use the missile button the same way, tap a contact or use **Cycle target** to change priority, and hold the cannon button for continuous fire.

## Play with friends

The portable edition includes a bundled room server for Node.js 22 or later. Double-click **Host Multiplayer.cmd** on Windows, or run **node host/server.cjs** in the extracted folder. Leave that terminal open. Choose its local address for your browser and send the printed network address to friends on the same network. If Windows asks, allow Node access on your private network.

Everyone opens **Multiplayer → 8v8 Team Dogfight**, enters the same room code and selects **Join Squadron**. The host simulates flight and combat and fills the remaining seats with AI. A brief connection interruption reserves the pilot's seat for 12 seconds.

For a public host, the same Node process serves the web build and WebSocket rooms on one port. Configure your HTTPS host to forward WebSocket upgrades on **/rooms**, set **PORT** or **HAWKLINE_SERVER_PORT**, and send friends the public HTTPS address. A privately shared computer on Tailscale can use the same LAN host with its Tailscale IPv4 address.

## Develop

Install Node.js 22 or later and run these commands from the project folder.

```sh
npm ci
npm run dev
```

| Command | Output |
| --- | --- |
| `npm test` | Flight, mission, persistence and room regression tests |
| `npm run build` | Type-check and build the web edition in **dist** |
| `npm run build:offline` | Rebuild the single-file demo used by F5 |
| `npm run server` | Serve the current **dist** build and multiplayer rooms |
| `npm run test:e2e` | Exercise built desktop, touch and offline play in Chromium |
| `node tests/e2e/verify-targeting.mjs Hawkline-Portable.zip` | Exercise the targeting controls and guided combat directly from the ZIP with networking disabled |
| `npm run assets:airframes` | Export and validate Blender-compatible GLBs |
| `npm run package:portable` | Rebuild both editions and produce **Hawkline-Portable.zip** |

The F5 demo works immediately in the ZIP. In a source checkout, first run **npm ci** and **npm run build:offline**. See **docs/art-bible.md** for visual direction and release gates.
