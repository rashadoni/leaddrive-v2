"use client"

/** «Maaşım» of «Kabinetim»: the person's own approved payslips, the newest first, in the same words HR sees (src/lib/mtm/payroll-store.ts). */
import { useState } from "react"
import { useTranslations } from "next-intl"
import { KABINET_API } from "@/components/kabinet/kabinet-api"
import { useLoad, Waiting } from "@/components/kabinet/kabinet-sections"
import { usePayslipWords } from "@/components/mtm/payslip-words"
import type { PayrollSection } from "@/lib/mtm/payroll"
import type { OwnPayslip } from "@/lib/mtm/payroll-store"

const PARTS: ReadonlyArray<{ title: "paid" | "withheld" | "given" | "adjust"; sections: readonly PayrollSection[]; sign: string }> = [
  { title: "paid", sections: ["paid"], sign: "" }, { title: "withheld", sections: ["withheld", "held"], sign: "−" }, { title: "given", sections: ["given"], sign: "−" }, { title: "adjust", sections: ["adjust"], sign: "+" },
]

export function PaySection() {
  const t = useTranslations("kabinet"), p = useTranslations("payslip"), words = usePayslipWords()
  const [load] = useLoad<{ slips: OwnPayslip[] }>("/pay", 0), [month, setMonth] = useState<string | null>(null)
  return <Waiting load={load}>{({ slips }) => {
    const slip = slips.find((one) => one.month === month) ?? slips[0]
    if (!slip) return <p className="kb-empty" data-testid="kabinet-pay-none">{t("pay.none")}</p>
    return <div className="kb-split" data-testid="kabinet-pay">
      <div>
        <div className="kb-pay-sum"><span>{t("pay.gets", { month: words.monthYear(slip.month), date: words.day(slip.paidOn) })}</span><b data-testid="kabinet-pay-sum">{words.money(slip.result.pay, slip.currency)}</b></div>
        {PARTS.map((part) => { const lines = slip.result.lines.filter((one) => part.sections.includes(one.section)); return lines.length ? <section key={part.title} className="kb-pay-part"><h4 className="kb-h">{p(part.title)}</h4>
          <ul className="kb-list">{lines.map((line) => { const how = words.how(line, slip.currency); return <li key={line.key} className="kb-row" data-testid="kabinet-pay-line"><div className="kb-row-main"><b>{words.name(line)}</b>{how && <small style={{ whiteSpace: "pre-line" }}>{how}</small>}</div><span className="kb-num kb-pay-num">{line.cents < 0 ? "−" : part.sign}{words.sum(Math.abs(line.cents))}</span></li> })}</ul></section> : null })}
        <p className="kb-note">{t("pay.question")}</p>
      </div>
      <div className="kb-card">
        <a className="mw-btn mw-btn-main kb-wide" href={`${KABINET_API}/pay/file?month=${slip.month}`} data-testid="kabinet-pay-file">{t("pay.file")}</a>
        {slips.length > 1 && <><h4 className="kb-h">{t("pay.months")}</h4><ul className="kb-list kb-pay-months">{slips.map((one) => <li key={one.month}><button type="button" className="kb-row kb-sec" aria-pressed={one.month === slip.month} data-state={one.month === slip.month ? "turn" : undefined} onClick={() => setMonth(one.month)}><span className="kb-row-main"><b>{words.monthYear(one.month)}</b></span></button></li>)}</ul></>}
      </div>
    </div>
  }}</Waiting>
}
