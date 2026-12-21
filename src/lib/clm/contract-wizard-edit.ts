/**
 * Editing a contract is the same four steps as making it (owner 2026-12-09: «редактирование не должно открывать окно,
 * оно должно быть полностью редактируемое, такое же как и открывалась, когда создавал договор»; mock «Правка договора
 * и ошибки на месте» — «Давай»).
 *
 * The pencil in the list and «Redaktə et» on the card open «Новый договор» with everything the contract already has:
 * the template, the other side, the number, the days, the money (one amount or the two parts, read back from Əlavə
 * №1's draft), the template's answers. Those answers are kept on the contract from now on (`Contract.wizardAnswers`);
 * a contract made before has them asked once again.
 *
 * Saving builds the text again from the template — a new version, the old one stays in «Versiyalar» — unless the
 * person keeps the text as it is («Hazırkı mətn»). A contract in approval or approved goes back to draft, as any
 * change of its terms does (contract-safety.ts). A signed contract is not edited this way: its terms change by a
 * supplementary agreement, which the card makes. No I/O here — the route and the screen read the same rules.
 */
import { z } from "zod"
import { isSignedContract, needsReapproval } from "@/lib/clm/contract-safety-rules"

/** What the wizard may edit: what is not signed and not closed. A rejected contract stays rejected until reopened. */
export const WIZARD_EDIT_STATUSES = ["draft", "pending_approval", "approved", "rejected"] as const

export type WizardEditRefusal = "SIGNED_USE_AMENDMENT" | "CONTRACT_NOT_EDITABLE"

export function wizardEditRefusal(contract: { status: string; signedAt: Date | string | null }): WizardEditRefusal | null {
  if (isSignedContract(contract)) return "SIGNED_USE_AMENDMENT"
  return (WIZARD_EDIT_STATUSES as readonly string[]).includes(contract.status) ? null : "CONTRACT_NOT_EDITABLE"
}

/** A save of this contract takes it back to draft, to be approved again. */
export const editReturnsToDraft = (contract: { status: string; signedAt: Date | string | null }) => needsReapproval(contract)

const bankSchema = z
  .object({
    bankName: z.string().max(200).nullable().optional(),
    bankCode: z.string().max(40).nullable().optional(),
    bankSwift: z.string().max(40).nullable().optional(),
    bankAccount: z.string().max(60).nullable().optional(),
    bankVoen: z.string().max(40).nullable().optional(),
    bankCorrAccount: z.string().max(60).nullable().optional(),
  })
  .partial()

const answersSchema = z.object({
  v: z.literal(1),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("template"), id: z.string().max(64) }),
    z.object({ kind: z.literal("starter"), key: z.string().max(40) }),
    z.object({ kind: z.literal("keep") }),
  ]),
  typed: z.record(z.string(), z.union([z.string().max(5000), z.number(), z.boolean()])).default({}),
  ourBank: z.string().max(64).nullable().default(null),
  lang: z.enum(["az", "ru", "en"]).default("az"),
  /** The other company as the text names it — the registry's name may not be the card's. Null for a person. */
  counterparty: z
    .object({
      voen: z.string().max(40).nullable(),
      name: z.string().max(200),
      address: z.string().max(500).nullable(),
      director: z.string().max(200).nullable(),
      bank: bankSchema.default({}),
    })
    .nullable()
    .default(null),
})

export type WizardAnswers = z.infer<typeof answersSchema>
export type WizardSource = WizardAnswers["source"]

/** The answers kept on a contract; null — none kept, or not in a form this code reads. */
export function readWizardAnswers(value: unknown): WizardAnswers | null {
  const parsed = answersSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

/** One line of «Nə dəyişəcək»: the raw values, the screen words them in the person's language. */
export type EditChange =
  | { field: "number" | "title" | "notes" | "currency" | "party" | "template"; was: string | null; now: string | null }
  | { field: "date" | "endDate"; was: string | null; now: string | null }
  | { field: "amount"; was: number | null; now: number | null; currency: string }
  | { field: "autoRenew"; was: number | null; now: number | null }
  | { field: "parts"; was: PartsSummary | null; now: PartsSummary | null; currency: string }

export interface PartsSummary {
  /** VAT included. */
  oneTime: number
  /** A month, VAT included. */
  monthly: number
  lines: number
}

export interface EditState {
  number: string
  title: string
  notes: string | null
  date: string | null
  endDate: string | null
  amount: number | null
  currency: string
  /** Who the other side is, by name. */
  party: string | null
  /** Who the other side is, by card: the same company under another name in the text is no change of the party. */
  partyKey: string | null
  /** What the text is made from, by name; null — the text kept as it is. */
  template: string | null
  /** Months it renews for by itself; null — it does not. */
  autoRenew: number | null
  parts: PartsSummary | null
  /** A canonical form of the two parts, to tell a change of a line or a stage that moves no total. */
  partsKey: string | null
}

const sameText = (a: string | null, b: string | null) => (a ?? "").trim() === (b ?? "").trim()
const cents = (n: number | null) => (n === null ? null : Math.round(n * 100))

/** What a save changes, field by field, in the order the screen lists them. */
export function editChanges(before: EditState, after: EditState): EditChange[] {
  const out: EditChange[] = []
  if (!sameText(before.number, after.number)) out.push({ field: "number", was: before.number, now: after.number })
  if (before.partyKey !== after.partyKey) out.push({ field: "party", was: before.party, now: after.party })
  if (after.template !== null && !sameText(before.template, after.template)) out.push({ field: "template", was: before.template, now: after.template })
  if (before.date !== after.date) out.push({ field: "date", was: before.date, now: after.date })
  if (before.endDate !== after.endDate) out.push({ field: "endDate", was: before.endDate, now: after.endDate })
  if (cents(before.amount) !== cents(after.amount)) out.push({ field: "amount", was: before.amount, now: after.amount, currency: after.currency })
  if (before.currency !== after.currency) out.push({ field: "currency", was: before.currency, now: after.currency })
  if (before.autoRenew !== after.autoRenew) out.push({ field: "autoRenew", was: before.autoRenew, now: after.autoRenew })
  if (before.partsKey !== after.partsKey) out.push({ field: "parts", was: before.parts, now: after.parts, currency: after.currency })
  if (!sameText(before.title, after.title)) out.push({ field: "title", was: before.title, now: after.title })
  if (!sameText(before.notes, after.notes)) out.push({ field: "notes", was: before.notes, now: after.notes })
  return out
}

/** A version written by hand after the wizard — the editor, a Word file, an amendment of the text. */
export const WIZARD_VERSION_SOURCES = ["draft", "wizard"] as const

export function textEditedByHand(latestVersionSource: string | null | undefined): boolean {
  return Boolean(latestVersionSource) && !(WIZARD_VERSION_SOURCES as readonly string[]).includes(latestVersionSource!)
}
