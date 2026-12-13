/** A kind of request as an administrator sends it: read, checked, its people the organization's own. */
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { effectiveAfter, isReadyKey, READY_TYPES, readFields, readSteps, typeProblems, type After, type TypeProblem } from "@/lib/requests/types"

type Read =
  | { ok: true; data: { name: string | null; fields: Prisma.InputJsonValue; steps: Prisma.InputJsonValue; after: After; remindDaily: boolean; isActive: boolean } }
  | { ok: false; problems: Array<TypeProblem | { code: "STEPS_UNREADABLE" } | { code: "PERSON_NOT_FOUND" }> }

/** `kept`: what the kind prepares now — a page opened before kinds had an outcome does not name it, and saving there must not switch it off. */
export async function readTypeInput(orgId: string, key: string, body: unknown, kept?: string | null): Promise<Read> {
  const raw = (body && typeof body === "object" ? body : {}) as Record<string, unknown>
  const steps = readSteps(raw.steps)
  if (!steps) return { ok: false, problems: [{ code: "STEPS_UNREADABLE" }] }
  const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 80) || null : null
  const fields = readFields(raw.fields)
  const problems = typeProblems({ key, name, fields, steps })
  if (problems.length > 0) return { ok: false, problems }
  const ids = [...new Set(steps.flatMap((step) => step.userIds ?? []))]
  if (ids.length > 0 && (await prisma.user.count({ where: { organizationId: orgId, id: { in: ids }, isActive: true, anonymizedAt: null, role: { not: "reviewer" } } })) !== ids.length) {
    return { ok: false, problems: [{ code: "PERSON_NOT_FOUND" }] }
  }
  return {
    ok: true,
    data: {
      name: isReadyKey(key) ? name : name!,
      fields: fields as unknown as Prisma.InputJsonValue,
      steps: steps as unknown as Prisma.InputJsonValue,
      after: effectiveAfter(raw.after ?? kept ?? (isReadyKey(key) ? READY_TYPES[key].after : "none"), fields),
      remindDaily: raw.remindDaily !== false,
      isActive: raw.isActive !== false,
    },
  }
}
