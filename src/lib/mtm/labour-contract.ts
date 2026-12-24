/**
 * Personnel → «Əmək müqaviləsi»: the labour contract written from the employee's card (owner 2026-12-24, step 4 of
 * docs/module-plans/hr-pay-and-orders.md — «Давай, шаг 4»; the store is labour-contract-store.ts).
 *
 * The company's side comes from «Bizim rekvizitlər», the person's — from their card and personal file, the salary — from
 * «Maaş və keçirilmə»; HR look through it, add terms of their own and both sides sign it by the link. A signed contract is
 * written back to the personal file: its number, date, term and trial are not typed twice.
 *
 * In Azerbaijani like the module's other papers. The words are a sample and name no article of a law — no lawyer has read
 * them, and the screen says so, with a reminder that ƏMAS is filled in by the company itself.
 *
 * Pure — the sheet on the screen, the preview and the server read the same words.
 */
import { paperSum, type ContractFields } from "@/lib/mtm/employee-templates"
import type { InstructionPaper } from "@/lib/mtm/positions"

export interface ContractCompany { name: string; director: string | null; directorTitle: string | null; voen: string | null; address: string | null; phone: string | null; email: string | null }
/** The person as the document writes them. On the screen the FİN and the document's number come masked. */
export interface ContractPerson { name: string; fin: string | null; docKind: "id_card" | "residence_permit" | "passport" | null; docNumber: string | null; docIssuedOn: string | null; docIssuedBy: string | null; address: string | null; phone: string | null }

const BLANK = "______"
const or = (value: string | null | undefined) => value?.trim() || BLANK
const dotted = (value: string | null | undefined) => (value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : BLANK)
const DOCUMENT = { id_card: "şəxsiyyət vəsiqəsi", residence_permit: "yaşayış icazəsi", passport: "pasport" } as const
const sentence = (value: string) => (/[.!?]$/.test(value) ? value : `${value}.`)

/** What of the person's file the contract would leave blank: said beside the sheet, never a reason to refuse. */
export type ContractGap = "voen" | "companyAddress" | "director" | "fin" | "docNumber" | "address"
export function contractGaps(company: ContractCompany, person: ContractPerson): ContractGap[] {
  const gaps: ContractGap[] = []
  if (!company.voen?.trim()) gaps.push("voen")
  if (!company.address?.trim()) gaps.push("companyAddress")
  if (!company.director?.trim()) gaps.push("director")
  if (!person.fin && person.docKind !== "passport") gaps.push("fin")
  if (!person.docNumber) gaps.push("docNumber")
  if (!person.address?.trim()) gaps.push("address")
  return gaps
}

