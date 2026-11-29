# Hawkline sound production

The carrier sortie moves from sea wash and an idle turbine into a brighter compressor whine as launch power builds. The catapult release marks separation from the deck. In flight, airspeed drives the wind and compressor layers. Boost introduces a separate, broader exhaust roar. Selecting cockpit view attenuates wind while retaining the instruments and close threats.

## Asset ledger

All cues and note sequences below were authored in this repository for Hawkline. The sources contain the sound designs. There are no third-party samples or recordings to license. Each airframe has its own turbine tuning.

| Asset | Source | Format and playback |
| --- | --- | --- |
| Cannon | `src/audio/cueBank.ts` | 190 ms mono burst with a chamber transient and mechanical return |
| Missile launch and flight | `cueBank.ts`, `flightSoundscape.ts` | 560 ms mono launch and a continuous, distance-attenuated motor. Lateral position follows the camera and closing speed shifts pitch |
| Explosion and hull impact | `cueBank.ts` | 1.16 s low-end blast and 340 ms metallic panel strike |
| Target hit | `cueBank.ts` | 120 ms contact tick with a 70 ms retrigger floor |
| Catapult, snap roll and ejection | `cueBank.ts` | 480 ms rail release, 330 ms wind rush and 510 ms canopy release |
| Engine, compressor, wind, burner and surf | `src/audio/flightSoundscape.ts` | Two oscillators and three filtered noise layers. The nearby missile motor is the sixth continuous source |
| Acquisition, lock and danger | `src/audio/soundEngine.ts` | Acquisition pulses accelerate, full lock resolves to two notes, and an incoming missile takes priority over acquisition pulses |
| Deck music, combat score, results and UI | `soundEngine.ts` | Original gated bass and melodic patterns, result cadences and a short button detent |

The runtime builds each one-shot buffer on its first playback and reuses it. The complete bank uses about 346 KiB of mono float PCM at 24 kHz. The continuous layers share a 188 KiB noise loop. Only the synthesizer code ships in the web and offline builds. A 32-voice limit covers overlapping one-shots and music. Ended voices disconnect, and the audio context closes on disposal.

## Mix verification

Run `node tests/e2e/verify-audio.mjs` from the project directory. The test captures the real Web Audio master bus in Chromium, using Edge by default on Windows. It writes a stereo rehearsal recording and per-channel levels under `test-results/audio/`.

The gate measures hangar ambience, deck idle, spool-up, cruise, boost, both sides of a missile pass, representative combat cues, a stacked combat peak and mute. Spool-up and boost must each exceed their preceding steady-state RMS. The louder channel must swap during the flyby. Output must remain below 0.96 full scale, the muted master below 0.00005, and the graph must return to six continuous voices after the effects finish. These measurements cover browser synthesis and routing. Playback balance on phone speakers and headphones still requires a listening session on those devices.
