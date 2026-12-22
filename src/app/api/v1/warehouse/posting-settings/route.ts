import { withRlsAuth } from "@/lib/with-rls"
import { readPostingSettings } from "@/lib/erp/counterparties-store"
import { answer, ok } from "@/lib/erp/http"

/**
 * «Проведение документов» (ERP card 013, rules A-29, A-30): read only. Stock is not written off below what is there,
 * and nothing here switches that on before rule B-314 is seen — there is no way to write it.
 */
export const GET = withRlsAuth("warehouse", "read", (_req, { orgId }) => answer(async () => ok({ settings: await readPostingSettings(orgId) })))
