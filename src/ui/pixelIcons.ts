/**
 * Crisp pixel-art SVG icon library for HAWKLINE (shape-rendering="crispEdges").
 * Zero emojis — every HUD, button, and crest asset is original procedural pixel art.
 */

export function pixelLogoSvg(): string {
  return `<svg viewBox="0 0 220 44" class="hl-logo-svg" shape-rendering="crispEdges" aria-label="HAWKLINE">
    <polygon points="10,12 42,6 30,14 48,14 28,20 40,22 14,24" fill="#ff7a1f"/>
    <polygon points="14,14 34,10 26,16 14,20" fill="#ffd23f"/>
    <text x="54" y="29" fill="#f3f6f8" font-family="'Courier New',monospace" font-weight="900" font-style="italic" font-size="28" letter-spacing="3">HAWKLINE</text>
    <rect x="54" y="34" width="156" height="3" fill="#ff7a1f"/>
    <rect x="54" y="34" width="46" height="3" fill="#35d2ff"/>
  </svg>`;
}

export const PIXEL_ICONS = {
  cannon: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="2" y="7" width="8" height="4" fill="#d8e2ec"/>
    <rect x="10" y="6" width="4" height="2" fill="#ffd23f"/>
    <rect x="10" y="9" width="4" height="2" fill="#ff7a1f"/>
    <rect x="4" y="11" width="3" height="3" fill="#6b7a8c"/>
  </svg>`,
  missile: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="7" y="2" width="2" height="2" fill="#ff493b"/>
    <rect x="6" y="4" width="4" height="8" fill="#eef4f8"/>
    <rect x="4" y="9" width="2" height="3" fill="#6b7a8c"/>
    <rect x="10" y="9" width="2" height="3" fill="#6b7a8c"/>
    <rect x="7" y="12" width="2" height="3" fill="#ff9a1f"/>
  </svg>`,
  boost: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <polygon points="8,1 12,7 10,7 12,13 8,15 4,13 6,7 4,7" fill="#ff7a1f"/>
    <polygon points="8,4 10,9 8,13 6,9" fill="#ffd23f"/>
  </svg>`,
  roll: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="3" y="4" width="8" height="2" fill="#eef4f8"/>
    <rect x="9" y="2" width="2" height="2" fill="#35d2ff"/>
    <rect x="11" y="4" width="2" height="4" fill="#35d2ff"/>
    <rect x="5" y="10" width="8" height="2" fill="#eef4f8"/>
    <rect x="3" y="8" width="2" height="4" fill="#ff7a1f"/>
    <rect x="5" y="12" width="2" height="2" fill="#ff7a1f"/>
  </svg>`,
  eye: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="2" y="6" width="12" height="4" fill="#eef4f8"/>
    <rect x="4" y="5" width="8" height="6" fill="#eef4f8"/>
    <rect x="6" y="6" width="4" height="4" fill="#2f89ff"/>
    <rect x="7" y="7" width="2" height="2" fill="#091826"/>
  </svg>`,
  shield: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <polygon points="8,2 13,4 13,9 8,14 3,9 3,4" fill="#2f89ff"/>
    <polygon points="8,4 11,5 11,8 8,12 5,8 5,5" fill="#7ce8ff"/>
  </svg>`,
  drone: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="3" y="7" width="10" height="3" fill="#8b9ab0"/>
    <rect x="6" y="4" width="4" height="3" fill="#eef4f8"/>
    <rect x="7" y="5" width="2" height="1" fill="#35d2ff"/>
    <rect x="2" y="10" width="3" height="2" fill="#ff7a1f"/>
    <rect x="11" y="10" width="3" height="2" fill="#ff7a1f"/>
  </svg>`,
  repair: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="6" y="2" width="4" height="12" fill="#3ddc84"/>
    <rect x="2" y="6" width="12" height="4" fill="#3ddc84"/>
    <rect x="7" y="4" width="2" height="8" fill="#b7ffd8"/>
  </svg>`,
  jammer: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="7" y="6" width="2" height="8" fill="#ffd23f"/>
    <rect x="4" y="4" width="2" height="5" fill="#ff7a1f"/>
    <rect x="10" y="4" width="2" height="5" fill="#ff7a1f"/>
    <rect x="2" y="2" width="2" height="7" fill="#35d2ff"/>
    <rect x="12" y="2" width="2" height="7" fill="#35d2ff"/>
  </svg>`,
  speed: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="2" y="6" width="12" height="6" fill="#2c3e50"/>
    <rect x="3" y="4" width="10" height="2" fill="#6b7a8c"/>
    <rect x="7" y="7" width="4" height="2" fill="#ff493b"/>
    <rect x="6" y="9" width="2" height="2" fill="#eef4f8"/>
  </svg>`,
  altitude: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <polygon points="2,13 7,4 11,9 12,7 14,13" fill="#8fa3b8"/>
    <polygon points="5,8 7,4 9,8" fill="#eef4f8"/>
  </svg>`,
  health: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <rect x="6" y="3" width="4" height="10" fill="#3ddc84"/>
    <rect x="3" y="6" width="10" height="4" fill="#3ddc84"/>
  </svg>`,
  eject: `<svg viewBox="0 0 16 16" shape-rendering="crispEdges">
    <polygon points="3,7 8,2 13,7" fill="#ff7a1f"/>
    <rect x="5" y="7" width="6" height="2" fill="#eef4f8"/>
    <rect x="7" y="9" width="2" height="5" fill="#ffd23f"/>
  </svg>`,
  dogfight: `<svg viewBox="0 0 24 24" shape-rendering="crispEdges">
    <polygon points="4,12 10,9 8,14" fill="#47b5ff"/>
    <polygon points="20,10 14,13 16,8" fill="#ff493b"/>
    <rect x="11" y="10" width="2" height="2" fill="#ffd23f"/>
  </svg>`,
  raid: `<svg viewBox="0 0 24 24" shape-rendering="crispEdges">
    <rect x="3" y="13" width="18" height="5" fill="#4f5d70"/>
    <rect x="6" y="9" width="12" height="4" fill="#6d7f96"/>
    <rect x="9" y="6" width="6" height="3" fill="#c92a2a"/>
    <rect x="11" y="7" width="2" height="2" fill="#38d9ff"/>
  </svg>`
};
