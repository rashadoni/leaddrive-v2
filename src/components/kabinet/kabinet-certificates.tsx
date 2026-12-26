"use client"

/** «Arayışlar» of «Kabinetim»: the person asks HR for a certificate and takes the ready one (src/lib/mtm/certificates-store.ts). */
import { useState } from "react"
import { useLocale, useTranslations } from "next-intl"
import { formatDate } from "@/lib/format-date"
import { KABINET_API, kabinetCall } from "@/components/kabinet/kabinet-api"
import { dayText, useLoad, Waiting } from "@/components/kabinet/kabinet-sections"
import { useRefusal } from "@/components/kabinet/use-refusal"
import { CERTIFICATE_ADDRESSEE_MAX, CERTIFICATE_KINDS, CERTIFICATE_NOTE_MAX, type CertificateKind } from "@/lib/mtm/certificates"
import type { OwnCertificate } from "@/lib/mtm/certificates-store"

const TONE = { asked: "amber", ready: "green", declined: "red", withdrawn: "grey" } as const

export function CertificatesSection({ onChanged }: { onChanged: () => void }) {
  const t = useTranslations("kabinet"), locale = useLocale(), refusal = useRefusal()
  const [version, setVersion] = useState(0), [load] = useLoad<{ certificates: OwnCertificate[] }>("/certificates", version)
  const [kind, setKind] = useState<CertificateKind>("work"), [addressee, setAddressee] = useState(""), [note, setNote] = useState("")
  const [busy, setBusy] = useState(false), [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null)
  const act = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true); setSaid(null)
    try { await run(); setSaid({ ok: true, text: done }); setVersion((value) => value + 1); onChanged(); return true } catch (error) { setSaid({ ok: false, text: refusal(error) }); return false } finally { setBusy(false) }
  }
  const ask = async (event: React.FormEvent) => {
    event.preventDefault()
    if (await act(() => kabinetCall("/certificates", { method: "POST", body: { kind, addressee, note } }), t("certificates.sent"))) { setAddressee(""); setNote("") }
  }
  const line = (one: OwnCertificate) => one.state === "ready" ? t(one.delivery === "file" ? "certificates.readyOn" : "certificates.readyPaper", { number: one.number ?? "", date: one.issuedOn ? dayText(one.issuedOn, locale) : "" })
    : one.state === "declined" ? t("certificates.declinedWhy", { reason: one.declineReason ?? "" }) : t("certificates.askedOn", { date: formatDate(one.askedAt, locale, { day: "numeric", month: "long" }) })
  return (
    <div className="kb-split">
      <div>
        <h4 className="kb-h">{t("certificates.mine")}</h4>
        <Waiting load={load}>{({ certificates }) => certificates.length === 0 ? <p className="kb-empty">{t("certificates.none")}</p>
          : <ul className="kb-list" data-testid="kabinet-certificates">{certificates.map((one) => (
            <li key={one.id} className="kb-row" data-state={one.state}>
              <div className="kb-row-main"><b>{t(`certificates.kinds.${one.kind}`)}</b>{one.addressee && <small>{t("certificates.forPlace", { place: one.addressee })}</small>}<small>{line(one)}</small></div>
              <div className="kb-row-side">
                {one.state === "ready" && one.delivery === "file"
                  ? <a className="mw-btn mw-btn-main" href={`${KABINET_API}/certificates/${one.id}/file`} data-testid="kabinet-certificate-file">{t("certificates.download")}</a>
                  : <span className="kb-badge" data-tone={TONE[one.state]}>{t(`certificates.state.${one.state}`)}</span>}
                {one.state === "asked" && <button type="button" className="kb-link" disabled={busy} onClick={() => void act(() => kabinetCall(`/certificates/${one.id}`, { method: "DELETE" }), t("certificates.withdrawn"))}>{t("ask.withdraw")}</button>}
              </div>
            </li>))}</ul>}
        </Waiting>
      </div>
      <form className="kb-form kb-card" onSubmit={ask} data-testid="kabinet-certificate-form">
        <h4 className="kb-h">{t("certificates.new")}</h4>
        <label className="kb-field"><span className="kb-label">{t("certificates.which")}</span>
          <select className="kb-input" value={kind} onChange={(event) => setKind(event.target.value as CertificateKind)} data-testid="kabinet-certificate-kind">{CERTIFICATE_KINDS.map((one) => <option key={one} value={one}>{t(`certificates.kinds.${one}`)}</option>)}</select></label>
        <label className="kb-field"><span className="kb-label">{t("certificates.where")}</span>
          <input className="kb-input" maxLength={CERTIFICATE_ADDRESSEE_MAX} placeholder={t("certificates.whereExample")} value={addressee} onChange={(event) => setAddressee(event.target.value)} data-testid="kabinet-certificate-where" /></label>
        <label className="kb-field"><span className="kb-label">{t("certificates.note")}</span>
          <textarea className="kb-input" rows={2} maxLength={CERTIFICATE_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        <button type="submit" className="mw-btn mw-btn-main" disabled={busy} data-testid="kabinet-certificate-ask">{busy ? t("ask.sending") : t("certificates.ask")}</button>
        {said && <p className={said.ok ? "kb-ok" : "kb-error"} role={said.ok ? "status" : "alert"}>{said.text}</p>}
      </form>
    </div>
  )
}
