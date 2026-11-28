/**
 * Crisp pixel-art SVG icon library for HAWKLINE (shape-rendering="crispEdges").
 * Zero emojis — every HUD, button, and crest asset is original procedural pixel art.
 */

export function pixelLogoSvg(): string {
  // Each letter is cut from the same 12-unit-high stencil. Stepped corners
  // keep the wordmark legible at both thumbnail and title-screen scales.
  const glyphs = [
    'M0 0h4v4h5V0h4v12H9V8H4v4H0z',
    'M0 12V3h1V2h1V1h1V0h8v1h1v1h1v10H9V8H4v4z M4 3v2h5V3z',
    'M0 0h4v8h2V3h4v5h2V0h4v10h-1v2h-5v-1H9V9H7v2H6v1H1v-2H0z',
    'M0 0h4v5h2V4h1V3h1V2h1V1h1V0h5v1h-1v1h-1v1h-1v1h-1v1h-1v2h1v1h1v1h1v1h1v2H9v-1H8v-1H7V9H6V8H4v4H0z',
    'M0 0h4v9h8v3H0z', 'M0 0h5v12H0z',
    'M0 0h4v1h1v1h1v1h1v1h1v1h1V0h4v12H9v-1H8v-1H7V9H6V8H5V7H4v5H0z',
    'M0 0h13v3H4v1h7v3H4v2h9v3H0z'
  ];
  const offsets = [0, 15, 30, 48, 65, 79, 86, 101];
  const letters = glyphs.map((path, i) => `<path transform="translate(${offsets[i]} 0)" d="${path}" fill-rule="evenodd"/>`).join('');
  return `<svg viewBox="0 0 121 15" class="hl-logo-svg" role="img" aria-label="Hawkline" shape-rendering="crispEdges">
    <g transform="translate(4 2) skewX(-14)" fill="#0e1831">${letters}</g>
    <g transform="translate(4 0) skewX(-14)" fill="#fff1d1">${letters}</g>
  </svg>`;
}

export const squadronMark = `<svg aria-hidden="true" viewBox="0 0 34 22" shape-rendering="crispEdges"><path fill="#ff8c40" d="M0 3h11l7 5V6h5V4h6V2h5l-6 8h-7l-8 10h-4l4-9H9z"/><path fill="#ffbf66" d="M0 0h12l7 5h-5z"/><path fill="#f9efd2" d="M4 11h5l2 2H6z"/></svg>`;
export const menuGlyph = (path: string) => `<svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" shape-rendering="crispEdges"><path d="${path}" fill-rule="evenodd"/></svg>`;
export const MENU_ICONS = {
  sortie: menuGlyph('M2 9h5V6h2V2h2v4h2v3h5v3h-6v3h2v2H6v-2h2v-3H2z'),
  practice: menuGlyph('M8 1h4v2h4v2h2v4h2v2h-2v4h-2v2h-4v2H8v-2H4v-2H2v-4H0V9h2V5h2V3h4z M6 5v2H4v6h2v2h8v-2h2V7h-2V5z M8 8h4v4H8z'),
  settings: menuGlyph('M8 1h4v3h2V3h3v3h-1v2h3v4h-3v2h1v3h-3v-1h-2v3H8v-3H6v1H3v-3h1v-2H1V8h3V6H3V3h3v1h2z M7 7v6h6V7z'),
  hangar: menuGlyph('M1 7h3V5h3V3h6v2h3v2h3v11H1z M4 10v5h12v-5z'),
  rank: menuGlyph('M2 10h2V8h2V6h2V4h4v2h2v2h2v2h2v4h-3v-2h-3v-2H8v2H5v2H2z M7 15h2v-2h2v2h2v3H7z'),
  manual: menuGlyph('M1 4h7v1h4V4h7v12h-7v1H8v-1H1z M3 6v8h5V7H7V6z M12 7v7h5V6h-4v1z'),
  arrow: menuGlyph('M6 2h3v2h2v2h2v2h2v4h-2v2h-2v2H9v2H6v-4h2v-2h2V8H8V6H6z')
};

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
