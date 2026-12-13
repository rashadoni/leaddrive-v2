import { NextResponse } from "next/server"
import type { CrmCommandError } from "@/lib/crm-commands/errors"
import { ownFieldProblemOf } from "./own-fields-store"

/** A refused own-field save as every route answers it: the screens read `ownField` and say it in the person's language. */
export function ownFieldRefusal(error: CrmCommandError): NextResponse {
  const ownField = ownFieldProblemOf(error)
  return NextResponse.json(
    {
      error: error.status === 403 ? "Forbidden" : error.message,
      message: error.message,
      code: error.code,
      ...(ownField ? { ownField } : {}),
    },
    { status: error.status },
  )
}
