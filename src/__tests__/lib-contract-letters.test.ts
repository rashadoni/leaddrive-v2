/**
 * Letters to the other side of a contract (owner 2026-12-02, mock «Договор после подписи», screen «Письмо
 * контрагенту», «Давай»): the days each letter names, worked out from the contract; what keeps one from going;
 * the words in three languages and the PDF; and «Что сделать сейчас» naming a deadline instead of «Выставить
 * счёт». The parties, the contract and the days are invented.
 */
import { describe, it, expect } from "vitest"
import { crc32, deflateSync } from "node:zlib"
import {
  claimFromDeadline,
  claimFromInvoice,
  letterDates,
  letterNumber,
  letterPlainText,
  letterProblem,
  letterText,
  type LetterContract,
  type LetterParties,
} from "@/lib/clm/contract-letters"
import { generateContractLetterPdf } from "@/lib/clm/contract-letter-pdf"
import { urgentDeadline, type DeadlineRow } from "@/lib/clm/contract-deadlines"
import { nextStepOf } from "@/lib/clm/simple-card"

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`)
const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null

const contract: LetterContract = {
  contractNumber: "XS/2026-0042",
  title: "Xidmət müqaviləsi",
  contractDate: d("2026-10-03"),
  endDate: d("2029-10-02"),
  autoRenew: true,
  autoRenewNoticeDays: 30,
}
const parties: LetterParties = {
  our: { name: "Nümunə MMC", director: "A. Məmmədov" },
  counterparty: { name: "Kaspi Logistika MMC", director: "R. Quliyev" },
}

describe("the days a letter names", () => {
  it("refusal to renew: the contract's last day, and for one that renews by itself the last day to say so", () => {
    const on = letterDates(contract, { kind: "non_renewal", letterDate: d("2029-08-01") })
    expect(day(on.effectiveDate)).toBe("2029-10-02")
    expect(day(on.deadline)).toBe("2029-09-02")
    expect(on.late).toBe(false)
    // the day itself is still in time; the day after is late
    expect(letterDates(contract, { kind: "non_renewal", letterDate: d("2029-09-02") }).late).toBe(false)
    expect(letterDates(contract, { kind: "non_renewal", letterDate: d("2029-09-03") }).late).toBe(true)
    // a contract that ends by itself has no last day to object
    const plain = letterDates({ ...contract, autoRenew: false }, { kind: "non_renewal", letterDate: d("2029-09-30") })
    expect(plain).toMatchObject({ deadline: null, late: false })
  })

  it("termination with notice counts working days; a claim counts calendar days; an agreement starts the 1st of next month", () => {
    // Wednesday 2 December 2026: ten working days skip two weekends
    expect(day(letterDates(contract, { kind: "termination_notice", letterDate: d("2026-12-02") }).effectiveDate)).toBe("2026-12-16")
    expect(day(letterDates(contract, { kind: "termination_notice", letterDate: d("2026-12-02"), days: 3 }).effectiveDate)).toBe("2026-12-07")
    expect(day(letterDates(contract, { kind: "claim", letterDate: d("2026-12-02") }).effectiveDate)).toBe("2026-12-12")
    expect(day(letterDates(contract, { kind: "termination_agreement", letterDate: d("2026-12-02") }).effectiveDate)).toBe("2027-01-01")
    expect(day(letterDates(contract, { kind: "termination_agreement", letterDate: d("2026-12-02"), effectiveDate: d("2027-03-01") }).effectiveDate)).toBe("2027-03-01")
  })
})

describe("what keeps a letter from going", () => {
  const at = d("2026-12-02")
  it("names the problem, else nothing", () => {
    expect(letterProblem({ ...contract, endDate: null }, { kind: "non_renewal", letterDate: at })).toBe("NO_END_DATE")
    expect(letterProblem(contract, { kind: "non_renewal", letterDate: at })).toBeNull()
    expect(letterProblem(contract, { kind: "claim", letterDate: at, claimText: "   " })).toBe("CLAIM_REQUIRED")
    expect(letterProblem(contract, { kind: "claim", letterDate: at, claimText: "x".repeat(3001) })).toBe("CLAIM_TOO_LONG")
    expect(letterProblem(contract, { kind: "claim", letterDate: at, claimText: "Gecikmə", days: 0 })).toBe("DAYS_INVALID")
    expect(letterProblem(contract, { kind: "termination_notice", letterDate: at, days: 366 })).toBe("DAYS_INVALID")
    expect(letterProblem(contract, { kind: "termination_notice", letterDate: at, days: 2.5 })).toBe("DAYS_INVALID")
    expect(letterProblem(contract, { kind: "termination_agreement", letterDate: at, effectiveDate: d("2026-12-01") })).toBe("EFFECTIVE_BEFORE_LETTER")
    // the day after the last day is when it would have ended anyway; later than that is not a termination
    expect(letterProblem(contract, { kind: "termination_agreement", letterDate: at, effectiveDate: d("2029-10-03") })).toBeNull()
    expect(letterProblem(contract, { kind: "termination_agreement", letterDate: at, effectiveDate: d("2029-10-04") })).toBe("EFFECTIVE_AFTER_END")
  })
})

describe("the words", () => {
  it("refusal to renew in Russian: to whom, the number, the subject, the contract and its last day, our signature", () => {
    const text = letterText(contract, parties, { kind: "non_renewal", letterDate: d("2026-12-02") }, 1, "ru")
    expect(text.to).toEqual(["Кому: «Kaspi Logistika MMC»", "Директору: R. Quliyev"])
    expect(text.numberLine).toBe("№ XS/2026-0042-B1 · 02.12.2026")
    expect(text.subject).toBe("Уведомление об отказе от продления договора")
    expect(text.paragraphs[0]).toBe("Уведомляем, что договор № XS/2026-0042 «Xidmət müqaviləsi» от 03.10.2026 не будет продлён и прекращает действие 02.10.2029.")
    expect(text.signer).toEqual(["Nümunə MMC", "Директор ____________ A. Məmmədov"])
    expect(text.agreed).toBeNull()
    // no clause numbers — the CRM does not know them
    expect(letterPlainText(text)).not.toMatch(/п\.\s*\d/)
  })

  it("termination by agreement asks the other side to sign; with notice names the working days; a claim keeps the text", () => {
    const agreement = letterText(contract, parties, { kind: "termination_agreement", letterDate: d("2026-12-02") }, 2, "az")
    expect(agreement.paragraphs[0]).toBe("03.10.2026 tarixli XS/2026-0042 nömrəli «Xidmət müqaviləsi» müqaviləsinə 01.01.2027 tarixindən Tərəflərin razılığı ilə xitam verilməsini təklif edirik.")
    expect(agreement.agreed).toEqual(["Razıyıq:", "Kaspi Logistika MMC", "Direktor ____________ R. Quliyev"])
    const notice = letterText(contract, parties, { kind: "termination_notice", letterDate: d("2026-12-02"), days: 1 }, 3, "ru")
    expect(notice.paragraphs[0]).toContain("через 1 рабочий день после этого уведомления — 03.12.2026")
    expect(letterText(contract, parties, { kind: "termination_notice", letterDate: d("2026-12-02") }, 3, "ru").paragraphs[0]).toContain("через 10 рабочих дней")
    const claim = letterText(contract, parties, { kind: "claim", letterDate: d("2026-12-02"), claimText: "  ERP-yə giriş verilməyib.  " }, 4, "en")
    expect(claim.subject).toBe("Claim")
    expect(claim.paragraphs).toEqual([
      "Under agreement No. XS/2026-0042 «Xidmət müqaviləsi» dated 03.10.2026, we notify you of the following:",
      "ERP-yə giriş verilməyib.",
      "Please remedy this by 12.12.2026 (within 10 days) and confirm it to us in writing.",
    ])
  })

  it("our signer signs under the title «Настройки → Счета» gives them; without one, as the director", () => {
    const titled = { ...parties, our: { ...parties.our, title: "Baş direktor" } }
    const az = letterText(contract, titled, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "az")
    expect(az.signer).toEqual(["Nümunə MMC", "Baş direktor ____________ A. Məmmədov"])
    expect(az.sign).toEqual({ role: "Baş direktor", name: "A. Məmmədov" })
    const en = letterText(contract, parties, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "en")
    expect(en.sign).toEqual({ role: "Director", name: "A. Məmmədov" })
    // nobody named yet: the line is left for a hand
    const nobody = letterText(contract, { ...parties, our: { name: "Nümunə MMC", director: null } }, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "ru")
    expect(nobody.sign).toEqual({ role: "Директор", name: "" })
  })

  it("a counterparty without a director gets no director line; the letter's number is the contract's with B and its own", () => {
    const text = letterText(contract, { ...parties, counterparty: { name: "Kaspi Logistika MMC", director: null } }, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "az")
    expect(text.to).toEqual(["Kimə: «Kaspi Logistika MMC»"])
    // a name with its own quotes is not quoted twice
    expect(letterText(contract, { ...parties, counterparty: { name: "«Kaspi Logistika» MMC", director: null } }, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "ru").to).toEqual(["Кому: «Kaspi Logistika» MMC"])
    expect(letterNumber("XS/2026-0042", 12)).toBe("XS/2026-0042-B12")
  })

  it("a letter to a person names them as they are — «quotes» are for a company's name (2026-12-07)", () => {
    const person = { ...parties, counterparty: { name: "Kənan İsmayılov", director: null, person: true } }
    expect(letterText(contract, person, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "az").to).toEqual(["Kimə: Kənan İsmayılov"])
    expect(letterText(contract, person, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "ru").to).toEqual(["Кому: Kənan İsmayılov"])
    expect(letterText(contract, person, { kind: "claim", letterDate: d("2026-12-02"), claimText: "x" }, 1, "en").to).toEqual(["To: Kənan İsmayılov"])
  })

  it("«Напомнить клиенту» starts the claim with the deadline the other side missed", () => {
    expect(claimFromDeadline(" Müştəri ERP-yə giriş verir ", d("2026-11-28"), "ru")).toBe("Не выполнено обязательство «Müştəri ERP-yə giriş verir» со сроком 28.11.2026.")
    expect(claimFromDeadline("Giriş", d("2026-11-28"), "az")).toBe("28.11.2026 tarixinədək icra edilməli olan «Giriş» öhdəliyi icra olunmayıb.")
  })

  it("«Напомнить клиенту» on an invoice past its day starts the claim with the invoice and that day", () => {
    expect(claimFromInvoice(" 2026-031 ", d("2026-11-28"), "ru")).toBe("Не оплачен счёт № 2026-031 со сроком оплаты 28.11.2026.")
    expect(claimFromInvoice("2026-031", d("2026-11-28"), "az")).toBe("28.11.2026 tarixinədək ödənilməli olan № 2026-031 hesab ödənilməyib.")
    expect(claimFromInvoice("2026-031", d("2026-11-28"), "en")).toBe("Invoice No. 2026-031, due on 28.11.2026, has not been paid.")
  })
})

describe("the PDF", () => {
  it("is a PDF; a long claim takes several pages", () => {
    const text = letterText(contract, parties, { kind: "termination_agreement", letterDate: d("2026-12-02") }, 1, "az")
    const pdf = generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: null })
    expect(Buffer.from(pdf.slice(0, 5)).toString()).toBe("%PDF-")
    const long = letterText(contract, parties, { kind: "claim", letterDate: d("2026-12-02"), claimText: "Xidmət vaxtında göstərilməyib. ".repeat(95) }, 1, "az")
    const many = generateContractLetterPdf({ text: long, ourName: parties.our.name, lang: "az", marks: null })
    expect((Buffer.from(many).toString("latin1").match(/\/Type \/Page\b(?!s)/g) ?? []).length).toBeGreaterThan(1)
  })
  // a 2×2 picture with a transparent pixel — what the settings page makes of a stamp
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGOQsznxnwEEYAwAK7kEQ+qezooAAAAASUVORK5CYII=", "base64")
  const red = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGM4ISf3nwEEYAwAK68EB4dn3+oAAAAASUVORK5CYII=", "base64")
  // each picture with transparency goes in with its soft mask: one mask, one picture on the page
  const images = (pdf: Uint8Array) => (Buffer.from(pdf).toString("latin1").match(/\/SMask \d+ 0 R/g) ?? []).length

  it("by e-mail it carries the signature and the stamp; on paper neither — their place is left for a hand", () => {
    const text = letterText(contract, parties, { kind: "non_renewal", letterDate: d("2026-12-02") }, 1, "az")
    const signature = { bytes: png, type: "png" as const }
    const stamp = { bytes: red, type: "png" as const }
    expect(images(generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: { signature, stamp } }))).toBe(2)
    expect(images(generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: { signature: null, stamp } }))).toBe(1)
    // nothing uploaded: an e-mailed letter goes with the line only
    expect(images(generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: { signature: null, stamp: null } }))).toBe(0)
    expect(images(generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: null }))).toBe(0)
  })

  it("a stamp the size the settings page makes does not make the letter heavy — its pixels are compressed", () => {
    // 900 × 900, the page's largest: a ring on transparent paper
    const side = 900
    const rows: Buffer[] = []
    for (let y = 0; y < side; y++) {
      const row = Buffer.alloc(1 + side * 4)
      for (let x = 0; x < side; x++) {
        const r = Math.hypot(x - side / 2, y - side / 2)
        if (r > 400 && r < 430) row.set([40, 70, 200, 255], 1 + x * 4)
      }
      rows.push(row)
    }
    const chunk = (type: string, data: Buffer) => {
      const body = Buffer.concat([Buffer.from(type), data])
      const frame = Buffer.alloc(8)
      frame.writeUInt32BE(data.length, 0)
      frame.writeUInt32BE(crc32(body), 4)
      return Buffer.concat([frame.subarray(0, 4), body, frame.subarray(4)])
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(side, 0)
    ihdr.writeUInt32BE(side, 4)
    ihdr.set([8, 6, 0, 0, 0], 8)
    const stamp = Buffer.concat([png.subarray(0, 8), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))])
    const text = letterText(contract, parties, { kind: "non_renewal", letterDate: d("2026-12-02") }, 1, "az")
    const paper = generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: null })
    const emailed = generateContractLetterPdf({ text, ourName: parties.our.name, lang: "az", marks: { signature: null, stamp: { bytes: stamp, type: "png" } } })
    // raw, these pixels are 3.2 MB
    expect(emailed.length - paper.length).toBeLessThan(150_000)
  })
})

describe("«Что сделать сейчас» for a contract in force", () => {
  const now = d("2026-12-02")
  const row = (over: Partial<DeadlineRow> & { id: string; party: string }) => ({
    status: "pending",
    dueAt: null,
    repeat: null,
    eventText: null,
    eventAt: null,
    afterEventDays: null,
    afterEventWorkingDays: false,
    remindDaysBefore: 7,
    ...over,
  })

  it("the urgent deadline: overdue before near, the earliest of either; done, waiting and far ones are not urgent", () => {
    const rows = [
      row({ id: "soon", party: "ours", dueAt: "2026-12-05" }),
      row({ id: "late-1", party: "counterparty", dueAt: "2026-11-28" }),
      row({ id: "late-2", party: "ours", dueAt: "2026-11-20" }),
      row({ id: "done", party: "ours", dueAt: "2026-11-01", status: "completed" }),
      row({ id: "waiting", party: "ours", eventText: "İnteqrasiya" }),
    ]
    expect(urgentDeadline(rows, now)).toMatchObject({ row: { id: "late-2" }, state: "overdue", days: -12 })
    expect(urgentDeadline(rows.filter((r) => !r.id.startsWith("late")), now)).toMatchObject({ row: { id: "soon" }, state: "soon", days: 3 })
    expect(urgentDeadline([row({ id: "far", party: "ours", dueAt: "2027-02-01" })], now)).toBeNull()
  })

  const base = { stage: "active" as const, isAdmin: false, canWrite: true, canInvoice: true }
  it("names the deadline instead of «Выставить счёт»: a claim for the other side's overdue one", () => {
    expect(nextStepOf(base)?.actions).toEqual(["create_invoice", "show_documents"])
    expect(nextStepOf({ ...base, deadline: { party: "counterparty", state: "overdue" } })).toEqual({ text: "nextTheirOverdue", why: "nextTheirOverdueWhy", actions: ["remind_client", "show_deadlines"] })
    expect(nextStepOf({ ...base, deadline: { party: "ours", state: "overdue" } })?.actions).toEqual(["show_deadlines"])
    expect(nextStepOf({ ...base, deadline: { party: "ours", state: "soon" } })).toMatchObject({ text: "nextDeadlineSoon", why: "nextOurSoonWhy" })
    // a reader sees the deadline and is offered nothing to write
    expect(nextStepOf({ ...base, canWrite: false, deadline: { party: "counterparty", state: "overdue" } })?.actions).toEqual(["show_deadlines"])
  })

  it("deciding about the auto-renewal comes first, and offers the refusal letter", () => {
    expect(nextStepOf({ ...base, autoRenewDecide: true, deadline: { party: "counterparty", state: "overdue" } })?.actions).toEqual(["keep_auto_renewal", "stop_auto_renewal", "letter_non_renewal"])
  })
})
