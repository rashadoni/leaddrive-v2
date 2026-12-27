/** What can be said about a supplier's file before it is sent to be read: the same limits the route keeps. */
import { BILL_FILE_MAX_BYTES } from "@/lib/finance/bills"

export const BILL_READ_ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp"
const IMAGE_MAX_BYTES = 5 * 1024 * 1024

export type BillReadRefusal = "FILE_TYPE" | "FILE_EMPTY" | "FILE_TOO_BIG" | "IMAGE_TOO_BIG"

export function billReadRefusal(file: { name: string; size: number; type?: string }): BillReadRefusal | null {
  if (!/\.(pdf|png|jpe?g|webp)$/iu.test(file.name)) return "FILE_TYPE"
  if (file.size <= 0) return "FILE_EMPTY"
  if (file.size > BILL_FILE_MAX_BYTES) return "FILE_TOO_BIG"
  const pdf = file.type === "application/pdf" || /\.pdf$/iu.test(file.name)
  return !pdf && file.size > IMAGE_MAX_BYTES ? "IMAGE_TOO_BIG" : null
}
