/**
 * Crisp inline SVG aerospace iconography for STARPETS: SPACE BASE.
 * Zero external assets / zero platform emoji drift.
 */

export const ICONS = {
  brand: `<svg viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <ellipse cx="18" cy="18" rx="15" ry="6.2" transform="rotate(-26 18 18)" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.72"/>
    <path d="M18 4.5L20.9 13.1L29.5 16L20.9 18.9L18 27.5L15.1 18.9L6.5 16L15.1 13.1L18 4.5Z" fill="url(#spStarGrad)"/>
    <circle cx="28.2" cy="10.2" r="2.2" fill="#38f4ff"/>
    <defs>
      <linearGradient id="spStarGrad" x1="10" y1="6" x2="26" y2="26" gradientUnits="userSpaceOnUse">
        <stop stop-color="#ffe28a"/>
        <stop offset="1" stop-color="#ff9924"/>
      </linearGradient>
    </defs>
  </svg>`,

  radar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4.5 19.5h15"/>
    <path d="M9.5 19.5L12 13l2.5 6.5"/>
    <path d="M5.5 7.5a9.2 9.2 0 0 0 13 0"/>
    <path d="M8.5 10.5a5 5 0 0 0 7 0"/>
    <circle cx="12" cy="7.5" r="1.4" fill="currentColor" stroke="none"/>
    <path d="M12 7.5V3.5"/>
  </svg>`,

  catapult: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M13 2L4.5 13h6.5L9.5 22 19.5 10.5H13L13 2z"/>
  </svg>`,

  rocket: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 2.5c3.2 2.4 5 6.1 5 10.5l-2.5 2.5h-5L7 13c0-4.4 1.8-8.1 5-10.5z"/>
    <path d="M7 13l-2.8 3.2L7 17.5"/>
    <path d="M17 13l2.8 3.2-2.8 1.3"/>
    <circle cx="12" cy="9.5" r="1.6"/>
    <path d="M10 18.5L12 22l2-3.5"/>
  </svg>`,

  rack: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4 9.5L12 5l8 4.5-8 4.5-8-4.5z"/>
    <path d="M4 14.5L12 19l8-4.5"/>
    <path d="M12 5v9"/>
  </svg>`,

  gyro: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5"/>
    <ellipse cx="12" cy="12" rx="8.5" ry="3.4" transform="rotate(-25 12 12)"/>
    <circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none"/>
  </svg>`,

  ram: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3 12h9"/>
    <path d="M10.5 6.5L16.5 12l-6 5.5"/>
    <path d="M15.5 6.5L21.5 12l-6 5.5"/>
  </svg>`,

  soundOn: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M11 5.5L6.5 9H3.5v6h3l4.5 3.5V5.5z"/>
    <path d="M15.5 8.8a4.5 4.5 0 0 1 0 6.4"/>
    <path d="M18.6 6a8.2 8.2 0 0 1 0 12"/>
  </svg>`,

  soundOff: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M11 5.5L6.5 9H3.5v6h3l4.5 3.5V5.5z"/>
    <path d="M16 9.5l5 5"/>
    <path d="M21 9.5l-5 5"/>
  </svg>`,

  crystal: `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <polygon points="10,1.5 16.5,7.2 13.8,18.2 6.2,18.2 3.5,7.2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5"/>
    <path d="M10 1.5L7.8 9.2L10 18.2L12.2 9.2L10 1.5Z" fill="currentColor" fill-opacity="0.45"/>
  </svg>`,

  plasma: `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <polygon points="10,1.5 17.5,10 10,18.5 2.5,10" fill="currentColor" fill-opacity="0.2" stroke="currentColor" stroke-width="1.5"/>
    <circle cx="10" cy="10" r="3" fill="currentColor"/>
  </svg>`,

  ballast: `<svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
    <polygon points="10,2 17,6 17,14 10,18 3,14 3,6" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.5"/>
    <polygon points="10,6.2 13.5,8.2 13.5,11.8 10,13.8 6.5,11.8 6.5,8.2" fill="currentColor" fill-opacity="0.65"/>
  </svg>`,
} as const;

export type IconName = keyof typeof ICONS;

export function getUpgradeIconSvg(id: string): string {
  switch (id) {
    case 'base_radar':
      return ICONS.radar;
    case 'base_catapult':
      return ICONS.catapult;
    case 'base_reactor':
      return ICONS.rocket;
    case 'rover_rack':
      return ICONS.rack;
    case 'rover_gyro':
      return ICONS.gyro;
    case 'rover_ram':
      return ICONS.ram;
    default:
      return ICONS.rocket;
  }
}
