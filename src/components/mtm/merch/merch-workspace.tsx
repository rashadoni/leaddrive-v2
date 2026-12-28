"use client"

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Settings2 } from "lucide-react"
import { useTranslations } from "next-intl"
import { Button } from "@/components/ui/button"
import { mtmChipClass } from "@/components/mtm/calm-classes"
import { MtmPageHeader } from "@/components/mtm/page-header"
import { ArtGround, PackArt, StandArt, VinylArt } from "@/components/mtm/merch/merch-art"
import { merchRequest, type MerchBoard } from "@/components/mtm/merch/merch-client"
import { SettingsView } from "@/components/mtm/merch/settings-view"
import { StandsView } from "@/components/mtm/merch/stands-view"
import { StockView } from "@/components/mtm/merch/stock-view"
import { VinylView } from "@/components/mtm/merch/vinyl-view"
import { MERCH_PARTS, isStandProblem, runOut, vinylTotals, type MerchPart } from "@/lib/mtm/merch/model"
import { cn } from "@/lib/utils"

type Tab = MerchPart | "settings"

/** «Merçendayzinq»: three live tiles, the list of the pressed one below, and what is checked at all. */
export function MerchWorkspace() {
  const t = useTranslations("mtmMerch")
  const router = useRouter()
  const query = useSearchParams()
  const [board, setBoard] = useState<MerchBoard | null>(null)
  const [failed, setFailed] = useState(false)
  const reads = useRef(0)
  const load = useCallback(async () => {
    const read = ++reads.current
    const answer = await merchRequest<MerchBoard>("")
    // A slower, older answer does not overwrite a newer one.
    if (read !== reads.current) return
    setFailed(!answer.ok)
    if (answer.ok) setBoard(answer.data)
  }, [])
  useEffect(() => { void load() }, [load])

  const parts = board ? MERCH_PARTS.filter((part) => board.levels[part] !== "off") : []
  const asked = query.get("tab")
  const tab: Tab = asked === "settings" || (board && !parts.length) ? "settings" : parts.find((part) => part === asked) ?? parts[0] ?? "stock"
  const open = (next: Tab) => router.push(`/mtm/merchandising?tab=${next}`, { scroll: false })

  if (!board) {
    return (
      <div className="space-y-5">
        <MtmPageHeader title={t("title")} help="mtm-merchandising" />
        {failed ? <div className="rounded-2xl border border-border bg-card p-6 text-sm"><p>{t("loadFailed")}</p><Button variant="outline" className="mt-3" onClick={() => void load()}>{t("retry")}</Button></div>
          : <div className="h-72 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" aria-busy="true" />}
      </div>
    )
  }

  const out = runOut(board.products, board.stock)
  const problems = board.stands.filter(isStandProblem).length
  const vinyls = vinylTotals(board.vinyls)
  const shown = out.length ? out.slice(0, 4).map((product) => ({ id: product.id, zero: true })) : board.products.slice(0, 4).map((product) => ({ id: product.id, zero: false }))
  const tiles: Record<MerchPart, { figure: string; words: string; art: ReactNode }> = {
    stock: {
      figure: String(board.stock.length ? out.length : board.products.length),
      words: board.stock.length ? t("tile.out", { count: out.length }) : t("tile.products", { count: board.products.length }),
      art: <span className="relative flex h-full items-end justify-center gap-4"><ArtGround kind="stock" />{(shown.length ? shown : [0, 1, 2, 3].map((id) => ({ id: String(id), zero: false }))).map((product, index) => <span key={product.id} className="relative"><PackArt index={index} className="h-24 w-12" />{product.zero ? <b className="absolute -right-2 top-1 grid h-7 min-w-7 place-items-center rounded-full bg-red-700 text-sm text-white">0</b> : null}</span>)}</span>,
    },
    stands: {
      figure: String(problems || board.stands.length),
      words: problems ? t("tile.standProblems", { count: problems }) : t("tile.stands", { count: board.stands.length }),
      art: <span className="relative flex h-full items-end justify-center gap-2"><ArtGround kind="stands" />{(problems ? ["OK", "BROKEN", "MISSING"] as const : ["OK", "OK"] as const).map((state, index) => <StandArt key={index} state={state} className="relative h-28 w-16" />)}</span>,
    },
    vinyl: {
      figure: String(vinyls.total),
      words: vinyls.REPLACE ? t("tile.vinylReplace", { count: vinyls.REPLACE }) : t("tile.vinyls", { count: vinyls.total }),
      art: <VinylArt condition={vinyls.REPLACE ? "WORN" : "GOOD"} className="h-full w-full" />,
    },
  }

  return (
    <div className="space-y-5">
      <MtmPageHeader title={t("title")} description={t("about")} help="mtm-merchandising" actions={<Button variant="outline" className={mtmChipClass(tab === "settings", "text-foreground")} aria-pressed={tab === "settings"} onClick={() => open("settings")}><Settings2 aria-hidden="true" />{t("tabs.settings")}</Button>} />
      {parts.length ? (
        <div role="tablist" aria-label={t("title")} className={cn("grid gap-3", parts.length > 1 && "sm:grid-cols-2", parts.length > 2 && "lg:grid-cols-3")}>
          {parts.map((part) => (
            <button key={part} type="button" role="tab" aria-selected={tab === part} onClick={() => open(part)} className={cn("overflow-hidden rounded-2xl border-2 bg-card text-left transition-colors", tab === part ? "border-primary" : "border-border hover:border-foreground/40")}>
              <span className="block h-28 overflow-hidden">{tiles[part].art}</span>
              <span className="block px-4 py-3"><span className="block font-bold">{t(`tabs.${part}`)}</span><span className="flex items-baseline gap-2"><strong className="text-3xl font-extrabold tabular-nums tracking-tight">{tiles[part].figure}</strong><span className="text-sm text-muted-foreground">{tiles[part].words}</span></span></span>
            </button>
          ))}
        </div>
      ) : null}
      {tab === "stock" && !board.products.length ? (
        <section className="rounded-2xl border border-border bg-card p-8 text-center">
          <h2 className="text-lg font-bold">{t("start.title")}</h2>
          <p className="mx-auto mt-1 max-w-lg text-sm text-muted-foreground">{t("start.text")}</p>
          {board.mayManage ? <Button className="mt-4" onClick={() => open("settings")}>{t("start.button")}</Button> : <p className="mt-3 text-sm">{t("start.askAdmin")}</p>}
        </section>
      ) : null}
      {tab === "stock" && board.products.length ? <StockView board={board} /> : null}
      {tab === "stands" ? <StandsView board={board} onChanged={load} /> : null}
      {tab === "vinyl" ? <VinylView board={board} /> : null}
      {tab === "settings" ? <SettingsView board={board} onChanged={load} /> : null}
    </div>
  )
}
