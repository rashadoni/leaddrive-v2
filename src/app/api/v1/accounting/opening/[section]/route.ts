import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok, refuse } from "@/lib/erp/http"
import { isOpeningSection, openingPressSchema, openingSchema } from "@/lib/erp/opening-balances"
import { pressOpening, readOpening, readOpeningChoice, writeOpening } from "@/lib/erp/opening-balances-store"
import { rightsOf } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ section: string }> }

/** «Ввод остатков» of one section (ERP card 042): the document it has, or the empty one, with what its rows may name. */
export const GET = withRlsAuth<Ctx>("accounting", "read", (req, auth, { params }) => answer(async () => {
  const { section } = await params
  const may = rightsOf(auth)
  if (!may.cost) return refuse("FORBIDDEN", 403)
  const legalEntityId = req.nextUrl.searchParams.get("organization") ?? ""
  if (!isOpeningSection(section) || !legalEntityId || legalEntityId.length > 64) return refuse("INVALID", 400)
  const document = await readOpening(auth.orgId, legalEntityId, section)
  return ok({ document, choice: await readOpeningChoice(auth.orgId, legalEntityId, document.openingOn), mayWrite: may.operations })
}))

/** «Записать» or «Провести»: the rows of the section as the screen has them, if no one wrote them since. */
export const PUT = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { section } = await params
  const parsed = openingSchema.safeParse(await req.json().catch(() => null))
  if (!isOpeningSection(section) || !parsed.success) return refuse("INVALID", 400)
  return ok({ document: await writeOpening(orgId, userId, section, parsed.data) })
}))

/** «Провести», «Отменить проведение», «Пометить на удаление». */
export const POST = withRlsAuth<Ctx>("accounting", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { section } = await params
  const parsed = openingPressSchema.safeParse(await req.json().catch(() => null))
  if (!isOpeningSection(section) || !parsed.success) return refuse("INVALID", 400)
  return ok({ document: await pressOpening(orgId, userId, section, parsed.data) })
}))
