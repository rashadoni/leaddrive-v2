import type { LeaveOrderFacts } from "@/lib/mtm/leave-contract"

/** What the paper says, for the PDF and for the sheet on the screen alike (leave-orders.tsx). In
 * Azerbaijani whatever the reader's language: it is a document of an Azerbaijani company. A sample —
 * no lawyer or accountant has read it, and the screen says so. */
export type LeaveOrderPaper = { number: string | null; issuedOn: string; from: string; to: string; returnDate: string; days: number; workYear: { from: string; to: string }; facts: LeaveOrderFacts; voided?: boolean }
const dotted = (value: string) => value ? `${value.slice(8)}.${value.slice(5, 7)}.${value.slice(0, 4)}` : "______"
const or = (value: string | null | undefined) => value?.trim() || "______"

export function leaveOrderText(paper: LeaveOrderPaper, draft = !paper.number) {
  const { facts } = paper
  return {
    company: or(facts.company),
    title: paper.number ? `ƏMR № ${paper.number}` : "ƏMR",
    date: `${draft ? "layihə · " : ""}${dotted(paper.issuedOn)}${paper.voided ? " · LƏĞV EDİLİB" : ""}`,
    subject: "Əmək məzuniyyətinin verilməsi haqqında",
    basis: "Əməkdaşın ərizəsi əsasında və Azərbaycan Respublikası Əmək Məcəlləsinin 138-ci maddəsinə uyğun olaraq əmək məzuniyyəti verilsin:",
    rows: [
      ["Əməkdaş", or(facts.employee)],
      ["Vəzifə, şöbə", [facts.position, facts.department].filter(Boolean).join(", ") || "______"],
      ["Məzuniyyətin növü", "Əsas əmək məzuniyyəti"],
      ["İş ili", `${dotted(paper.workYear.from)} – ${dotted(paper.workYear.to)}`],
      ["Müddət", `${String(paper.days).replace(".", ",")} təqvim günü`],
      ["Başlayır – bitir", `${dotted(paper.from)} – ${dotted(paper.to)}`],
      ["İşə çıxır", dotted(paper.returnDate)],
    ] as Array<[string, string]>,
    payment: "Mühasibat məzuniyyət haqqını hesablayıb ödəsin.",
    director: [facts.directorTitle || "Direktor", facts.director].filter(Boolean).join(" "),
    acquainted: `${or(facts.employee)}, əmrlə tanış oldum`,
  }
}
