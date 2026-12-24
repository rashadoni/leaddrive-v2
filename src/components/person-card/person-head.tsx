"use client"

/**
 * Who this is: the name, how to reach them, the last contact — and the path under it, the few turns between the first
 * day and today. The path is a line on a wide card and a column on a phone: nothing is scrolled sideways.
 */
import type { ReactNode } from "react"
import Link from "next/link"
import { useTranslations } from "next-intl"
import { Building2, Clock, Copy, Mail, Phone } from "lucide-react"
import { toast } from "sonner"
import { Hint } from "@/components/hint"
import { cn } from "@/lib/utils"
import type { CardTouch, PathPoint } from "@/lib/person-card/model"
import { channelName, useMoments } from "./kit"

export interface HeadPoint { title: string; sub: string; tone: "done" | "now" | "bad" | "todo"; /** The turn can be made here: the lead's stages are pressed. */ press?: { hint: string; run: () => void; disabled?: boolean; testId?: string } }

export function touchWords(t: ReturnType<typeof useTranslations>, touch: CardTouch, when: string): string {
  const what = touch.kind === "message" ? t(touch.inbound ? "touch.messageIn" : "touch.messageOut", { when, channel: channelName(touch.channel) }) : t(`touch.${touch.kind}`, { when })
  return touch.by ? `${what}, ${touch.by}` : what
}

/** The contact's own path, with the turns that have not happened yet drawn empty for somebody new. */
export function usePathPoints(path: readonly PathPoint[]): HeadPoint[] {
  const t = useTranslations("personCard")
  const { day, amount } = useMoments()
  const points = path.map((point): HeadPoint => ({
    title: t(`path.${point.code}`, { score: point.score ?? 0 }),
    sub: [day(point.at), point.amount ? amount(point.amount, point.currency ?? "AZN") : null].filter(Boolean).join(" · "),
    tone: point.tone,
  }))
  if (path.length === 1) points.push({ title: t("path.nextTalk"), sub: "", tone: "todo" }, { title: t("path.nextDeal"), sub: "", tone: "todo" })
  return points
}

const DOT: Record<HeadPoint["tone"], string> = {
  done: "border-emerald-700 bg-emerald-700 dark:border-emerald-400 dark:bg-emerald-400",
  now: "border-orange-600 bg-orange-600",
  bad: "border-red-600 bg-red-600",
  todo: "border-border bg-card",
}

function Turn({ point }: { point: HeadPoint }) {
  const inner = (
    <>
      <span aria-hidden className={cn("relative mt-0.5 h-3.5 w-3.5 shrink-0 rounded-full border-2 @[720px]:mt-0", DOT[point.tone])} />
      <span className="min-w-0">
        <span className={cn("block text-sm font-semibold leading-snug", point.tone === "todo" && "font-medium text-muted-foreground", point.tone === "bad" && "text-red-700 dark:text-red-300")}>{point.title}</span>
        {point.sub && <span className="block text-[13px] leading-snug text-muted-foreground">{point.sub}</span>}
      </span>
    </>
  )
  const box = "flex min-w-0 gap-3 text-left @[720px]:flex-col @[720px]:gap-2"
  if (!point.press) return <span className={box}>{inner}</span>
  return (
    <Hint text={point.press.hint}>
      <button type="button" disabled={point.press.disabled} data-testid={point.press.testId} onClick={point.press.run} className={cn(box, "rounded-lg underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:no-underline")}>{inner}</button>
    </Hint>
  )
}

export function PersonPath({ points, label }: { points: readonly HeadPoint[]; label: string }) {
  return (
    <ol aria-label={label} data-testid="card-path" className="flex flex-col gap-0 @[720px]:flex-row">
      {points.map((point, index) => (
        <li key={index} aria-current={point.tone === "now" || point.tone === "bad" ? "step" : undefined} className="relative flex min-w-0 gap-3 pb-3 last:pb-0 @[720px]:flex-1 @[720px]:flex-col @[720px]:gap-2 @[720px]:pb-0 @[720px]:pr-3">
          {index < points.length - 1 && (
            <span aria-hidden className={cn("absolute left-[6px] top-4 h-[calc(100%-8px)] w-0.5 @[720px]:left-4 @[720px]:top-[6px] @[720px]:h-0.5 @[720px]:w-[calc(100%-20px)]", points[index + 1].tone === "todo" ? "bg-border" : "bg-emerald-700/40 dark:bg-emerald-400/40")} />
          )}
          <Turn point={point} />
        </li>
      ))}
    </ol>
  )
}

export function PersonHead({ name, role, company, phone, email, lastTouch, points, pathLabel, actions, tags }: {
  name: string
  role?: string | null
  company?: { id?: string | null; name: string } | null
  phone?: string | null
  email?: string | null
  /** `undefined` — not read yet; null — there was no contact at all. */
  lastTouch: string | null | undefined
  points: readonly HeadPoint[]
  pathLabel: string
  actions: ReactNode
  tags?: ReactNode
}) {
  const t = useTranslations("personCard")
  const initials = name.trim().split(/\s+/).map((word) => word[0]).join("").slice(0, 2).toUpperCase()
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); toast.success(t("head.copied")) } catch { /* the number stays on the screen to be selected */ }
  }
  return (
    <section className="flex flex-col gap-5 rounded-2xl border bg-card p-4 sm:p-5" data-testid="card-head">
      <div className="flex flex-wrap items-start gap-4">
        <span aria-hidden className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-orange-100 text-xl font-bold text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">{initials}</span>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-1.5">
          <h1 className="text-2xl font-bold leading-tight [overflow-wrap:anywhere]">{name}</h1>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0">
            {role && <span>{role}</span>}
            {company && (
              <span className="inline-flex items-center gap-1.5">
                <Building2 aria-hidden />
                {company.id ? <Link href={`/companies/${company.id}`} className="font-medium text-orange-700 underline-offset-4 hover:underline dark:text-orange-300">{company.name}</Link> : company.name}
              </span>
            )}
            {tags}
          </p>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground [&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0">
            {phone && (
              <Hint text={t("head.copy")}>
                <button type="button" onClick={() => void copy(phone)} className="inline-flex items-center gap-1.5 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <Phone aria-hidden />{phone}<Copy aria-hidden className="!h-3.5 !w-3.5 opacity-60" />
                </button>
              </Hint>
            )}
            {email && <a href={`mailto:${email}`} className="inline-flex min-w-0 items-center gap-1.5 hover:text-foreground"><Mail aria-hidden /><span className="[overflow-wrap:anywhere]">{email}</span></a>}
            {lastTouch !== undefined && (
              <Hint text={t("head.atHint")}>
                <span tabIndex={0} data-testid="card-last-touch" className="inline-flex items-center gap-1.5"><Clock aria-hidden />{lastTouch === null ? t("head.never") : t("head.at", { what: lastTouch })}</span>
              </Hint>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      </div>
      {points.length > 0 && <PersonPath points={points} label={pathLabel} />}
    </section>
  )
}
