/**
 * GET /api/v1/settings/setup-helper — «Помощник настройки» (owner 2026-12-21, mock `docs/mockups/menu-setup-davinci`).
 *
 * The steps the organization's modules call for and which of them are done — read from where the settings keep each
 * thing (src/lib/setup-helper-store.ts). Nothing is written here: a step saves through the settings' own routes.
 *
 * Auth: settings:write — the helper is offered to whoever may change the settings, and to nobody else (the screens do
 * not ask for it on behalf of anyone else). `available: false` — the organization has nothing the helper sets up.
 */
import { NextResponse } from "next/server"
import { loadSetupHelper } from "@/lib/setup-helper-store"
import { withRlsAuth } from "@/lib/with-rls"

export const GET = withRlsAuth("settings", "write", async (_req, { orgId }) => {
  const helper = await loadSetupHelper(orgId)
  return NextResponse.json({ data: helper ? { available: true, ...helper } : { available: false } })
})
