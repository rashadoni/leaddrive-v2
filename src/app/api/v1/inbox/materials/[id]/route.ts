import { NextResponse } from "next/server"
import { withInboxSessionWrite } from "@/lib/inbox/route-auth"
import { mayEditMaterials } from "@/lib/inbox/materials/access"
import { deleteMaterial, updateMaterial } from "@/lib/inbox/materials/store"

type Context = { params: Promise<{ id: string }> }

/** One material of «Materiallar»: its words, its file, its place in the library (src/lib/inbox/materials/store). */
export const PATCH = withInboxSessionWrite(async (req, auth, { params }: Context) => {
  if (!mayEditMaterials(auth)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { id } = await params
  const outcome = await updateMaterial(auth.orgId, auth.userId, id, await req.json().catch(() => null))
  if (outcome.ok) return NextResponse.json({ data: outcome.material })
  if (!outcome.error) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ error: "Invalid material", code: "INVALID", ...outcome.error }, { status: 400 })
})

export const DELETE = withInboxSessionWrite(async (_req, auth, { params }: Context) => {
  if (!mayEditMaterials(auth)) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  const { id } = await params
  if (!(await deleteMaterial(auth.orgId, auth.userId, id))) return NextResponse.json({ error: "Not found" }, { status: 404 })
  return NextResponse.json({ data: { id } })
})
