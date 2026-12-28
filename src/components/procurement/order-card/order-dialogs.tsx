"use client"

/** The two questions too long for the band: how the order goes to the supplier, and what has arrived. */
import { useEffect, useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatQuantity } from "@/components/procurement/format"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { dueOf, type OrderDetail } from "./model"

const FIELD = "h-11 rounded-xl text-base", BUTTON = "min-h-11 rounded-xl"
export interface Letter { to: string; lang: string; message: string }

/** `send` — the order goes to the supplier, with a letter or without; `email` — only the letter again. */
export function SendDialog({ mode, order, seesPrices, busy, onClose, onSend }: { mode: "send" | "email" | null; order: OrderDetail; seesPrices: boolean; busy: boolean; onClose: () => void; onSend: (letter: Letter | null) => void }) {
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const [byMail, setByMail] = useState(false)
  const [letter, setLetter] = useState<Letter>({ to: "", lang: "az", message: "" })
  useEffect(() => {
    if (!mode) return
    // The PDF carries the prices: without the right to see them there is no letter.
    setByMail(mode === "email" || (seesPrices && Boolean(order.supplier.email)))
    setLetter({ to: order.supplier.email ?? "", lang: ["ru", "en"].includes(locale) ? locale : "az", message: "" })
    // Filled once per opening: a fresh reading of the order must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode])
  const good = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(letter.to.trim())
  return (
    <Dialog open={mode !== null} onOpenChange={(next) => { if (!next && !busy) onClose() }} widthClassName="max-w-[36rem]">
      <DialogHeader><DialogTitle>{mode === "email" ? td("emailAgain") : td("sendTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="space-y-4" data-testid="order-send">
          {mode === "send" && seesPrices && <label className="flex min-h-11 items-center gap-3 font-medium"><input type="checkbox" className="h-5 w-5 accent-primary" data-testid="order-send-mail" checked={byMail} onChange={(event) => setByMail(event.target.checked)} />{td("emailToSupplier")}</label>}
          {byMail ? <>
            <div className="space-y-1.5"><Label htmlFor="po-email-to">{td("emailAddress")}</Label><Input id="po-email-to" type="email" className={FIELD} value={letter.to} maxLength={200} onChange={(event) => setLetter({ ...letter, to: event.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="po-email-lang">{td("emailLanguage")}</Label>
              <select id="po-email-lang" className={`${FIELD} w-full border bg-background px-3`} value={letter.lang} onChange={(event) => setLetter({ ...letter, lang: event.target.value })}><option value="az">Azərbaycan</option><option value="ru">Русский</option><option value="en">English</option></select></div>
            <div className="space-y-1.5"><Label htmlFor="po-email-message">{td("emailMessage")}</Label><Input id="po-email-message" className={FIELD} value={letter.message} maxLength={2000} onChange={(event) => setLetter({ ...letter, message: event.target.value })} /></div>
          </> : <p className="text-muted-foreground">{t("byHand")}</p>}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" className={BUTTON} onClick={onClose} disabled={busy}>{tc("cancel")}</Button>
        <Button type="button" className={BUTTON} data-testid="order-send-yes" disabled={busy || (byMail && !good)} onClick={() => onSend(byMail ? { ...letter, to: letter.to.trim(), message: letter.message.trim() } : null)}>{byMail ? t("sendMail") : t("markSent")}</Button>
      </DialogFooter>
    </Dialog>
  )
}

export function ReceiveDialog({ open, order, busy, onClose, onReceive }: { open: boolean; order: OrderDetail; busy: boolean; onClose: () => void; onReceive: (items: { itemId: string; quantity: number }[]) => void }) {
  const t = useTranslations("procurement.orderCard")
  const td = useTranslations("procurement.orderDetail")
  const tc = useTranslations("procurement.common")
  const locale = useLocale()
  const [came, setCame] = useState<Record<string, string>>({})
  const due = order.items.filter((item) => dueOf(item) > 0)
  const items = due.flatMap((item) => (Number(came[item.id]) > 0 ? [{ itemId: item.id, quantity: Number(came[item.id]) }] : []))
  const over = due.some((item) => Number(came[item.id]) > dueOf(item))
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose() }} widthClassName="max-w-[40rem]">
      <DialogHeader><DialogTitle>{td("receiveTitle")}</DialogTitle></DialogHeader>
      <DialogContent>
        <div className="space-y-3" data-testid="order-receive">
          <Button type="button" variant="outline" className={BUTTON} data-testid="order-receive-all" onClick={() => setCame(Object.fromEntries(due.map((item) => [item.id, String(dueOf(item))])))}>{t("everything")}</Button>
          {due.map((item) => (
            <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3">
              <Label htmlFor={`receive-${item.id}`} className="grid gap-0.5"><span className="[overflow-wrap:anywhere]">{item.name}</span><span className="text-sm font-normal text-muted-foreground">{td("remaining")}: {formatQuantity(dueOf(item), locale)}{item.unit && ` ${item.unit}`}</span></Label>
              <Input id={`receive-${item.id}`} type="number" inputMode="decimal" min="0" max={dueOf(item)} step="any" className={FIELD} aria-invalid={Number(came[item.id]) > dueOf(item) || undefined} value={came[item.id] ?? ""} onChange={(event) => setCame((all) => ({ ...all, [item.id]: event.target.value }))} />
            </div>
          ))}
          {over && <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-400">{t("refused.over")}</p>}
        </div>
      </DialogContent>
      <DialogFooter>
        <Button type="button" variant="outline" className={BUTTON} onClick={onClose} disabled={busy}>{tc("cancel")}</Button>
        <Button type="button" className={BUTTON} data-testid="order-receive-yes" disabled={busy || over || items.length === 0} onClick={() => onReceive(items)}>{td("receive")}</Button>
      </DialogFooter>
    </Dialog>
  )
}
