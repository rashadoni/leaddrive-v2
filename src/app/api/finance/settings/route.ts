import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import { loadFinanceSettings } from "@/lib/finance/settings-screen"

/** «Maliyyə parametrləri» (docs/mockups/finance-settings): everything the page shows, read once. It is changed where each thing is kept. */
export const GET = withRlsAuth("finance", "read", async (_req, auth) => NextResponse.json({ data: await loadFinanceSettings(auth) }))
