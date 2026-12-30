"use client"

/** One supplier who was asked for prices: what they did, and the one thing to do about it. The request and the tender show the same tile. */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { Check, Copy, Loader2, Mail, MessageCircle, Paperclip, Send, X } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/erp/work-parts"
import { useCardDays } from "@/components/record-card/look"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { InquiryCard, InviteState } from "@/lib/procurement/inquiry/rules"
import { cn } from "@/lib/utils"

type Invite = InquiryCard["invites"][number]
const LOOK: Record<InviteState, string> = {
  answered: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-300",
  declined: "bg-muted text-muted-foreground",
  opened: "bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-200",
  sent: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
  mail_failed: "bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-300",
  by_hand: "bg-amber-100 text-amber-900 dark:bg-amber-500/15 dark:text-amber-300",
}
export const REFUSED = ["TOO_SOON", "EMAIL", "EMAIL_FAILED", "NO_EMAIL", "ANSWERED", "INQUIRY_ENDED", "DUE_PASSED", "DUE_FAR", "ANOTHER_OPEN", "FILE_SIZE", "FILE_TYPE", "TOO_MANY", "SLOW"]
/** What a phone number is to WhatsApp: digits with the code of the country; «050 …» is Azerbaijan's own. */
export const waDigits = (phone: string | null): string | null => {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^00/, "").replace(/^0(?=(10|50|51|55|60|70|77|99)\d{7}$)/, "994")
  return digits.length >= 8 && digits.length <= 15 && !digits.startsWith("0") ? digits : null
}

export function InviteTile({ inquiryId, invite, live, seesPrices, words, onChanged, onWrite }: { inquiryId: string; invite: Invite; /** The asking still runs and this person may write to them. */ live: boolean; seesPrices: boolean; /** What goes to WhatsApp with the link. */ words: (link: string) => string; onChanged: () => void; /** A letter goes by another door than an asking of prices. */ onWrite?: (email?: string) => Promise<unknown> }) {
  const t = useTranslations("procurement.inquiry"), { moment } = useCardDays()
  const [busy, setBusy] = useState(false), [mail, setMail] = useState<string | null>(null)
  const remind = async (email?: string) => {
    setBusy(true)
    if (onWrite) {
      try { await onWrite(email); toast.success(t(email === undefined ? "reminded" : "mailed")); setMail(null) } catch (error) { const code = (error as { code?: string }).code ?? ""; toast.error(t(`refused.${REFUSED.includes(code) ? code : "other"}` as never)) } finally { setBusy(false); onChanged() }
      return
    }
    try {
      const res = await fetch(`/api/v1/procurement/inquiries/${inquiryId}/invites/${invite.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(email === undefined ? {} : { email }) })
      const out = (await res.json().catch(() => ({}))) as { code?: string }
      if (res.ok) { toast.success(t(email === undefined ? "reminded" : "mailed")); setMail(null) }
      else toast.error(t(`refused.${res.status === 403 ? "right" : out.code && REFUSED.includes(out.code) ? out.code : "other"}` as never))
    } catch { toast.error(t("refused.other")) } finally { setBusy(false); onChanged() }
  }
  const copy = async (link: string) => {
    try { await navigator.clipboard.writeText(link); toast.success(t("copied")) } catch { window.prompt(t("copyByHand"), link) }
  }
  const waits = live && !["answered", "declined"].includes(invite.state)
  const digits = waDigits(invite.phone)
  const note = invite.state === "answered" ? [invite.contactName, moment(invite.answeredAt!)].filter(Boolean).join(", ")
    : invite.state === "declined" ? invite.declineReason ?? moment(invite.declinedAt!)
    : invite.state === "opened" ? t("openedAt", { when: moment(invite.openedAt!) })
    : invite.state === "sent" ? invite.email : invite.state === "mail_failed" ? t("mailFailedText", { email: invite.email ?? "" }) : t("byHandText")
  return (
    <li data-testid={`invite-${invite.id}`} data-state={invite.state} className="grid content-start gap-3 rounded-2xl border p-3.5">
      <div className="flex items-start gap-3">
        <Badge name={invite.supplier.name} round />
        <div className="min-w-0 flex-1"><b className="block leading-snug [overflow-wrap:anywhere]">{invite.supplier.name}</b><span className={cn("mt-1 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", LOOK[invite.state])}>{invite.state === "answered" && <Check className="h-3.5 w-3.5" aria-hidden />}{invite.state === "declined" && <X className="h-3.5 w-3.5" aria-hidden />}{invite.state === "answered" && onWrite ? t("stateSaid") : t(`state.${invite.state}`)}</span></div>
      </div>
      {note && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
      {seesPrices && invite.files.map((file) => <a key={file.id} href={`/api/v1/procurement/files/${file.id}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline"><Paperclip className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{file.name}</span></a>)}
      {waits && (mail !== null ? (
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void remind(mail) }}>
          <Input type="email" autoFocus required className="h-11 min-w-0 flex-1 rounded-xl" aria-label={t("email")} placeholder="info@…" value={mail} onChange={(event) => setMail(event.target.value)} />
          <Button type="submit" className="h-11 rounded-xl" disabled={busy} aria-label={t("sendMail")}><Send className="h-4 w-4" /></Button>
        </form>
      ) : (
        <div className="mt-auto grid grid-cols-2 gap-2 [&>*:last-child:nth-child(odd)]:col-span-2">
          {invite.state === "opened" || invite.state === "sent"
            ? <Button variant="outline" className="min-h-11 min-w-0 rounded-xl px-2" disabled={busy} data-testid={`invite-remind-${invite.id}`} onClick={() => (invite.email ? void remind() : setMail(""))}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Mail className="mr-1.5 h-4 w-4" />}{t("remind")}</Button>
            : <Button variant="outline" className="min-h-11 min-w-0 rounded-xl px-2" disabled={busy} data-testid={`invite-mail-${invite.id}`} onClick={() => setMail(invite.email ?? "")}><Mail className="mr-1.5 h-4 w-4" />{t("mail")}</Button>}
          {invite.link && <Button variant="outline" asChild className="min-h-11 min-w-0 rounded-xl px-2"><a href={`https://wa.me/${digits ?? ""}?text=${encodeURIComponent(words(invite.link))}`} target="_blank" rel="noreferrer" data-testid={`invite-whatsapp-${invite.id}`}><MessageCircle className="mr-1.5 h-4 w-4" />WhatsApp</a></Button>}
          {invite.link && <Button variant="ghost" className="min-h-11 min-w-0 rounded-xl px-2" onClick={() => void copy(invite.link!)}><Copy className="mr-1.5 h-4 w-4" />{t("copy")}</Button>}
        </div>
      ))}
    </li>
  )
}
