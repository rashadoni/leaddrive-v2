/**
 * «Статьи движения денежных средств» (ERP card 031, rules A-62, A-63): what the money came from and went to. The list
 * comes with the program; a person adds articles of their own. Read by the screen and the server alike.
 */
import { z } from "zod"

/** «Вид движения» of an article, by the program's own words. */
export const CASH_MOVEMENTS = {
  sales: "Məhsulun və malların satışından, işlərin görülməsindən, xidmətlərin göstərilməsindən daxil olma",
  other_in: "Hazırki əməliyyatlar üzrə digər daxil olmalar",
  goods: "Malların, xidmətlərin, xammal və digər dövriyyə aktivlərinin ödənişi",
  wages: "Əmək haqqı",
  profit_tax: "Gəlir vergisi",
  interest: "Borc öhdəlikləri üzrə faizlərin ödənişi",
  other_out: "Hazırki əməliyyat üzrə digər ödəmələr",
  loans_back: "Borcların ödənilməsindən, borc qiymətli kağızlarının satışından əldə olunan gəlir daxil olmalar",
  loans_given: "Borc qiymətli kağızlarının əldə edilməsi, digər şəxslərə borc verilməsi",
  credit_in: "Kreditlərin və borcların alınması",
  credit_out: "Veksellərin və digər borc qiymətli kağızların ödənilməsi (alınması), kreditlərin və borcların qaytarılması",
} as const
export type CashMovement = keyof typeof CASH_MOVEMENTS
export const CASH_MOVEMENT_KEYS = Object.keys(CASH_MOVEMENTS) as CashMovement[]
/** Which way the money of a kind of movement goes; the screen says it by one word. */
export const MOVEMENT_WAY: Record<CashMovement, "in" | "out"> = {
  sales: "in", other_in: "in", loans_back: "in", credit_in: "in", goods: "out", wages: "out", profit_tax: "out", interest: "out", other_out: "out", loans_given: "out", credit_out: "out",
}

/** The 22 that come with the program, in its order; two of them have no kind of movement. */
export const SUPPLIED_CASH_ITEMS = [
  ["customer_refund", "Alıcılara geri dönüş", "other_out"],
  ["customer_payment", "Alıcılardan ödəniş", "sales"],
  ["bank_fees", "Bank xidmətləri xərcləri", "other_out"],
  ["loans_repaid", "Borcların ödənilməsindən daxil olan ödəniş", "loans_back"],
  ["loans_given", "Borcların verilməsi", "loans_given"],
  ["other_income", "Digər gəlirlər", "other_in"],
  ["other_taxes", "Digər vergilər və rüsumlar", "other_out"],
  ["other_expenses", "Digər xərclər", "other_out"],
  ["wages", "Əmək haqqının ödənilməsi", "wages"],
  ["factoring", "Faktoring şirkətindən ödəniş", "sales"],
  ["conversion", "Konvertasiya", ""],
  ["interest", "Kredit və borclar üzrə faizlərin verilməsi", "interest"],
  ["credit_repaid", "Kredit və borclar üzrə ödəniş", "credit_out"],
  ["credit_taken", "Kredit və borcların alınması", "credit_in"],
  ["profit_tax", "Mənfəət vergisi", "profit_tax"],
  ["retail", "Pərakəndə satış gəliri", "sales"],
  ["retail_desk", "Pərakəndə satış gəliri (Əməliyyat kassası)", "sales"],
  ["own_transfer", "Pul vəsaitlərinin daxili hərəkəti", ""],
  ["supplier_refund", "Tədarükçüdən geri dönüş", "other_in"],
  ["supplier_payment", "Tədarükçülərə (podratçılara) ödəniş", "goods"],
  ["accountable_back", "Təhtəlhesab məbləğlərin geri qaytarılması", "other_in"],
  ["accountable_given", "Təhtəlhesab məbləğlərin verilməsi", "goods"],
] as const satisfies readonly (readonly [string, string, CashMovement | ""])[]
export type CashItemKey = (typeof SUPPLIED_CASH_ITEMS)[number][0]

export const CASH_ITEM_NAME_MAX = 150
const fields = { name: z.string().trim().min(1).max(CASH_ITEM_NAME_MAX), movement: z.enum(CASH_MOVEMENT_KEYS as [CashMovement, ...CashMovement[]]).or(z.literal("")).default("") }
export const cashItemSchema = z.object(fields).strict()
export const cashItemPatchSchema = z.object({ ...fields, updatedAt: z.string().min(1) }).strict()
export type CashItemInput = z.infer<typeof cashItemSchema>

export interface CashFlowItem {
  id: string
  /** "" — a person's own; the ones of the program are renamed but not deleted. */
  key: CashItemKey | ""
  name: string
  movement: CashMovement | ""
  used: boolean
  updatedAt: string
}
