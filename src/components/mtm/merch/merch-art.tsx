import type { StandState, VinylCondition } from "@/lib/mtm/merch/model"

/** The section's own pictures (mockup docs/mockups/pharmacy-audit, approved 2026-12-28). Decoration: the words beside them say the same. */

const PACKS = [["#e8590c", "box"], ["#f2b705", "bottle"], ["#2f9e44", "jar"], ["#d6336c", "box"], ["#0c8599", "bottle"]] as const

export function PackArt({ index, className }: { index: number; className?: string }) {
  const [color, shape] = PACKS[index % PACKS.length]
  return (
    <svg viewBox="0 0 40 76" className={className} aria-hidden="true">
      {shape === "box" ? <><path d="M3 12h34v62H3z" fill={color} /><path d="M31 12h6v62h-6z" fill="#0002" /><path d="M3 12h34v5H3z" fill="#fff4" /></> : null}
      {shape === "bottle" ? <><path d="M13 4h14v12H13z" fill="#f4f1ec" /><path d="M6 26q0-10 9-10h10q9 0 9 10v48H6z" fill={color} /><path d="M28 19q6 2 6 9v46h-6z" fill="#0002" /></> : null}
      {shape === "jar" ? <><path d="M6 20h28v11H6z" fill="#f4f1ec" /><rect x="3" y="31" width="34" height="43" rx="6" fill={color} /><path d="M30 33h5q2 2 2 5v36h-7z" fill="#0002" /></> : null}
      <rect x="8" y="40" width="24" height="19" rx="2" fill="#fff" opacity=".92" />
      <path d="M11 46h16M11 51h11" stroke={color} strokeWidth="2.5" />
    </svg>
  )
}

export function StandArt({ state, className }: { state: StandState | null; className?: string }) {
  const gone = state === "MISSING"
  return (
    <svg viewBox="14 8 76 128" className={className} aria-hidden="true">
      {gone ? <path d="M28 20h48v108H28z" fill="none" stroke="#b3261e" strokeWidth="3" strokeDasharray="7 6" /> : (
        <g transform={state === "BROKEN" ? "rotate(-9 52 120)" : undefined}>
          <path d="M26 18h52v24H26z" fill="#e8590c" /><path d="M33 27h38M33 34h24" stroke="#fff" strokeWidth="3" />
          <path d="M28 42h48v84H28z" fill="#fbf8f3" /><path d="M70 42h6v84h-6z" fill="#0002" />
          {[66, 92, 118].map((y, row) => (
            <g key={y}>
              <path d={`M28 ${y}h48v5H28z`} fill="#e8590c" />
              {[32, 43, 54, 65].map((x, place) => (state === "BROKEN" && (row + place) % 2 ? null
                : <path key={x} d={`M${x} ${y - 15}h8v15h-8z`} fill={["#f2b705", "#d6336c", "#0c8599"][(row + place) % 3]} />))}
            </g>
          ))}
        </g>
      )}
    </svg>
  )
}

export function VinylArt({ condition, count = 3, className }: { condition: VinylCondition | null; count?: number; className?: string }) {
  const worn = condition === "WORN" || condition === "REPLACE"
  return (
    <svg viewBox="0 0 150 104" className={className} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path d="M0 0h150v104H0z" fill="#7d8a86" /><path d="M6 6h138v92H6z" fill="#cfe3e0" /><path d="M6 98L60 6h26L32 98z" fill="#fff5" />
      {([["#e8590c", 14], ["#0c8599", 58], ["#2f9e44", 102]] as const).slice(0, Math.min(3, count)).map(([color, x], index) => (
        <g key={x}>
          <path d={`M${x} 24h36v52H${x}z`} fill={color} opacity={worn ? 0.62 : 1} />
          <circle cx={x + 18} cy="43" r="10" fill="#fff" /><path d={`M${x + 7} 62h22M${x + 7} 68h14`} stroke="#fff" strokeWidth="3" />
          {worn && index === 0 ? <><path d={`M${x + 18} 76l18-18v18z`} fill="#cfe3e0" /><path d={`M${x + 18} 76l3-15 15-3z`} fill="#f4efe8" /></> : null}
        </g>
      ))}
      <path d="M75 6v92M6 6h138v92H6z" fill="none" stroke="#58645f" strokeWidth="4" />
    </svg>
  )
}

/** The counter a picture stands on: part of the drawing the owner approved (2026-12-28), not a status or a notice. */
export function ArtGround({ kind }: { kind: "stock" | "stands" }) {
  return <svg aria-hidden="true" className="absolute inset-0 h-full w-full dark:opacity-30" preserveAspectRatio="none" viewBox="0 0 10 10"><rect width="10" height="10" fill={kind === "stock" ? "#FFE3CC" : "#FBE8B4"} /></svg>
}
