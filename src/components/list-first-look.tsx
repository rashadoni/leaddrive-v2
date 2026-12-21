"use client"

/**
 * What an empty list shows a new company instead of «nothing found» (owner 2026-12-21, after a competitor's first
 * screen; mock `docs/mockups/menu-setup-davinci` — «Давай»): what a record of this list is, the one button that
 * makes the first one, and two or three example records so the list is seen before it has anything in it.
 *
 * The examples are a drawing on this screen, never rows in the database: counters, reports, search and Da Vinci do
 * not know them, and they go with the first real record. A page shows this only when the organisation has no
 * record of the kind at all — a search or a filter that found nothing keeps its own «nothing found».
 */
import { useEffect, useState, type CSSProperties } from "react"
import { useTranslations } from "next-intl"
import { Plus, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

export interface FirstLookExample {
  name: string
  /** What stands under the name: the company, what is sold. */
  about: string
  /** The figure of the record, already in words: a sum, a phone number. */
  figure?: string
  /** A day or another short fact. */
  when?: string
  /** The record's state as the list names it. */
  state?: string
  /** How far the record has come, 1–4: drawn as a short scale on the card. */
  progress?: number
}

export interface ListFirstLookProps {
  /** The list's own name: remembers «hide the examples» for it. */
  list: string
  title: string
  text: string
  /** Absent for a person who may not create a record: they are told what the list is, and offered nothing. */
  primary?: { label: string; onClick: () => void }
  secondary?: { label: string; onClick: () => void }
  examples: readonly FirstLookExample[]
}

const HIDDEN_KEY = "ld-first-look-hidden"
const FAN: readonly CSSProperties[] = [
  { transform: "translate(-58%, 8%) rotate(-7deg)" },
  { transform: "translate(58%, 10%) rotate(6deg)" },
  { transform: "translate(0, -6%)" },
]

function initials(name: string): string {
  const words = name.replace(/[«»"']/g, "").split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase()
}

function readHidden(): string[] {
  try {
    const stored = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) || "[]") as unknown
    return Array.isArray(stored) ? stored.filter((entry): entry is string => typeof entry === "string") : []
  } catch {
    return []
  }
}

export function ListFirstLook({ list, title, text, primary, secondary, examples }: ListFirstLookProps) {
  const t = useTranslations("firstLook")
  // Shown until the browser says otherwise: the server does not know what this person hid.
  const [hidden, setHidden] = useState(false)
  useEffect(() => setHidden(readHidden().includes(list)), [list])
  const toggle = () => {
    const next = !hidden
    setHidden(next)
    try {
      const rest = readHidden().filter((entry) => entry !== list)
      window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(next ? [...rest, list] : rest))
    } catch {
      // a browser without storage shows the examples again next time
    }
  }
  // the card in front is the first example; the two behind it are the rest
  const fan = [examples[1], examples[2], examples[0]].filter((example): example is FirstLookExample => Boolean(example))

  return (
    <section data-testid="list-first-look" data-list={list} className="space-y-4">
      <div className="relative overflow-hidden rounded-2xl border border-border bg-card">
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(56rem_20rem_at_0%_0%,rgb(255_122_47/0.13),transparent_66%)]" />
        <div className="relative grid items-center gap-x-10 gap-y-6 p-6 sm:p-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div>
            <h2 className="max-w-[20ch] text-balance text-2xl font-bold tracking-tight text-foreground sm:text-3xl">{title}</h2>
            <p className="mt-3 max-w-prose text-base text-muted-foreground">{text}</p>
            {(primary || secondary) && (
              <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                {primary && (
                  <Button size="lg" className="w-full px-4 sm:w-auto sm:px-8" onClick={primary.onClick} data-testid="first-look-add">
                    <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> {primary.label}
                  </Button>
                )}
                {secondary && (
                  <Button size="lg" variant="outline" className="w-full px-4 sm:w-auto sm:px-8" onClick={secondary.onClick} data-testid="first-look-second">
                    <Upload className="mr-1.5 h-4 w-4" aria-hidden="true" /> {secondary.label}
                  </Button>
                )}
              </div>
            )}
          </div>
          {/* the same examples as cards: what a record looks like, at a glance */}
          <div aria-hidden="true" className="relative hidden h-56 lg:block">
            {fan.map((example, index) => (
              <div
                key={example.name}
                style={FAN[fan.length === 3 ? index : index + (3 - fan.length)]}
                className={cn(
                  "absolute left-1/2 top-1/2 -ml-[6.5rem] -mt-[5.25rem] grid w-52 gap-1.5 rounded-xl border bg-card p-4 shadow-xl",
                  index === fan.length - 1 ? "border-orange-300/70 dark:border-orange-500/40" : "border-border",
                )}
              >
                <span className="justify-self-start rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:bg-orange-500/15 dark:text-orange-200">{t("sample")}</span>
                <b className="truncate text-sm text-foreground">{example.name}</b>
                <span className="truncate text-xs text-muted-foreground">{example.about}</span>
                {example.figure && <span className="text-xl font-bold tracking-tight text-foreground tabular-nums">{example.figure}</span>}
                {example.progress !== undefined && (
                  <span className="flex gap-1">
                    {[1, 2, 3, 4].map((step) => (
                      <i key={step} className={cn("h-1 flex-1 rounded-full", step <= (example.progress ?? 0) ? "bg-orange-500" : "bg-muted")} />
                    ))}
                  </span>
                )}
                {(example.state || example.when) && (
                  <span className="truncate text-xs text-muted-foreground">{[example.state, example.when].filter(Boolean).join(" · ")}</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {!hidden && (
        <ul data-testid="first-look-examples" className="divide-y divide-border rounded-xl border border-dashed border-border">
          {examples.map((example) => (
            <li key={example.name} className="grid items-center gap-x-4 gap-y-0.5 px-4 py-3 text-sm sm:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_8rem]">
              <span className="flex min-w-0 items-center gap-3">
                <span aria-hidden="true" className="hidden h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-muted/50 text-xs font-bold text-muted-foreground sm:grid">{initials(example.name)}</span>
                <span className="min-w-0 truncate font-medium text-foreground/70">{example.name}</span>
                <span className="shrink-0 rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:bg-orange-500/15 dark:text-orange-200">{t("sample")}</span>
              </span>
              <span className="min-w-0 truncate text-muted-foreground">{example.about}</span>
              <span className="font-semibold text-foreground/70 tabular-nums">{example.figure ?? ""}</span>
              <span className="hidden text-muted-foreground sm:block">{example.when ?? ""}</span>
              <span className="hidden sm:block">
                {example.state && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{example.state}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <button type="button" onClick={toggle} data-testid="first-look-toggle" className="font-medium underline underline-offset-4 hover:text-foreground">
          {hidden ? t("show") : t("hide")}
        </button>
        {!hidden && <span>{t("note")}</span>}
      </div>
    </section>
  )
}
