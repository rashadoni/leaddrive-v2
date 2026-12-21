/**
 * One ready-made contract template (owner 2026-12-05, mock «Договоры: четыре экрана»).
 *
 * GET              — the ready-made text as the template page opens it under «Изменить»: clauses, questions,
 *                    type and term, exactly what a contract is made from. Nothing is written; the organization's
 *                    own wording appears only when the page is saved (POST /api/v1/contract-templates with
 *                    `starterKey`). `variantId` — that wording already exists, and the page opens it instead.
 * PUT { hidden }   — «Скрыть из списка» / «Вернуть в список» for a ready-made template the organization has not
 *                    changed: it is not offered in «Новый договор». The organization's own wording is hidden as
 *                    any template of its own — by `isActive` (PUT /api/v1/contract-templates/[id]) — so this
 *                    refuses once there is one.
 *
 * Auth: contracts:read to open, contracts:write to hide.
 */
import { NextResponse } from "next/server"
import { z } from "zod"
import { logAudit } from "@/lib/prisma"
import { withRlsAuth } from "@/lib/with-rls"
import { starterAsLibraryTemplate, starterByKey } from "@/lib/clm/starter-templates"
import { readStarterState, setStarterHidden } from "@/lib/clm/template-library-store"

type Params = { params: Promise<{ key: string }> }

export const GET = withRlsAuth("contracts", "read", async (_req, { orgId }, { params }: Params) => {
  const starter = starterByKey((await params).key)
  if (!starter) return NextResponse.json({ error: "Template not found" }, { status: 404 })
  try {
    const state = await readStarterState(orgId)
    return NextResponse.json({
      success: true,
      data: {
        starter: { key: starter.key, textLang: starter.lang, ...starterAsLibraryTemplate(starter) },
        variantId: state.wordings.get(starter.key)?.id ?? null,
      },
    })
  } catch (e) {
    console.error("[contract-templates/starters/:key GET]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})

const bodySchema = z.object({ hidden: z.boolean() })

export const PUT = withRlsAuth("contracts", "write", async (req, { orgId, userId }, { params }: Params) => {
  const starter = starterByKey((await params).key)
  if (!starter) return NextResponse.json({ error: "Template not found" }, { status: 404 })
  const parsed = bodySchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  const { hidden } = parsed.data
  try {
    const wording = (await readStarterState(orgId)).wordings.get(starter.key)
    if (wording) {
      return NextResponse.json({ error: "The organization has its own wording of this template", code: "HAS_OWN_WORDING", variantId: wording.id }, { status: 409 })
    }
    const was = await setStarterHidden(orgId, starter.key, hidden)
    if (was !== hidden) {
      logAudit(orgId, "update", "contract_template", `starter:${starter.key}`, starter.name, {
        oldValue: { hidden: was },
        newValue: { hidden },
        ...(userId ? { userId } : {}),
      })
    }
    return NextResponse.json({ success: true, data: { key: starter.key, hidden } })
  } catch (e) {
    console.error("[contract-templates/starters/:key PUT]", e)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
})
