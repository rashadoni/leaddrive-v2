import { NextResponse } from "next/server"
import { z } from "zod"
import type { BookingClientWriteResult } from "@/lib/booking/clients"
import { HEARD_FROM } from "@/lib/booking/client-details"
import { ownFieldsInput } from "@/lib/crm-commands/schemas/own-fields"

const STATUS = { CLIENT_EXISTS: 409, CONTACT_LIMIT: 409, NOT_FOUND: 404, FORBIDDEN: 403, INVALID: 400 } as const

/** A client write's result as the screen reads it: the client, or a code it can say in words. */
export function bookingClientResponse(result: BookingClientWriteResult, okStatus: number): NextResponse {
  if (result.ok) return NextResponse.json({ success: true, data: { client: result.client } }, { status: okStatus })
  return NextResponse.json(
    { error: result.code, code: result.code, ...(result.code === "CLIENT_EXISTS" ? { existing: result.existing, visible: result.visible } : {}),
      // Which field it is about, so the form says it there.
      ...("field" in result && result.field ? { field: result.field } : {}), ...("ownField" in result && result.ownField ? { ownField: result.ownField } : {}) },
    { status: STATUS[result.code] },
  )
}

/** What «Новый клиент» and «Изменить» send. Route modules may export only their handlers, so it lives here. */
export const clientBodySchema = z.object({
  name: z.string().trim().min(1).max(200),
  phone: z.string().trim().max(50).nullable().optional(),
  email: z.union([z.string().trim().email().max(200), z.literal("")]).nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
  birthday: z.object({ day: z.number().int(), month: z.number().int(), year: z.number().int().nullable() }).nullable().optional(),
  instagram: z.string().max(200).nullable().optional(),
  heardFrom: z.enum(HEARD_FROM).nullable().optional(),
  preferredHostUserId: z.string().max(64).nullable().optional(),
  customFields: ownFieldsInput.optional(),
})
