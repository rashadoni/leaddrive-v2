"use client"

/**
 * A form that leads a person (owner 2026-12-22: «сделай более интуитивный, интерактивный, дружелюбный… с иконками понятными,
 * чтоб не было хаотично разбросано», «можно даже мастер-установщик для мест, где нужно»): one question at a time, each part
 * of the module under its own icon and colour, what is set now said on the step itself, and beside the form — what comes out
 * of it. The loyalty module's forms are built from these pieces; a new form there takes them instead of a grid of fields.
 */
import { useId } from "react"
import { AlertCircle, ArrowLeft, ArrowRight, Check, Minus, Plus, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"

/** One part of the module — one colour, on every screen where it is met. */
export const TINT = {
  amber: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200",
  green: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200",
  orange: "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200",
  teal: "bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-200",
  rose: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-200",
  stone: "bg-stone-200/80 text-stone-800 dark:bg-stone-800 dark:text-stone-200",
  brand: "bg-primary text-primary-foreground",
} as const
export type Tint = keyof typeof TINT

const TILE = { sm: "h-8 w-8 rounded-lg [&_svg]:h-4 [&_svg]:w-4", md: "h-11 w-11 rounded-xl [&_svg]:h-[22px] [&_svg]:w-[22px]", lg: "h-14 w-14 rounded-2xl [&_svg]:h-7 [&_svg]:w-7" }

export function IconTile({ icon: Icon, tint, size = "md", className }: { icon: LucideIcon; tint: Tint; size?: keyof typeof TILE; className?: string }) {
  return <span className={cn("grid shrink-0 place-items-center", TILE[size], TINT[tint], className)} aria-hidden><Icon strokeWidth={2} /></span>
}

export interface GuidedStep<K extends string = string> {
  key: K
  title: string
  icon: LucideIcon
  tint: Tint
  /** What is set there now, in a few words. */
  value?: string | null
  done: boolean
  /** Something there keeps the form from being saved, and the person has tried. */
  wrong?: boolean
}

/** Where the person is, what is behind them and what each step holds; any step opens by a press. */
export function StepRail<K extends string>({ steps, current, onPick, label }: { steps: Array<GuidedStep<K>>; current: K; onPick: (key: K) => void; label: string }) {
  const at = Math.max(0, steps.findIndex((step) => step.key === current))
  return (
    <nav aria-label={label} className="@container">
      <div className="rounded-2xl border border-border bg-card p-1.5">
      <ol className="grid gap-1" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step) => {
          const here = step.key === current
          return (
            <li key={step.key} className="min-w-0">
              <button
                type="button"
                onClick={() => onPick(step.key)}
                aria-current={here ? "step" : undefined}
                data-testid={`step-${step.key}`}
                className={cn(
                  "flex h-full w-full min-w-0 flex-col items-center gap-1.5 rounded-xl px-1 py-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 @[760px]:flex-row @[760px]:gap-3 @[760px]:px-3 @[760px]:py-2.5 @[760px]:text-left",
                  here ? "bg-orange-50 ring-1 ring-inset ring-primary/50 dark:bg-orange-950/30" : "hover:bg-muted/60",
                )}
              >
                <span className="relative">
                  <IconTile icon={step.icon} tint={here || step.done ? step.tint : "stone"} className={here || step.done ? "" : "opacity-70"} />
                  {step.wrong ? (
                    <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-red-600 text-white ring-2 ring-card"><AlertCircle className="h-3 w-3" strokeWidth={3} aria-hidden /></span>
                  ) : step.done ? (
                    <span className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-emerald-600 text-white ring-2 ring-card"><Check className="h-3 w-3" strokeWidth={3.5} aria-hidden /></span>
                  ) : null}
                </span>
                <span className="sr-only min-w-0 max-w-full @[640px]:not-sr-only">
                  <span className={cn("block text-xs leading-tight @[760px]:text-sm", here ? "font-semibold" : "font-medium")}>{step.title}</span>
                  {step.value && <span className="mt-0.5 hidden truncate text-xs text-muted-foreground @[760px]:block">{step.value}</span>}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
      {/* On a phone the pictures stand alone in the row; the step one is on is named under them. */}
      {steps[at] && <p className="flex items-baseline justify-between gap-3 px-2.5 pb-1.5 pt-2 text-sm @[640px]:hidden" aria-hidden><b className="font-semibold">{steps[at].title}</b><span className="tabular-nums text-muted-foreground">{at + 1} / {steps.length}</span></p>}
      </div>
    </nav>
  )
}

/** The form and, beside it, what comes out of it. The two stand side by side where the page itself is wide enough. */
export function GuidedLayout({ children, preview }: { children: React.ReactNode; preview: React.ReactNode }) {
  return (
    <div className="@container">
      <div className="grid items-start gap-5 @[880px]:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">{children}</div>
        <aside className="min-w-0 @[880px]:sticky @[880px]:top-4">{preview}</aside>
      </div>
    </div>
  )
}

export function StepCard({ title, text, children, footer, testId }: { title: string; text?: string; children: React.ReactNode; footer?: React.ReactNode; testId?: string }) {
  return (
    <section className="rounded-2xl border border-border bg-card" data-testid={testId}>
      <div className="p-4 sm:p-7">
        <h2 className="text-balance text-2xl font-bold tracking-tight">{title}</h2>
        {text && <p className="mt-1.5 max-w-prose text-[15px] leading-6 text-muted-foreground">{text}</p>}
        <div className="mt-7 space-y-8">{children}</div>
      </div>
      {footer && <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-4 sm:px-7">{footer}</div>}
    </section>
  )
}

/** «Geri» on the left, the way on at the right: the button says where it leads. */
export function StepNav({ back, next, backLabel, nextLabel, nextTestId = "step-next", quiet = false, children }: { /** The way on is not the main button here: saving is. */ quiet?: boolean; back?: () => void; next?: () => void; backLabel: string; nextLabel?: string; nextTestId?: string; children?: React.ReactNode }) {
  return (
    <>
      {back && <Button type="button" variant="ghost" size="lg" className="px-4 max-sm:order-last max-sm:w-full" onClick={back} data-testid="step-back"><ArrowLeft /> {backLabel}</Button>}
      <span className="flex-1 max-sm:hidden" />
      {children}
      {next && <Button type="button" size="lg" variant={quiet ? "outline" : "default"} className="max-sm:w-full max-sm:px-3" onClick={next} data-testid={nextTestId}>{nextLabel} <ArrowRight /></Button>}
    </>
  )
}

/** One question of a step: its picture, the question, a line that helps, and what answers it. */
export function Question({ icon, tint, title, hint, children, aside }: { icon: LucideIcon; tint: Tint; title: string; hint?: React.ReactNode; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div>
      <div className="mb-4 flex items-start gap-3.5">
        <IconTile icon={icon} tint={tint} className="max-sm:h-9 max-sm:w-9" />
        <div className="min-w-0 flex-1 self-center">
          <h3 className="text-base font-semibold leading-snug">{title}</h3>
          {hint && <p className="mt-0.5 max-w-prose text-sm leading-5 text-muted-foreground">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
    </div>
  )
}

/** A number people count in ones: two big buttons, and the number itself may be typed. */
export function Counter({ value, min, max, onChange, label, less, more, testId, wrong }: { value: string; min: number; max: number; onChange: (value: string) => void; label: string; less: string; more: string; testId?: string; wrong?: boolean }) {
  const now = Number(value) || 0
  const step = (by: number) => onChange(String(Math.min(max, Math.max(min, now + by))))
  const button = "grid h-12 w-12 shrink-0 place-items-center rounded-full border border-input bg-card transition-colors hover:border-primary/60 hover:bg-orange-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-40 dark:hover:bg-orange-950/40 [&_svg]:h-5 [&_svg]:w-5"
  return (
    <div className="inline-flex items-center gap-2" role="group" aria-label={label}>
      <button type="button" className={button} onClick={() => step(-1)} disabled={now <= min} aria-label={less} data-testid={testId && `${testId}-less`}><Minus aria-hidden /></button>
      <input
        inputMode="numeric"
        value={value}
        maxLength={String(max).length}
        aria-label={label}
        aria-invalid={wrong || undefined}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))}
        className={cn("h-12 w-16 rounded-xl border-0 bg-transparent text-center text-3xl font-bold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40", wrong && "ring-2 ring-red-500")}
        data-testid={testId}
      />
      <button type="button" className={button} onClick={() => step(1)} disabled={now >= max} aria-label={more} data-testid={testId && `${testId}-more`}><Plus aria-hidden /></button>
    </div>
  )
}

/** One of a few answers, said in words with a picture; the chosen one carries a tick, not only a colour. */
export function ChoiceTile({ selected, icon, tint = "stone", title, text, onClick, testId, disabled }: { selected: boolean; icon: LucideIcon; tint?: Tint; title: string; text?: string; onClick: () => void; testId?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "relative flex w-full items-start gap-3.5 rounded-xl border p-3.5 pr-10 sm:p-4 sm:pr-11 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60",
        selected ? "border-primary bg-orange-50 dark:bg-orange-950/30" : "border-border bg-card hover:border-primary/50",
      )}
    >
      <IconTile icon={icon} tint={selected ? "brand" : tint} />
      <span className="min-w-0 self-center">
        <span className="block font-semibold leading-snug">{title}</span>
        {text && <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{text}</span>}
      </span>
      <span className={cn("absolute right-3.5 top-3.5 grid h-5 w-5 place-items-center rounded-full border", selected ? "border-primary bg-primary text-primary-foreground" : "border-input")} aria-hidden>{selected && <Check className="h-3 w-3" strokeWidth={3.5} />}</span>
    </button>
  )
}

