/** What the comparison answers for an invented shop: every kind of question once, two new people, one card with blanks. */
import type { EmasPreview } from "@/lib/mtm/emas-check-store"

const one = (id: string, name: string, over: Partial<EmasPreview["cases"][number]> = {}): EmasPreview["cases"][number] => ({ id, key: id.padEnd(32, "0").replace(/[^a-f0-9]/g, "0"), row: id.startsWith("r") ? Number(id.slice(1)) : null, agentId: id.startsWith("r") ? `card-${id}` : id.slice(1), name, fin: "••••A11", position: "Kassir", unit: "Satış", payCents: 100_000, startedOn: "2024-03-01", group: "same", fills: [], questions: [], ...over }) as EmasPreview["cases"][number]
const ask = (id: string, name: string, questions: EmasPreview["cases"][number]["questions"], over = {}) => one(id, name, { group: "ask", questions, ...over })

export const EMAS_PREVIEW: EmasPreview = {
  fileName: "qüvvədə-olan-müqavilələr.xlsx", error: null, absent: [], unread: { fin: 1, pay: 0, dates: 0 }, seesPay: true, today: "2027-01-02", notes: { doubled: 0, payWaiting: 0, partial: false },
  cases: [
    ...["Aygün Nümunəli", "Samir Örnəkli", "Kənan Sınaqlı", "Nərmin Misallı", "Elçin Nümunəli"].map((name, i) => one(`r${20 + i}`, name)),
    one("r2", "Günel Örnəkli", { fills: ["fin", "ssn", "birthDate"] }),
    one("r3", "Səbuhi Yeniyev", { group: "new", agentId: null, position: "Anbardar", unit: "Anbar", payCents: 90_050 }), one("r4", "Kamran Adaşlı", { group: "new", agentId: null, namesake: true }),
    ask("r5", "Rauf Sınaqlı", [{ kind: "left", leftOn: "2026-12-28" }]),
    ask("am", "Murad Misallı", [{ kind: "missing", hiredOn: "2025-09-01" }]),
    ask("r6", "Lalə Nümunəli", [{ kind: "who", candidates: [{ id: "lale", name: "Lalə Nümunəli", position: "Satıcı", hiredOn: "2026-02-01" }] }], { agentId: null }),
    ask("r7", "Tural Örnəkli", [{ kind: "pay", emas: 120_000, ours: 100_000 }, { kind: "position", emas: "Baş mühasibin müavini", ours: "Mühasib" }]),
    ask("r8", "Aysel Sınaqlı", [{ kind: "leave", emas: 25, ours: 21 }]),
    ask("r9", "Vüsal Misallı", [{ kind: "hired", emas: "2024-03-01", ours: "2024-04-01" }]),
  ],
}
