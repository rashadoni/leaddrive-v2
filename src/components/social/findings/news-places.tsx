"use client"

/**
 * The news sites and open Telegram channels this company reads (owner 2026-12-26: «где их редактировать, обновлять,
 * удалять»). Every press is saved at once; a new address is asked first and kept only when there is something to read.
 */
import { useEffect, useRef, useState, type FormEvent } from "react"
import { useTranslations } from "next-intl"
import { Loader2, Plus } from "lucide-react"
import { Chip } from "@/components/person-card/kit"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { foldFinding } from "@/lib/social/findings/model"
import type { NewsPlaceView } from "@/lib/social/news-watch/list"
import { cn } from "@/lib/utils"

const SHOWN = 24
const PROBLEMS = ["BAD_ADDRESS", "NOT_OPEN", "NO_FEED", "NO_FRESH", "ALREADY", "TOO_MANY", "RATE_LIMITED"]
const WORD = "inline-flex min-h-9 items-center text-sm font-semibold text-orange-800 underline underline-offset-4 disabled:opacity-60 dark:text-orange-300"
const GOOD = "text-emerald-800 dark:text-emerald-300", BAD = "text-red-800 dark:text-red-300"

export function NewsPlaces({ write }: { write: boolean }) {
  const t = useTranslations("socialSettings.news")
  const words = useTranslations("socialFindings")
  const [places, setPlaces] = useState<NewsPlaceView[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [kind, setKind] = useState<NewsPlaceView["kind"]>("site")
  const [q, setQ] = useState("")
  const [all, setAll] = useState(false)
  const [address, setAddress] = useState("")
  const [edit, setEdit] = useState<{ url: string; name: string; address: string; was: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [said, setSaid] = useState<{ at: string; ok: boolean; text: string } | null>(null)
  const working = useRef(false)

  const load = async () => {
    setFailed(false)
    try {
      const response = await fetch("/api/v1/social/news-places"), body = await response.json()
      if (!response.ok || !Array.isArray(body.data)) throw new Error(String(response.status))
      setPlaces(body.data)
    } catch { setFailed(true) }
  }
  useEffect(() => { void load() }, [])

  /** `at` — the row or the form that answers. */
  const send = async (at: string, change: Record<string, unknown>, done: (now: NewsPlaceView[]) => string | null): Promise<boolean> => {
    if (working.current) return false
    working.current = true; setBusy(at); setSaid(null)
    try {
      const response = await fetch("/api/v1/social/news-places", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(change) })
      const body = await response.json().catch(() => null)
      if (!response.ok || !Array.isArray(body?.data)) { setSaid({ at, ok: false, text: t(PROBLEMS.includes(body?.code) ? `problem.${body.code}` : "problem.other") }); return false }
      setPlaces(body.data)
      const text = done(body.data)
      if (text) setSaid({ at, ok: true, text })
      return true
    } catch { setSaid({ at, ok: false, text: t("problem.other") }); return false } finally { working.current = false; setBusy(null) }
  }

  if (!places) {
    return failed
      ? <div role="alert" className="flex flex-wrap items-center gap-3"><span className="text-[15px]">{t("notRead")}</span><Button variant="outline" onClick={() => void load()}>{words("again")}</Button></div>
      : <div role="status" aria-label={words("reading")} className="h-40 animate-pulse rounded-xl bg-muted" />
  }

  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!address.trim()) return
    const known = new Set(places.map((place) => place.url))
    if (await send("add", { add: address.trim() }, (now) => { const one = now.find((place) => !known.has(place.url)); if (one) setKind(one.kind); setQ(""); return t("added", { name: one?.name ?? address.trim() }) })) setAddress("")
  }
  const keep = async (event: FormEvent) => {
    event.preventDefault()
    if (!edit || !edit.name.trim() || !edit.address.trim()) return
    if (await send(edit.url, { url: edit.url, name: edit.name.trim(), ...(edit.address.trim() === edit.was ? {} : { address: edit.address.trim() }) }, () => null)) setEdit(null)
  }
  const reading = (one: NewsPlaceView["kind"]) => places.filter((place) => place.kind === one && place.on).length
  const asked = foldFinding(q.trim())
  const found = places.filter((place) => place.kind === kind && (!asked || foldFinding(`${place.name} ${place.address}`).includes(asked)))
  const shown = all || asked ? found : found.slice(0, SHOWN)
  const answer = (at: string) => said?.at === at && <p role={said.ok ? "status" : "alert"} data-testid="news-said" className={cn("text-[15px] font-semibold", said.ok ? GOOD : BAD)}>{said.text}</p>

  return (
    <div data-testid="news-places" className="@container flex min-w-0 flex-col gap-4">
      {write && (
        <form onSubmit={(event) => void add(event)} className="flex flex-col gap-2">
          <label htmlFor="news-address" className="text-[15px] font-semibold">{t("add")}</label>
          <div className="flex flex-wrap gap-2">
            <Input id="news-address" data-testid="news-address" value={address} maxLength={300} autoComplete="off" placeholder={t("addressHint")} onChange={(event) => { setAddress(event.target.value); setSaid(null) }} className="h-11 min-w-0 flex-1 basis-64 text-[15px]" />
            <Button type="submit" data-testid="news-add" disabled={busy !== null || !address.trim()} className="h-11 text-[15px]">{busy === "add" ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}{t(busy === "add" ? "checking" : "addButton")}</Button>
          </div>
          {answer("add") || <p className="text-sm leading-relaxed text-muted-foreground">{t("addAbout")}</p>}
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("title")} className="flex flex-wrap gap-2">{(["site", "telegram"] as const).map((one) => <Chip key={one} testId={`news-kind-${one}`} pressed={kind === one} onClick={() => { setKind(one); setAll(false) }}>{t(`kind.${one}`, { n: reading(one) })}</Chip>)}</div>
        <Input data-testid="news-search" aria-label={t("search")} placeholder={t("search")} value={q} autoComplete="off" onChange={(event) => setQ(event.target.value)} className="h-11 min-w-0 flex-1 basis-48 text-[15px]" />
      </div>
      {!found.length && <p className="text-[15px] text-muted-foreground">{t("nothing")}</p>}
      <ul className="grid gap-x-8 @[640px]:grid-cols-2 @[1000px]:grid-cols-3">{shown.map((place) => (
        <li key={place.url} data-testid="news-place" data-url={place.url} className="flex min-w-0 flex-col gap-2 border-t py-2.5">
          {edit?.url === place.url ? (
            <form onSubmit={(event) => void keep(event)} className="flex flex-col gap-2">
              <Input data-testid="news-edit-name" aria-label={t("name")} value={edit.name} maxLength={80} onChange={(event) => setEdit({ ...edit, name: event.target.value })} className="h-10 text-[15px]" />
              <Input data-testid="news-edit-address" aria-label={t("address")} value={edit.address} maxLength={300} onChange={(event) => setEdit({ ...edit, address: event.target.value })} className="h-10 text-[15px]" />
              <div className="flex flex-wrap gap-2"><Button type="submit" data-testid="news-keep" disabled={busy !== null || !edit.name.trim() || !edit.address.trim()} className="h-10">{busy === place.url && <Loader2 aria-hidden className="animate-spin" />}{t("save")}</Button><Button type="button" variant="outline" disabled={busy !== null} onClick={() => { setEdit(null); setSaid(null) }} className="h-10">{t("cancel")}</Button></div>
            </form>
          ) : (
            <div className="flex min-w-0 items-center gap-3">
              <span className={cn("min-w-0 flex-1", !place.on && "opacity-60")}>
                <b className="block truncate text-[15px] font-semibold">{place.name}</b>
                <a href={place.kind === "telegram" ? `https://${place.address}` : `https://${place.address}/`} target="_blank" rel="noopener noreferrer" className="block truncate text-sm text-muted-foreground underline-offset-4 hover:underline">{place.address}</a>
                {place.on && place.silent && <span data-testid="news-silent" className="block text-sm text-amber-800 dark:text-amber-300">{t("silent")}</span>}
                {place.own && write && <span className="flex gap-4">
                  <button type="button" data-testid="news-edit" aria-label={`${t("edit")}: ${place.name}`} disabled={busy !== null} onClick={() => { setSaid(null); setEdit({ url: place.url, name: place.name, address: place.address, was: place.address }) }} className={WORD}>{t("edit")}</button>
                  <button type="button" data-testid="news-remove" aria-label={`${t("remove")}: ${place.name}`} disabled={busy !== null} onClick={() => void send(place.url, { url: place.url, remove: true }, () => null)} className={WORD}>{t("remove")}</button>
                </span>}
              </span>
              {busy === place.url && <Loader2 aria-label={t("saving")} className="h-4 w-4 animate-spin text-muted-foreground" />}
              <Switch data-testid="news-switch" aria-label={t("read", { name: place.name })} disabled={!write || busy !== null} checked={place.on} onCheckedChange={(on) => void send(place.url, { url: place.url, on }, () => null)} className="h-6 w-11 shrink-0 [&>span]:h-5 [&>span]:w-5 [&>span]:data-[state=checked]:translate-x-5" />
            </div>
          )}
          {answer(place.url)}
        </li>
      ))}</ul>
      {shown.length < found.length && <Button type="button" variant="outline" data-testid="news-all" onClick={() => setAll(true)} className="h-11 w-fit text-[15px]">{t("all", { n: found.length })}</Button>}
      <p className="text-sm leading-relaxed text-muted-foreground">{t("about")}</p>
    </div>
  )
}
