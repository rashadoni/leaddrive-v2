import { withRlsAuth } from "@/lib/with-rls"
import { answer, ok } from "@/lib/erp/http"
import { priceRights } from "@/lib/erp/prices-http"
import { readPriceStory } from "@/lib/erp/prices-store"

type Ctx = { params: Promise<{ id: string }> }

/** «Как менялась цена?» of one item (ERP card 047g, rule B-638). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, auth, { params }) => answer(async () => {
  const may = priceRights(auth)
  return ok({ ...(await readPriceStory(auth.orgId, (await params).id, may.seesCost)), ...may })
}))
