/**
 * The pictures of the VoIP settings wall's tiles, drawn in the palette of the module wall's icons and of the
 * «Marşrut & Sahə» settings wall (owner, 2026-12-21: «этот раздел сделай максимально дружелюбным также как и
 * параметры которые делал для route and field»): one per setting, so a tile is recognised before it is read.
 */
const N = "#12355B", G = "#12A594", R = "#E5484D", O = "#F76B15", Y = "#FFC53D", B = "#3E63DD", P = "#8E4EC6", LT = "#E6EDF5"

const handset = (fill: string) => (
  <path
    d="M14 6c2 0 3 1 4 3l2 5c.6 1.6 0 3-1.2 4l-2.4 2c1.8 4 5 7.2 9 9l2-2.4c1-1.2 2.4-1.8 4-1.2l5 2c2 .8 3 2 3 4v4c0 2.4-2 4-4.4 3.8C18.6 38.2 9.8 29.4 8.2 16.4 8 14 9.6 12 12 12z"
    fill={fill}
  />
)

const ICONS = {
  provider: (
    <>
      <rect x="6" y="6" width="36" height="12" rx="4" fill={N} /><rect x="6" y="21" width="36" height="12" rx="4" fill={N} />
      <circle cx="13" cy="12" r="2.4" fill={G} /><circle cx="13" cy="27" r="2.4" fill={Y} />
      <path d="M20 12h16M20 27h16" stroke={LT} strokeWidth="2.6" strokeLinecap="round" />
      <path d="M24 33v6M16 42h16" stroke={B} strokeWidth="3.4" strokeLinecap="round" />
    </>
  ),
  connection: (
    <>
      <circle cx="17" cy="20" r="11" fill={Y} /><circle cx="17" cy="20" r="4" fill="#fff" />
      <path d="M25 26l15 15M33 34l4-4M37 38l4-4" stroke={N} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  numbers: (
    <>
      <rect x="10" y="4" width="28" height="40" rx="6" fill={N} /><rect x="14" y="9" width="20" height="26" rx="3" fill={LT} />
      <path d="M18 16h12M18 22h12M18 28h8" stroke={B} strokeWidth="2.6" strokeLinecap="round" /><circle cx="24" cy="39.5" r="2.2" fill="#fff" />
    </>
  ),
  hours: (
    <>
      <circle cx="24" cy="25" r="18" fill={LT} /><circle cx="24" cy="25" r="18" fill="none" stroke={N} strokeWidth="3.4" />
      <path d="M24 14v11l8 5" stroke={O} strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="18" y="2" width="12" height="5" rx="2.5" fill={N} />
    </>
  ),
  active: (
    <>
      <circle cx="24" cy="25" r="17" fill={G} opacity=".18" />
      <path d="M15 15a13 13 0 1 0 18 0" stroke={G} strokeWidth="4.4" fill="none" strokeLinecap="round" />
      <path d="M24 7v16" stroke={N} strokeWidth="4.4" strokeLinecap="round" />
    </>
  ),
  whatsapp: (
    <>
      <path d="M24 5a19 19 0 0 0-16.4 28.6L5 43l9.6-2.5A19 19 0 1 0 24 5z" fill="#25D366" />
      <g transform="translate(11 11) scale(.55)">{handset("#fff")}</g>
    </>
  ),
  aiOperator: (
    <>
      <rect x="10" y="12" width="28" height="24" rx="8" fill={P} /><circle cx="19" cy="24" r="3.2" fill="#fff" /><circle cx="29" cy="24" r="3.2" fill="#fff" />
      <path d="M24 5v7" stroke={N} strokeWidth="3" strokeLinecap="round" /><circle cx="24" cy="5" r="2.6" fill={Y} />
      <path d="M6 22v6M42 22v6" stroke={N} strokeWidth="4" strokeLinecap="round" /><path d="M19 31h10" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  whoAnswers: (
    <>
      <g transform="translate(0 4) scale(.85)">{handset(N)}</g>
      <path d="M30 6l10 10M40 6v10H30" stroke={G} strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  greeting: (
    <>
      <path d="M8 8h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H22l-9 8v-8H8a4 4 0 0 1-4-4V12a4 4 0 0 1 4-4z" fill={B} />
      <path d="M13 17h22M13 24h14" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  knowledge: (
    <>
      <path d="M6 10c6-3 12-3 18 1v30c-6-4-12-4-18-1z" fill={B} /><path d="M42 10c-6-3-12-3-18 1v30c6-4 12-4 18-1z" fill={N} />
      <path d="M11 18c3-1 6-1 9 1M11 25c3-1 6-1 9 1M28 19c3-2 6-2 9-1M28 26c3-2 6-2 9-1" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
    </>
  ),
  aiCalls: (
    <>
      <g transform="translate(0 4) scale(.85)">{handset(P)}</g>
      <path d="M30 16L40 6M30 6h10v10" stroke={O} strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  aiLeads: (
    <>
      <circle cx="20" cy="15" r="8" fill={N} /><path d="M5 40c0-9 7-15 15-15s15 6 15 15z" fill={N} />
      <circle cx="37" cy="31" r="9" fill={G} /><path d="M37 26v10M32 31h10" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
    </>
  ),
  phoneBooking: (
    <>
      <rect x="5" y="9" width="38" height="33" rx="6" fill={LT} /><rect x="5" y="9" width="38" height="10" rx="5" fill={R} />
      <path d="M14 5v8M34 5v8" stroke={N} strokeWidth="3.4" strokeLinecap="round" />
      <path d="M16 30l5 5 11-11" stroke={G} strokeWidth="3.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  recordCalls: (
    <>
      <rect x="4" y="12" width="40" height="24" rx="12" fill={N} /><circle cx="16" cy="24" r="6" fill={R} />
      <path d="M27 20v8M32 17v14M37 21v6" stroke={LT} strokeWidth="2.8" strokeLinecap="round" />
    </>
  ),
  operatorAnalysis: (
    <>
      <path d="M4 24h5l3-8 5 18 5-24 5 22 3-8h4" stroke={B} strokeWidth="3.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="35" cy="33" r="7" fill="#fff" stroke={O} strokeWidth="3.4" /><path d="M40 38l5 5" stroke={O} strokeWidth="3.8" strokeLinecap="round" />
    </>
  ),
} as const

export type VoipTileIconName = keyof typeof ICONS

export function VoipTileIcon({ name, size = 36 }: { name: VoipTileIconName; size?: number }) {
  return (
    <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true" focusable="false">
      {ICONS[name]}
    </svg>
  )
}