/** The contract as sections with their points — the shape a job description is drawn in (position-paper-pdf.ts). */
export function labourContractText(fields: ContractFields, company: ContractCompany, person: ContractPerson, currency: string): InstructionPaper {
  const f = fields, director = [company.directorTitle || "Direktor", company.director].filter(Boolean).join(" ")
  const place = [f.position ? `«${f.position}»` : BLANK, f.department ? `(${f.department})` : null].filter(Boolean).join(" ")
  const identity = [person.docKind ? DOCUMENT[person.docKind] : "şəxsiyyət sənədi", or(person.docNumber), person.docIssuedOn || person.docIssuedBy ? `verilib: ${[person.docIssuedOn ? dotted(person.docIssuedOn) : null, person.docIssuedBy].filter(Boolean).join(", ")}` : null].filter(Boolean).join(", ")
  const sections: InstructionPaper["sections"] = [
    { heading: "Müqavilənin predmeti", points: [
      `İşəgötürən İşçini ${place} vəzifəsinə işə qəbul edir, İşçi isə bu vəzifə üzrə əmək funksiyasını şəxsən yerinə yetirməyi öhdəsinə götürür.`,
      `İşçi işə ${dotted(f.startDate)} tarixindən başlayır.`,
      f.workplace ? `İş yeri: ${sentence(f.workplace)}` : "İş yeri İşəgötürənin ünvanıdır.",
    ] },
    { heading: "Müqavilənin müddəti", points: [
      f.term === "fixed" ? `Müqavilə müddətli bağlanır və ${dotted(f.endsOn)} tarixinədək qüvvədədir.` : "Müqavilə müddətsiz bağlanır.",
      f.probationMonths ? `Sınaq müddəti işə başlama tarixindən ${f.probationMonths} aydır.` : "İşçi sınaq müddəti olmadan işə qəbul edilir.",
    ] },
    { heading: "İş vaxtı və istirahət", points: [
      `İş vaxtı həftədə ${f.weeklyHours ?? BLANK} saatdır. İşin başlanması və qurtarması, fasilə və istirahət günləri İşəgötürənin iş qrafiki ilə müəyyən edilir.`,
      `İşçiyə hər iş ili üçün ${f.leaveDays ?? BLANK} təqvim günü ödənişli əmək məzuniyyəti verilir.`,
    ] },
    { heading: "Əmək haqqı", points: [
      `İşçinin aylıq əmək haqqı ${paperSum(f.pay, currency)} təşkil edir. Məbləğ vergi və icbari ödənişlər tutulmadan əvvəl göstərilib.`,
      "Əmək haqqı İşəgötürənin müəyyən etdiyi günlərdə ödənilir. Mükafat və əlavələr ayrıca əmrlə müəyyən edilir.",
    ] },
    { heading: "Tərəflərin öhdəlikləri", points: [
      "İşçi əmək funksiyasını vicdanla yerinə yetirir, daxili intizam qaydalarına, əməyin mühafizəsi və təhlükəsizlik tələblərinə əməl edir.",
      "İşçi ona verilmiş əmlakı qoruyur, işdən çıxanda qaytarır, iş zamanı öyrəndiyi məxfi məlumatı yaymır.",
      "İşəgötürən müqavilədə göstərilən işi və əmək şəraitini təmin edir, əmək haqqını vaxtında ödəyir, qanunla nəzərdə tutulan icbari ödənişləri aparır.",
    ] },
    { heading: "Müqavilənin dəyişdirilməsi və ləğvi", points: [
      "Müqavilənin şərtləri tərəflərin yazılı razılığı ilə, əlavə razılaşma imzalanmaqla dəyişdirilir.",
      "Müqavilə Azərbaycan Respublikasının Əmək Məcəlləsində göstərilən əsaslarla və qaydada ləğv edilir.",
      "Tərəflər arasında mübahisələr danışıqlar yolu ilə, razılıq olmadıqda qanunla müəyyən edilmiş qaydada həll edilir.",
    ] },
  ]
  const extra = f.extra.split("\n").map((line) => line.trim()).filter(Boolean)
  if (extra.length) sections.push({ heading: "Əlavə şərtlər", points: extra.map(sentence) })
  sections.push({ heading: "Tərəflər", points: [
    `İşəgötürən: ${[or(company.name), `VÖEN ${or(company.voen)}`, `ünvan: ${or(company.address)}`, company.phone ? `telefon: ${company.phone}` : null, company.email].filter(Boolean).join(", ")}.`,
    `İşçi: ${[or(person.name), person.docKind === "passport" && !person.fin ? null : `FİN ${or(person.fin)}`, identity, `ünvan: ${or(person.address)}`, person.phone ? `telefon: ${person.phone}` : null].filter(Boolean).join(", ")}.`,
    "Müqavilənin bir nüsxəsi İşçiyə verilir, hər iki nüsxə eyni qüvvəyə malikdir.",
  ] })
  return {
    company: "", title: `ƏMƏK MÜQAVİLƏSİ № ${or(f.number)}`, subject: dotted(f.issuedOn), version: "",
    intro: `${or(company.name)} (bundan sonra «İşəgötürən»), ${director} şəxsində, və ${or(person.name)} (bundan sonra «İşçi») bu müqaviləni bağladılar:`,
    sections, approved: `İşəgötürən: ${director}`, acquainted: `İşçi: ${or(person.name)}`,
  }
}

/** How long before the contract was written its first day may lie and still be the salary's first day. */
const PAY_BACK_DAYS = 60
/**
 * Since when the contract's salary is known. For a new employee — from their first day. A contract written again for somebody
 * hired years ago says what they earn now, not what they earned then: the salary counts from the day it was written.
 */
export const payFromOfContract = (startDate: string, writtenOn: string): string => (Date.parse(`${writtenOn}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`) > PAY_BACK_DAYS * 86_400_000 ? writtenOn : startDate)
