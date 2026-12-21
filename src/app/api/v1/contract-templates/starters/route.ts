/**
 * Ready-made contract templates (src/lib/clm/starter-templates.ts) on the templates page.
 *
 * GET ?lang=az|ru|en — the ready-made templates as cards, each with what the organization did to it: `hidden`
 * (not offered in «Новый договор») and `variantId` — the organization's own wording of it, which then stands in
 * its place (src/lib/clm/template-library.ts).
 *
 * Until 2026-12-05 a POST here copied a ready-made template into the library and left the ready-made one beside
 * the copy. «Изменить» replaced it: the page of a ready-made template (GET …/starters/[key]) saves the
 * organization's own wording through POST /api/v1/contract-templates with `starterKey`.
 *
 * Auth: contracts:read.
 */
import { NextResponse } from "next/server"
import { withRlsAuth } from "@/lib/with-rls"
import type { FieldLang } from "@/lib/clm/standard-fields"
import { STARTER_TEMPLATES, starterCard } from "@/lib/clm/starter-templates"
import { readStarterState } from "@/lib/clm/template-library-store"

const langOf = (value: string | null): FieldLang => (value === "ru" || value === "en" ? value : "az")

export const GET = withRlsAuth("contracts", "read", async (req, { orgId }) => {
  const lang = langOf(new URL(req.url).searchParams.get("lang"))
  try {
    const state = await readStarterState(orgId)
    return NextResponse.json({
      success: true,
      data: {
        starters: STARTER_TEMPLATES.map((starter) => ({
          ...starterCard(starter, lang),
          // what the organization's own wording is named until somebody renames it
          textName: starter.name,
          textDescription: starter.descriptions[starter.lang],
          hidden: state.hidden.has(starter.key),
          variantId: state.wordings.get(starter.key)?.id ?? null,
        })),
      },
    })
  } catch (e) {
    console.error("[contract-templates/starters GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
