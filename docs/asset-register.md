# Hawkline asset register

## Sources and use

The following assets ship with the game, either compiled into the client or generated from its source at startup. The listed source files are the editable masters. The project records no separate redistribution license for its original artwork.

| Asset | Editable master | Use in the game |
| --- | --- | --- |
| Falcon, Viper and Bulwark | `src/assets/airframe.ts`, `src/aircraft/aircraftConfig.ts`, `src/aircraft/airframeMounts.ts` | Original faceted hulls with painted vertex colors, canopy glazing, intakes, stabilizers, position lamps and underwing rails. The same aircraft appear in the hangar, flight and distant encounters. Shared mounting coordinates anchor effects. |
| Flight deck, harbor and navigation markers | `src/environment/worldStructures.ts`, `src/assets/voxelMesh.ts` | Original geometric structures. Inspection bay 07 has a painted parking ring, flush lamps and damp deck reflections. Lantern Cay has a striped navigation light and a keeper's house. |
| Breakwater terrain and vegetation | `src/terrain/worldTerrain.ts`, `src/environment/worldStructures.ts` | Project-authored landforms with seeded variation. The northern twin summits, western cay, reef shelf and approach channel share a heightfield with collision and the 256 × 256 coastal water map. |
| Sky, ocean and display palette | `src/environment/cloudPanorama.ts`, `src/renderer/flightPalette.ts`, `src/shaders/` | A generated 1024 × 256 cloud relief map supplies changing light and shade. Ocean ripples, foam and the sky gradient are generated in shaders. The final color pass selects from 128 swatches with a 32³ lookup table. |
| Flight effects and props | `src/assets/aircraftModels.ts`, `src/assets/airframe.ts`, `src/renderer/particleRenderer.ts` | Project-built pilot, parachute, missiles and support craft. Billboard particles provide exhaust and atmospheric effects. |
| Interface, chart and icons | `src/ui/pixelIcons.ts`, `src/ui/sortieChart.ts`, `public/icons/` | Original pixel glyphs, briefing chart and installed-app icons. |
| Display typeface | `src/styles/flight-deck.woff` | Local **Hawkline Deck Bold**, version 1.0 as recorded in the font's name table. The file identifies its family and version. It contains no separate license or upstream attribution record. |
| Sound | `src/audio/soundEngine.ts`, `src/audio/flightSoundscape.ts`, `src/audio/cueBank.ts` | Web Audio synthesis for flight, weapons, UI and music. The source defines the synthesis parameters and arrangement. |

Three.js supplies the renderer and the offline glTF exporter and loader under its MIT license. The server uses the MIT-licensed `ws` library. The respective notices are included in `node_modules/three/LICENSE` and `node_modules/ws/LICENSE` after dependency installation. The supplied Storm captures informed visual direction. The production client builds its own meshes, textures and sound.

## Airframe interchange for Blender

From the project root with development dependencies installed, run:

```powershell
node scripts/export-airframes.mjs
```

The command writes `falcon.glb`, `viper.glb` and `bulwark.glb` to `test-results/airframes/`. Pass a destination as the first argument to create an artist handoff elsewhere. Each glTF 2.0 binary contains an indexed mesh with flat normals and linear vertex colors, its materials and mounting transforms. Each unit is one metre. In glTF coordinates the aircraft faces −Z and +Y points up.

1. In Blender, choose **File → Import → glTF 2.0** and select a GLB.
2. Inspect **Airframe** and **Undercarriage** independently in the Outliner. Switch to Material Preview for paint and lights. The imported mesh color attribute corresponds to glTF `COLOR_0`. Named **Exhaust** and **Wingtip** empties identify effect attachment points.
3. Use orthographic top, rear and side views to check silhouettes and undercarriage. The browser's pixel palette, moving sky, exhaust particles and deck light are applied by the game renderer.
4. To ship a change through the current game pipeline, update the relevant TypeScript master, regenerate the GLBs and verify the build in the hangar. Blender edits can be saved as a separate artist study. The client creates its geometry directly at startup.

The exporter validates positions, normals and indices, checks that the distant mesh stays below half the near triangle count, and reimports each GLB with the Three.js loader to verify mesh index totals and named attachment points. A Blender UI import has not been verified on this machine.

| Hull | Near triangles | Distant triangles | Distant mesh begins |
| --- | ---: | ---: | ---: |
| Falcon | 1,228 | 276 | Beyond 550 m |
| Viper | 1,006 | 200 | Beyond 550 m |
| Bulwark | 1,288 | 276 | Beyond 550 m |

These counts cover the hull, including its painted lights, wings and rails. Landing gear and animated particles are separate.
