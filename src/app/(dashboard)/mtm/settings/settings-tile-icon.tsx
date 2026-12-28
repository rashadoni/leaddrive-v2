/**
 * The pictures of the settings wall's tiles: drawn in the palette of the
 * module wall's icons (public/icons/modules), one per setting, so a tile is
 * recognised before its words are read (owner, 2026-12-20: «интерактивнее с
 * понятными иконками и сеткой, как когда нажимаешь все модули»).
 */
const N = "#12355B", G = "#12A594", R = "#E5484D", O = "#F76B15", Y = "#FFC53D", B = "#3E63DD", P = "#8E4EC6", LT = "#E6EDF5"

const ICONS = {
  orderRules: (
    <>
      <path d="M10 5h24v36l-4-3-4 3-4-3-4 3-4-3-4 3z" fill={LT} /><path d="M10 5h24v4H10z" fill={N} />
      <rect x="15" y="15" width="14" height="3.2" rx="1.6" fill={N} /><rect x="15" y="22" width="10" height="3.2" rx="1.6" fill={N} />
      <path d="M38 22a7 7 0 0 1 7 7c0 5.5-7 12-7 12s-7-6.5-7-12a7 7 0 0 1 7-7z" fill={O} /><circle cx="38" cy="29" r="2.6" fill="#fff" />
    </>
  ),
  visitSteps: (
    <>
      <rect x="9" y="6" width="30" height="37" rx="5" fill={LT} /><rect x="17" y="3" width="14" height="7" rx="3" fill={N} />
      <path d="M15 20l3 3 6-6M15 31l3 3 6-6" stroke={G} strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="27" y="19" width="8" height="3.4" rx="1.7" fill={N} /><rect x="27" y="30" width="8" height="3.4" rx="1.7" fill={N} />
    </>
  ),
  evaluation: (
    <>
      <rect x="6" y="8" width="36" height="32" rx="6" fill={LT} />
      <path d="M14 18l1.8 3.6 4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4-2.9-2.8 4-.6z" fill={Y} />
      <path d="M25 19h11M25 27h8" stroke={N} strokeWidth="3" strokeLinecap="round" /><circle cx="36" cy="36" r="7" fill={G} />
      <path d="M33 36l2 2 4-4" stroke="#fff" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  radius: (
    <>
      <circle cx="24" cy="26" r="18" fill={G} opacity=".18" /><circle cx="24" cy="26" r="11" fill={G} opacity=".3" />
      <path d="M24 6a9 9 0 0 1 9 9c0 7-9 15-9 15s-9-8-9-15a9 9 0 0 1 9-9z" fill={R} /><circle cx="24" cy="15" r="3.4" fill="#fff" />
    </>
  ),
  farPin: (
    <>
      <circle cx="18" cy="28" r="14" fill="none" stroke={G} strokeWidth="3" strokeDasharray="4 4" />
      <path d="M34 8a8 8 0 0 1 8 8c0 6-8 13-8 13s-8-7-8-13a8 8 0 0 1 8-8z" fill={O} /><circle cx="34" cy="16" r="3" fill="#fff" /><circle cx="18" cy="28" r="4" fill={N} />
    </>
  ),
  camera: (
    <>
      <rect x="5" y="13" width="38" height="27" rx="7" fill={N} /><rect x="16" y="8" width="16" height="8" rx="3" fill={N} />
      <circle cx="24" cy="27" r="9" fill="#fff" /><circle cx="24" cy="27" r="5.5" fill={B} /><circle cx="36" cy="19" r="2.2" fill={Y} />
    </>
  ),
  photoText: (
    <>
      <rect x="5" y="8" width="38" height="32" rx="6" fill={LT} /><path d="M8 34l10-11 8 8 5-5 9 8" fill={G} />
      <circle cx="33" cy="17" r="4" fill={Y} /><rect x="9" y="11" width="18" height="5" rx="2.5" fill={N} />
    </>
  ),
  timer: (
    <>
      <circle cx="24" cy="27" r="16" fill={LT} stroke={N} strokeWidth="3.4" /><rect x="20" y="4" width="8" height="5" rx="2" fill={N} />
      <path d="M24 27V17" stroke={O} strokeWidth="3.4" strokeLinecap="round" /><path d="M24 27l7 4" stroke={N} strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  wrongPlace: (
    <>
      <path d="M20 5a11 11 0 0 1 11 11c0 8-11 18-11 18S9 24 9 16A11 11 0 0 1 20 5z" fill={N} /><circle cx="20" cy="16" r="4" fill="#fff" />
      <circle cx="34" cy="33" r="10" fill={R} /><rect x="32.3" y="26.5" width="3.4" height="8" rx="1.7" fill="#fff" /><circle cx="34" cy="38" r="1.9" fill="#fff" />
    </>
  ),
  bell: (
    <>
      <path d="M24 6c-7 0-11 5-11 12v8l-4 6h30l-4-6v-8c0-7-4-12-11-12z" fill={Y} /><circle cx="24" cy="37" r="4" fill={N} /><circle cx="37" cy="11" r="6" fill={R} />
    </>
  ),
  late: (
    <>
      <circle cx="22" cy="24" r="16" fill={LT} stroke={N} strokeWidth="3.4" /><path d="M22 24V14M22 24h8" stroke={N} strokeWidth="3.4" strokeLinecap="round" />
      <circle cx="36" cy="36" r="8" fill={O} /><path d="M36 32v5" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </>
  ),
  offline: (
    <>
      <rect x="14" y="4" width="20" height="38" rx="5" fill={N} /><rect x="17" y="9" width="14" height="25" rx="2" fill={LT} />
      <path d="M19 17a7 7 0 0 1 10 0M21.5 20.5a3.5 3.5 0 0 1 5 0" stroke={B} strokeWidth="2.4" fill="none" strokeLinecap="round" />
      <circle cx="35" cy="34" r="9" fill={R} /><path d="M31.5 30.5l7 7M38.5 30.5l-7 7" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </>
  ),
  link: (
    <>
      <rect x="4" y="16" width="22" height="14" rx="7" fill="none" stroke={N} strokeWidth="4" /><rect x="22" y="18" width="22" height="14" rx="7" fill="none" stroke={G} strokeWidth="4" />
      <path d="M33 4a6 6 0 0 1 6 6c0 4-6 9-6 9s-6-5-6-9a6 6 0 0 1 6-6z" fill={R} />
    </>
  ),
  car: (
    <>
      <path d="M8 26l4-10c1-2 3-3 5-3h14c2 0 4 1 5 3l4 10v10H8z" fill={O} /><rect x="14" y="16" width="20" height="8" rx="2" fill="#fff" opacity=".8" />
      <circle cx="15" cy="36" r="5" fill={N} /><circle cx="33" cy="36" r="5" fill={N} /><circle cx="15" cy="36" r="2" fill="#fff" /><circle cx="33" cy="36" r="2" fill="#fff" />
    </>
  ),
  buttons: (
    <>
      <rect x="4" y="8" width="18" height="12" rx="6" fill={O} /><rect x="26" y="8" width="18" height="12" rx="6" fill={LT} stroke={N} strokeWidth="2" />
      <rect x="4" y="26" width="18" height="12" rx="6" fill={LT} stroke={N} strokeWidth="2" /><rect x="26" y="26" width="18" height="12" rx="6" fill={LT} stroke={N} strokeWidth="2" />
    </>
  ),
  team: (
    <>
      <circle cx="17" cy="15" r="7" fill={N} /><path d="M4 40c0-8 6-13 13-13s13 5 13 13z" fill={N} />
      <circle cx="33" cy="17" r="6" fill={G} /><path d="M24 40c0-7 4-11 9-11s11 4 11 11z" fill={G} />
    </>
  ),
  road: (
    <>
      <path d="M18 44L22 4h4l4 40z" fill={N} /><path d="M24 8v6M24 20v6M24 32v6" stroke={Y} strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="38" cy="12" r="7" fill={LT} stroke={G} strokeWidth="2.6" /><path d="M38 9v3.5l2.5 1.5" stroke={G} strokeWidth="2.2" strokeLinecap="round" />
    </>
  ),
  navigation: (
    <>
      <rect x="4" y="6" width="40" height="36" rx="8" fill="#DFF3EA" /><path d="M4 30l14-10 10 8 16-12" stroke="#fff" strokeWidth="5" fill="none" />
      <path d="M33 9l8 20-8-4-8 4z" fill={B} />
    </>
  ),
  calendarOff: (
    <>
      <rect x="5" y="9" width="38" height="33" rx="6" fill={LT} /><rect x="5" y="9" width="38" height="10" rx="5" fill={R} />
      <rect x="13" y="4" width="4" height="9" rx="2" fill={N} /><rect x="31" y="4" width="4" height="9" rx="2" fill={N} />
      <path d="M18 25l12 12M30 25L18 37" stroke={R} strokeWidth="3.4" strokeLinecap="round" />
    </>
  ),
  globe: (
    <>
      <circle cx="22" cy="24" r="17" fill={B} />
      <path d="M5 24h34M22 7c-6 6-6 28 0 34M22 7c6 6 6 28 0 34" stroke="#fff" strokeWidth="2.4" fill="none" opacity=".8" />
      <circle cx="36" cy="36" r="9" fill="#fff" stroke={N} strokeWidth="2.6" /><path d="M36 31v5l3 2" stroke={N} strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  moon: (
    <>
      <path d="M30 6a17 17 0 1 0 12 26A14 14 0 0 1 30 6z" fill={P} /><circle cx="34" cy="13" r="2" fill={Y} /><circle cx="40" cy="21" r="1.4" fill={Y} />
      <rect x="8" y="30" width="16" height="10" rx="3" fill={Y} /><path d="M12 30v-3a4 4 0 0 1 8 0v3" stroke={N} strokeWidth="2.4" fill="none" />
    </>
  ),
  headset: (
    <>
      <path d="M8 28v-6a16 16 0 0 1 32 0v6" stroke={N} strokeWidth="4" fill="none" />
      <rect x="5" y="26" width="9" height="14" rx="4" fill={G} /><rect x="34" y="26" width="9" height="14" rx="4" fill={G} />
      <path d="M38 40c0 3-4 5-10 5" stroke={N} strokeWidth="3" fill="none" />
    </>
  ),
  taskPlus: (
    <>
      <rect x="6" y="6" width="30" height="36" rx="5" fill={LT} /><path d="M12 17h18M12 25h14M12 33h10" stroke={N} strokeWidth="3" strokeLinecap="round" />
      <circle cx="36" cy="34" r="9" fill={G} /><path d="M36 29.5v9M31.5 34h9" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  repeat: (
    <>
      <path d="M10 22a14 14 0 0 1 24-9" stroke={B} strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M36 6v9h-9" fill="none" stroke={B} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M38 26a14 14 0 0 1-24 9" stroke={O} strokeWidth="4" fill="none" strokeLinecap="round" />
      <path d="M12 42v-9h9" fill="none" stroke={O} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  teamCalendar: (
    <>
      <rect x="4" y="8" width="30" height="30" rx="6" fill={LT} /><rect x="4" y="8" width="30" height="9" rx="5" fill={B} />
      <circle cx="34" cy="30" r="6" fill={G} /><path d="M24 46c0-6 4-9 10-9s10 3 10 9z" fill={G} />
      <rect x="10" y="22" width="6" height="5" rx="1.5" fill={N} /><rect x="19" y="22" width="6" height="5" rx="1.5" fill={N} />
    </>
  ),
  clientCard: (
    <>
      <rect x="4" y="9" width="40" height="30" rx="6" fill={LT} /><circle cx="16" cy="21" r="5" fill={N} /><path d="M8 33c0-5 3.5-7 8-7s8 2 8 7z" fill={N} />
      <path d="M28 18h11M28 25h11M28 32h7" stroke={G} strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  clients: (
    <>
      <circle cx="24" cy="14" r="8" fill={N} /><path d="M8 42c0-9 7-15 16-15s16 6 16 15z" fill={N} />
      <rect x="29" y="27" width="15" height="15" rx="4" fill={G} /><path d="M36.5 30.5v8M32.5 34.5h8" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </>
  ),
  promo: (
    <>
      <path d="M6 20l18-14h18v18L24 42z" fill={O} /><circle cx="34" cy="14" r="3.6" fill="#fff" />
      <path d="M16 26l8 8M20 22l8 8" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" opacity=".7" />
    </>
  ),
  stand: (
    <>
      <path d="M9 4h30v11H9z" fill={O} /><path d="M14 8h20M14 11.500h12" stroke="#fff" strokeWidth="2" />
      <path d="M11 15h26v29H11z" fill={LT} /><path d="M11 25h26M11 35h26" stroke={N} strokeWidth="3" />
      <rect x="14" y="17" width="5" height="7" rx="1" fill={Y} /><rect x="22" y="17" width="5" height="7" rx="1" fill={R} /><rect x="29" y="27" width="5" height="7" rx="1" fill={G} /><rect x="15" y="27" width="5" height="7" rx="1" fill={B} />
    </>
  ),
  shelf: (
    <>
      <rect x="5" y="6" width="38" height="36" rx="4" fill={LT} /><path d="M5 18h38M5 30h38" stroke={N} strokeWidth="3" />
      <rect x="9" y="9" width="6" height="9" rx="1.5" fill={R} /><rect x="17" y="11" width="6" height="7" rx="1.5" fill={B} />
      <rect x="9" y="21" width="9" height="9" rx="1.5" fill={G} /><rect x="21" y="22" width="6" height="8" rx="1.5" fill={Y} /><rect x="31" y="33" width="8" height="9" rx="1.5" fill={O} />
    </>
  ),
  rules: (
    <>
      <path d="M24 4l16 6v12c0 10-7 17-16 22C15 39 8 32 8 22V10z" fill={N} />
      <path d="M16 24l6 6 10-11" stroke={Y} strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  brand: (
    <>
      <rect x="6" y="26" width="8" height="16" rx="2" fill={G} /><rect x="20" y="16" width="8" height="26" rx="2" fill={B} /><rect x="34" y="8" width="8" height="34" rx="2" fill={O} />
      <path d="M6 20l12-9 10 6 14-12" stroke={N} strokeWidth="2.6" fill="none" strokeLinecap="round" />
    </>
  ),
  excel: (
    <>
      <rect x="10" y="4" width="30" height="40" rx="5" fill="#DFF3EA" /><rect x="4" y="14" width="22" height="20" rx="4" fill="#1D7A45" />
      <path d="M10 19l10 10M20 19L10 29" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      <path d="M30 14h6M30 22h6M30 30h6" stroke="#1D7A45" strokeWidth="2.6" strokeLinecap="round" />
    </>
  ),
  gps: (
    <>
      <circle cx="24" cy="24" r="6" fill={B} /><circle cx="24" cy="24" r="14" fill="none" stroke={B} strokeWidth="3" />
      <path d="M24 4v8M24 36v8M4 24h8M36 24h8" stroke={N} strokeWidth="3.4" strokeLinecap="round" />
    </>
  ),
  tools: (
    <>
      <path d="M30 6a10 10 0 0 0-9 14L7 34a4 4 0 0 0 6 6l14-14a10 10 0 0 0 14-9l-6 6-6-2-2-6z" fill={N} />
      <circle cx="10" cy="37" r="1.8" fill="#fff" /><rect x="28" y="30" width="14" height="12" rx="3" fill={Y} />
    </>
  ),
  settings: (
    <>
      <circle cx="24" cy="24" r="16" fill={N} /><circle cx="24" cy="24" r="7" fill="#fff" />
      <path d="M24 3v8M24 37v8M3 24h8M37 24h8M9 9l6 6M33 33l6 6M39 9l-6 6M15 33l-6 6" stroke={N} strokeWidth="5" strokeLinecap="round" />
    </>
  ),
} as const

export type SettingsTileIconName = keyof typeof ICONS

export function SettingsTileIcon({ name, size = 36 }: { name: SettingsTileIconName; size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  )
}
