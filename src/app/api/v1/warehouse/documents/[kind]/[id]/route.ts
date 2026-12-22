import { withRlsAuth } from "@/lib/with-rls"
import { documentPatchSchema, isWarehouseKind } from "@/lib/erp/documents"
import { readDocument, writeDocument } from "@/lib/erp/documents-store"
import { listLegalEntities } from "@/lib/erp/legal-entity-store"
import { answer, ok, refuse } from "@/lib/erp/http"
import { rights } from "@/lib/erp/warehouse-rights"

type Ctx = { params: Promise<{ kind: string; id: string }> }

/** A document with its lines and the commands its state offers (ERP card 014). */
export const GET = withRlsAuth<Ctx>("warehouse", "read", (_req, { orgId, role }, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const [document, legalEntities] = await Promise.all([readDocument(orgId, kind, id), listLegalEntities(orgId)])
  const mayWrite = rights(orgId, role).mayWrite
  return ok({ document: { ...document, commands: mayWrite ? document.commands : [] }, legalEntities: legalEntities.map(({ id: entityId, name }) => ({ id: entityId, name })), mayWrite })
}))

/** «Записать» again: if no one wrote it since it was opened. */
export const PATCH = withRlsAuth<Ctx>("warehouse", "write", (req, { orgId, userId }, { params }) => answer(async () => {
  const { kind, id } = await params
  if (!isWarehouseKind(kind)) return refuse("DOCUMENT_KIND_UNKNOWN", 404)
  const parsed = documentPatchSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return refuse("INVALID", 400)
  return ok({ document: await writeDocument(orgId, userId, kind, parsed.data, id) })
}))