/** A ready answer one press away. */
export function Chip({ selected = false, onClick, children, testId, disabled }: { selected?: boolean; onClick: () => void; children: React.ReactNode; testId?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className={cn(
        "inline-flex min-h-9 items-center gap-1.5 rounded-[18px] border px-4 py-1.5 text-left text-sm font-medium leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60 [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0",
        selected ? "border-primary bg-orange-50 text-orange-900 dark:bg-orange-950/40 dark:text-orange-100" : "border-input bg-card hover:border-primary/60 hover:bg-orange-50/60 dark:hover:bg-orange-950/20",
      )}
    >
      {children}
    </button>
  )
}

/** A field with its name above and, under it, either what is wrong or a line that helps. */
export function Labeled({ label, icon: Icon, mark, aside, hint, problem, children, className }: { label: string; icon?: LucideIcon; /** A picture of its own before the name, and what stands at the end of that line. */ mark?: React.ReactNode; aside?: React.ReactNode; hint?: React.ReactNode; problem?: string | null; children: (props: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => React.ReactNode; className?: string }) {
  const id = useId()
  const below = `${id}-below`
  return (
    <div className={className} data-problem={problem ? "" : undefined}>
      <div className={cn("flex items-center gap-2.5", mark || aside ? "mb-2 min-h-8" : "mb-1.5")}>{mark}<label htmlFor={id} className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium">{Icon && <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}{label}</label>{aside}</div>
      {children({ id, ...(problem ? { "aria-invalid": true as const } : {}), ...(problem || hint ? { "aria-describedby": below } : {}) })}
      {problem ? <Wrong id={below} text={problem} /> : hint ? <p id={below} className="mt-1.5 text-sm leading-5 text-muted-foreground">{hint}</p> : null}
    </div>
  )
}

/** What keeps the step from going on, said at its place. */
export function Wrong({ text, id }: { text: string; id?: string }) {
  return <p id={id} role="alert" data-testid="form-problem" className="mt-1.5 flex items-start gap-1.5 text-sm font-medium text-red-700 dark:text-red-300"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{text}</p>
}

/** The frame of what comes out: says that it is a live picture, not a field. */
export function PreviewFrame({ title, text, children, testId }: { title: string; text?: string; children: React.ReactNode; testId?: string }) {
  return (
    <section aria-label={title} data-testid={testId} className="rounded-2xl border border-border bg-stone-100 p-4 dark:bg-stone-900/60 sm:p-5">
      <h3 className="font-semibold">{title}</h3>
      {text && <p className="mt-0.5 text-sm leading-5 text-muted-foreground">{text}</p>}
      <div className="mt-4">{children}</div>
    </section>
  )
}

/** A field with its unit inside, so «20» is never read without «%»; `before` — a sign that is read first, as «×2». */
export function Unit({ unit, before = false, children }: { unit: string; before?: boolean; children: React.ReactNode }) {
  return <span className="relative block">{children}<span className={cn("pointer-events-none absolute inset-y-0 grid", before ? "left-3.5" : "right-3.5", "place-items-center text-sm text-muted-foreground")} aria-hidden>{unit}</span></span>
}

/** On or off, said in words: what it is and what follows. */
export function SwitchLine({ checked, onChange, icon, title, text, testId, disabled }: { checked: boolean; onChange: (next: boolean) => void; icon?: LucideIcon; title: string; text?: string; testId?: string; disabled?: boolean }) {
  const id = useId()
  return (
    <div className="flex items-center gap-3.5 rounded-xl border border-border p-3.5 sm:p-4">
      {icon && <IconTile icon={icon} tint={checked ? "green" : "stone"} className="max-sm:h-9 max-sm:w-9" />}
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer"><span className="block font-semibold leading-snug">{title}</span>{text && <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{text}</span>}</label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} data-testid={testId} />
    </div>
  )
}
