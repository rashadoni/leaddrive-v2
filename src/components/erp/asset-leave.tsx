"use client"

/** «Списать или продать» (ERP card 047h, rules B-648, B-649; the owner's drawing docs/mockups/erp-equipment): why the thing leaves, on what day, and what that changes — said before it is done. */
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { Loader2 } from "lucide-react"
import { assetAddress, BackTo, homeAddress, roundManat, WearBar } from "@/components/erp/asset-parts"
import { CHOICE, chosen, Question } from "@/components/erp/document-steps"
import { manat } from "@/components/erp/payment-parts"
import { erpRequest, useErpProblem } from "@/components/erp/request"
import { BLOCK } from "@/components/erp/work-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { LEAVE_REASONS, standing, wearOfMonth, type LeaveReason } from "@/lib/erp/assets"
import type { AssetCard } from "@/lib/erp/assets-store"
import { cn } from "@/lib/utils"

export function AssetLeavePage({ id }: { id: string }) {
  const t = useTranslations("erpWork.assets")
  const router = useRouter()
  const problemText = useErpProblem()
  const [data, setData] = useState<{ asset: AssetCard; mayWrite: boolean } | null>(null)
  const [reason, setReason] = useState<LeaveReason>("broken")
  const [date, setDate] = useState("")
  const [warehouseId, setWarehouseId] = useState("")
  const [comment, setComment] = useState("")
  const [failed, setFailed] = useState("")
  const [busy, setBusy] = useState(false)
  const [key] = useState(() => crypto.randomUUID())
  useEffect(() => {
    let live = true
    erpRequest<{ asset: AssetCard; mayWrite: boolean }>(`/assets/${encodeURIComponent(id)}`).then((next) => { if (live) setData(next) }).catch((error) => { if (live) setFailed(problemText(error)) })
    return () => { live = false }
  }, [id, problemText])
  if (!data) return <div className="space-y-3 p-4 md:p-6"><BackTo href={homeAddress()}>{t("name")}</BackTo>{failed ? <p className="text-destructive" role="alert">{failed}</p> : <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />}</div>
  const { asset } = data, on = date || asset.today, month = on.slice(0, 7)
  const wear = { cost: asset.cost, opened: asset.opened, starts: asset.starts, left: month, terms: asset.terms.map(({ from, method, percent }) => ({ from, method, percent })) }
  const { worn, left } = standing(wear, month), last = wearOfMonth(wear, month)
  const place = warehouseId || asset.warehouses[0]?.id || ""
  const save = async () => {
    setBusy(true)
    setFailed("")
    try {
      await erpRequest(`/assets/${encodeURIComponent(asset.id)}/leave`, { method: "POST", body: { reason, date: on, key, comment, ...(reason === "sold" ? { warehouseId: place } : {}) } })
      toast.success(t(`reasons.${reason}.done`))
      router.push(assetAddress(asset.id))
    } catch (error) { setFailed(problemText(error)); setBusy(false) }
  }
  return (
    <div className="@container flex-1 space-y-4 p-4 md:p-6" data-testid="asset-leave-page">
      <BackTo href={assetAddress(asset.id)}>{asset.name}</BackTo>
      <div className="grid items-start gap-4 @[62rem]:grid-cols-2">
        <section className={cn(BLOCK, "@container")}>
          <h1 className="mb-4 text-2xl font-extrabold leading-tight sm:text-3xl">{t("leaveTitle")}</h1>
          <span className="grid gap-2 @[30rem]:grid-cols-3" role="group" aria-label={t("leaveTitle")}>
            {LEAVE_REASONS.map((one) => (
              <button key={one} type="button" aria-pressed={reason === one} onClick={() => setReason(one)} className={cn(CHOICE, chosen(reason === one), "flex-col items-start justify-start gap-0.5 px-3.5 py-3")} data-testid={`leave-${one}`}>
                <b className="block font-bold leading-snug">{t(`reasons.${one}.name`)}</b><span className="block text-sm leading-snug text-muted-foreground">{t(`reasons.${one}.text`)}</span>
              </button>
            ))}
          </span>
          <Question second>{t("whenLeft")}</Question>
          <input type="date" value={on} min={asset.takenOn} max={asset.today} onChange={(event) => { if (event.target.value) setDate(event.target.value) }} aria-label={t("whenLeft")} className="h-12 rounded-xl border border-input bg-card px-3 text-base tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="leave-date" />
          {reason === "sold" && asset.warehouses.length > 1 && (
            <><Question second>{t("whichWarehouse")}</Question>
              <select value={place} onChange={(event) => setWarehouseId(event.target.value)} aria-label={t("whichWarehouse")} className="h-12 w-full rounded-xl border border-input bg-card px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="leave-warehouse">{asset.warehouses.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</select></>
          )}
          {reason !== "sold" && <><Question second>{t("comment")}</Question><Input value={comment} maxLength={500} onChange={(event) => setComment(event.target.value)} placeholder={t("commentHint")} aria-label={t("comment")} className="h-12 rounded-xl text-base" data-testid="leave-comment" /></>}
        </section>
        <section className={cn(BLOCK, "space-y-4")} data-testid="leave-effect">
          <h2 className="text-xl font-extrabold leading-tight">{t("whatChanges")}</h2>
          <WearBar cost={asset.cost} worn={worn} left={left} exact />
          <ul className="space-y-2.5">
            {Number(last) > 0 && <Change name={t("lastWear")} text={t("lastWearText")} sum={manat(last)} />}
            <Change name={t("goesOff")} text={t("goesOffText")} sum={manat(asset.cost)} />
            {reason === "sold" ? <Change name={t("toWarehouse")} text={t("toWarehouseText")} sum={manat(left)} testId="leave-stock" /> : <Change name={t("toLoss")} text={t("toLossText")} sum={manat(left)} bad={Number(left) > 0} testId="leave-loss" />}
          </ul>
          {reason === "sold" && <p className="text-muted-foreground" data-testid="leave-sale">{t("saleNext", { sum: roundManat(left) })}</p>}
          {failed && <p className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-destructive" role="alert" data-testid="leave-failed">{failed}</p>}
          {data.mayWrite && !asset.gone && <Button className="min-h-13 w-full text-lg font-bold" disabled={busy || (reason === "sold" && !place)} onClick={() => void save()} data-testid="leave-save">{busy && <Loader2 className="size-5 animate-spin" aria-hidden />}{t(reason === "sold" ? "toSale" : "takeOff")}</Button>}
        </section>
      </div>
    </div>
  )
}

function Change({ name, text, sum, bad = false, testId }: { name: string; text: string; sum: string; bad?: boolean; testId?: string }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 rounded-2xl bg-muted/60 px-4 py-3" data-testid={testId}>
      <b className="font-bold leading-snug">{name}</b><strong className={cn("text-lg font-extrabold tabular-nums", bad && "text-red-700 dark:text-red-300")}>{sum}</strong><span className="col-span-2 text-sm text-muted-foreground">{text}</span>
    </li>
  )
}
