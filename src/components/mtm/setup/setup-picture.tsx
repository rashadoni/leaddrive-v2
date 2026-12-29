import type { FieldWho } from "@/lib/mtm/field-setup"

const COAT: Record<FieldWho, string> = { agent: "#4b9fdb", med: "#ffffff", merch: "#f0b429", fix: "#4caf78" }
const PACKS = ["#ea580c", "#f0b429", "#4b9fdb", "#4caf78"]

function Place({ who }: { who: FieldWho }) {
  if (who === "med") return <><rect x="112" y="24" width="62" height="62" rx="5" fill="#fff" stroke="#c9c2b9" strokeWidth="2" /><path d="M137 36h12v13h13v12h-13v13h-12V61h-13V49h13z" fill="#4caf78" /></>
  if (who === "merch") return <>
    <path d="M106 18h76v68h-76z" fill="#8a6238" /><path d="M111 23h66v17h-66zM111 44h66v17h-66zM111 65h66v17h-66z" fill="#fff3e4" />
    {[0, 1, 2].flatMap((row) => [0, 1, 2, 3, 4].map((at) => <rect key={`${row}-${at}`} x={114 + at * 12.5} y={27 + row * 21} width="9" height="13" rx="1.5" fill={PACKS[(at + row) % 4]} />))}
  </>
  if (who === "fix") return <><rect x="112" y="46" width="60" height="40" rx="5" fill="#c4402e" /><path d="M130 46v-8q0-5 5-5h14q5 0 5 5v8" fill="none" stroke="#37322d" strokeWidth="5" /><path d="M112 62h60" stroke="#8f2c1f" strokeWidth="4" /><rect x="136" y="57" width="12" height="10" rx="2" fill="#f0b429" /></>
  return <><path d="M112 40h62v46h-62z" fill="#fff" stroke="#c9c2b9" strokeWidth="2" /><path d="M106 26h74l5 18h-84z" fill="#ea580c" /><path d="M121 26l-3 18M138 26v18M156 26l2 18" stroke="#fff" strokeWidth="5" /><path d="M146 58h18v28h-18z" fill="#37322d" /><path d="M120 56h20v16h-20z" fill="#9fc3d8" /></>
}

/** Who goes and where to, drawn: an agent at a shop, a representative at a clinic, a merchandiser at a shelf, a technician with his box. */
export function SetupPicture({ who }: { who: FieldWho }) {
  return (
    <svg viewBox="0 0 200 92" className="h-[92px] w-full rounded-xl bg-muted" aria-hidden="true">
      <path d="M0 86h200v6H0z" fill="#cfc8bf" />
      <circle cx="58" cy="30" r="10" fill="#e8b48c" /><path d="M48 28q0-12 10-12t10 12q-10-6-20 0z" fill="#37322d" />
      <path d="M42 86V60q0-16 16-16t16 16v26z" fill={COAT[who]} />
      {who === "med" ? <path d="M52 46v14q6 8 12 0V46" fill="none" stroke="#37322d" strokeWidth="2.5" /> : null}
      {who === "agent" ? <rect x="70" y="60" width="20" height="16" rx="3" fill="#8a6238" /> : null}
      <Place who={who} />
    </svg>
  )
}
