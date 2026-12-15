import { Minus, Plus } from "lucide-react"

/** «− 50 +»: one step at a time, the figure typed over when a step is too slow. */
export function Stepper({ label, value, text, onStep, onType, canLess = true, canMore = true, less, more }: {
  label: string
  value: number
  text?: string
  onStep: (by: -1 | 1) => void
  onType?: (value: number) => void
  canLess?: boolean
  canMore?: boolean
  less: string
  more: string
}) {
  const side = "flex h-11 w-11 shrink-0 items-center justify-center transition-colors hover:bg-muted disabled:opacity-40"
  return (
    <div>
      <span className="text-sm font-medium">{label}</span>
      <div role="group" aria-label={label} className="mt-1.5 flex overflow-hidden rounded-lg border border-input bg-card">
        <button type="button" className={side} aria-label={less} disabled={!canLess} onClick={() => onStep(-1)}><Minus className="h-4 w-4" aria-hidden="true" /></button>
        {onType ? (
          <input
            key={value}
            inputMode="numeric"
            aria-label={label}
            defaultValue={text ?? String(value)}
            onBlur={(event) => {
              const typed = Number(event.target.value.replace(",", ".").replace(/\s/g, ""))
              if (Number.isFinite(typed) && typed > 0 && typed !== value) onType(typed)
              else event.target.value = text ?? String(value)
            }}
            onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur() }}
            className="h-11 w-full min-w-0 border-x border-input bg-transparent text-center text-base font-semibold tabular-nums outline-none focus-visible:bg-muted/50"
          />
        ) : <span className="flex h-11 flex-1 items-center justify-center border-x border-input text-base font-semibold tabular-nums" aria-live="polite">{text ?? value}</span>}
        <button type="button" className={side} aria-label={more} disabled={!canMore} onClick={() => onStep(1)}><Plus className="h-4 w-4" aria-hidden="true" /></button>
      </div>
    </div>
  )
}
