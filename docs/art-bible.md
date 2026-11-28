# Hawkline art bible

## Breakwater Run

The flight deck is the player's home. A navy-painted fighter launches into daylight, crosses a band of cyan reef water and meets the patrol at the channel. The split summit on the northern horizon, a small navigation beacon and the silhouettes of harbor cranes orient the player. Return to the deck at dusk for aircraft inspection. Let the briefing, the flight itself and the debrief use the same place names.

| Element | Production direction | Check in the game |
| --- | --- | --- |
| World palette | Resolve the world through the 128 swatches in `src/renderer/flightPalette.ts`. Use the deep-water ramp below the horizon, teal near sand, cool grey for cloud interiors and cream for sunlight. Orange identifies flight-deck equipment and painted trim. | A jet remains identifiable against sky, sea and forest. Reserve the brightest values for canopy glints, foam crests and engine cores. |
| Pixel grid | Draw world geometry into one shared low-resolution color/depth target. Low and High use landscape heights of 216 and 360 pixels. Auto adjusts its budget. Preserve enough horizontal samples in portrait to distinguish wing tips. | A change of density changes the target dimensions. The UI retains its own pixel grid. |
| Texture and light | Orient paint, cliff strata and foam in world or model space. Use faceted normals, separated top/side/underside values and a dark canopy gasket. Generate cloud relief once and sample it in sky direction. Use a 4×4 Bayer threshold at the world pixel scale between neighboring inks. | Orbit a parked jet and bank past the coast. Painted markings stay attached, the cloud outline holds together, and the sea horizon stays quiet. |
| Airframes | Falcon has cropped swept wings and twin fins. Viper has forward-swept wings, canards and one large engine. Bulwark has wide shoulders and widely spaced propulsion. Keep these differences in the distant meshes. | Recognize each jet from above and behind, before reading the hangar name. Inspect canopy, gear and the connection between exhaust and nozzle. |
| Framing | Keep the menu flyby in the open area beside or above the actions. Keep both wing tips, the gear and the contact shadow inside the hangar stage. The chase jet occupies the lower middle of the screen. | Inspect desktop and portrait at multiple orbit angles. Leave the channel ahead of the aircraft visible through takeoff and combat. |
| Interface | Dark navy panels, a hard single border, cream text, orange for the primary action, cyan for information, green for acquisition and red for danger. Use the local Flight Deck typeface for headings and instruments. Give body text a quieter monospaced face. | At 390 CSS pixels wide, controls have separate hit areas and the objective, health, distance and primary action can be read independently. |
| Spacing and motion | Use a 4 px spacing unit, 8–16 px panel insets and at least 44 px primary touch controls. Keep action feedback within a frame, panel entrances around 120–240 ms and an unhurried hangar orbit. Honor reduced motion for interface transitions. | A pause or camera tap takes effect immediately. A briefing folds away when launch begins. |
| Effects and sound | Pair a short hot center with a darker expanding smoke tail. Keep contrails attached to the wing tips. Localize nearby flight effects and duck the bed enough for weapons, hits and the launch cue to be heard. | A pilot can distinguish a cannon burst, missile departure, hit and aircraft loss with the HUD hidden. The target stays visible through the effect. |

## Release gates

| Milestone | Acceptance evidence |
| --- | --- |
| A · Direction | Baseline menu, hangar, deck and airborne frames at desktop and portrait sizes. Review the final frames beside those captures. |
| B · Aircraft | Inspect three silhouettes in the hangar, exercise paint selection, compare near and distant mesh cost and validate the interchange models. |
| C · Environment | Follow a leg from the deck to the northern channel. The coast, navigation light and summit each serve a distinct navigational purpose. |
| D · Flight | Launch, turn, acquire and engage with keyboard or touch. Demonstrate a finite mission with a reproducible success and failure path. |
| E · Interface | Navigate briefing, objective, debrief, replay and return. Check statistics against the actual mission and verify multitouch steering and fire. |
| F · Audio | Verify audible stage and combat cues, panning, bounded voice lifetime and the mute control. |
| G · Rendering | Compare all three densities, measure 30 and 60 FPS targets, test GPU context loss/restoration and inspect the telemetry overlay. Record the test hardware or emulation backend. |
| H · Distribution | Build the web, self-contained and portable editions. Launch the extracted archive, test two human room clients and record limitations alongside the measurements. |
