"use client"

import { useTranslations } from "next-intl"
import { useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

type WhatsAppNumber = { id: string; name: string; number: string | null }
type Data = { numbers: WhatsAppNumber[]; channelConfigId: string | null; onlyFrom: string[]; canEdit: boolean }

/** The number as a person knows it: its name and the phone itself (owner 2026-11-29), or the name alone when Meta's id is all there is. */
const numberLabel = (number: WhatsAppNumber) => (number.number ? `${number.name} (${number.number})` : number.name)

/**
 * One line above the orders (owner 2026-11-28): which WhatsApp number takes orders written or spoken
 * by pharmacies (lib/pharmacy-orders/whatsapp-orders), and — while it is tried — from whom only.
 */
export function WhatsAppOrdersSettings() {
  const t = useTranslations("pharmacyPhoneOrders")
  const [data, setData] = useState<Data | null>(null)
  const [draft, setDraft] = useState<{ channelConfigId: string; onlyFrom: string } | null>(null)
  const [state, setState] = useState<"idle" | "saving" | "invalid" | "failed">("idle")

  useEffect(() => {
    let live = true
    void fetch("/api/v1/pharmacy-orders/whatsapp", { cache: "no-store" }).then(async (response) => {
      if (live && response.ok) setData((await response.json()).data)
    })
    return () => { live = false }
  }, [])

  if (!data || !data.numbers.length) return null
  const on = data.numbers.find((number) => number.id === data.channelConfigId)
  const save = async () => {
    if (!draft) return
    setState("saving")
    const onlyFrom = draft.onlyFrom.split(/[,;\n]/u).map((phone) => phone.trim()).filter(Boolean)
    const response = await fetch("/api/v1/pharmacy-orders/whatsapp", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ channelConfigId: draft.channelConfigId || null, onlyFrom }),
    })
    if (response.ok) {
      const saved = (await response.json()).data as Pick<Data, "channelConfigId" | "onlyFrom">
      setData({ ...data, ...saved })
      setDraft(null)
      setState("idle")
      return
    }
    setState((await response.json().catch(() => ({})))?.error === "invalid_phone" ? "invalid" : "failed")
  }

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="font-medium">{t("chatTitle")}</span>
        {draft === null ? (
          <>
            {on ? (
              <span data-testid="whatsapp-orders-number">{t("chatOn", { channel: numberLabel(on) })} <span className="text-muted-foreground">
                {data.onlyFrom.length ? t("chatOnlyFrom", { phones: data.onlyFrom.join(", ") }) : t("chatEveryone")}</span></span>
            ) : <span className="text-muted-foreground">{t("chatOff")}</span>}
            {data.canEdit ? (
              <Button size="sm" variant="outline" className="ml-auto"
                onClick={() => { setDraft({ channelConfigId: data.channelConfigId ?? "", onlyFrom: data.onlyFrom.join(", ") }); setState("idle") }}>
                {t("chatEdit")}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <select aria-label={t("chatNumber")} className="h-8 rounded-md border border-input bg-background px-2 text-sm"
              value={draft.channelConfigId} onChange={(event) => setDraft({ ...draft, channelConfigId: event.target.value })}>
              <option value="">{t("chatOffOption")}</option>
              {data.numbers.map((number) => <option key={number.id} value={number.id}>{numberLabel(number)}</option>)}
            </select>
            {draft.channelConfigId ? (
              <Input className="h-8 w-full sm:w-[320px]" value={draft.onlyFrom} placeholder={t("chatOnlyFromPlaceholder")}
                aria-label={t("chatOnlyFromLabel")} onChange={(event) => setDraft({ ...draft, onlyFrom: event.target.value })} />
            ) : null}
            <Button size="sm" disabled={state === "saving"} onClick={() => void save()}>{t("save")}</Button>
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>{t("cancel")}</Button>
            {state === "invalid" ? <span className="text-xs text-red-600">{t("noticeInvalid")}</span> : null}
            {state === "failed" ? <span className="text-xs text-red-600">{t("errorGeneric")}</span> : null}
          </>
        )}
      </div>
      {draft !== null || on ? <p className="text-xs text-muted-foreground">{t("chatHint")}</p> : null}
    </div>
  )
}
