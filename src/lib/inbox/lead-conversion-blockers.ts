import { extractPhoneNumber } from "@/lib/inbox/customer-phone"

/**
 * Why «Create and assign» in the inbox's lead dialog cannot be pressed yet (owner, 2026-12-06:
 * «кнопка не активна и при наведении не пишет, по какой причине»). The button was switched off by
 * five conditions and named none of them.
 *
 * One list for the button, the line beside it and the hint under the cursor, in the order the form
 * is read. The phone is judged by the server's own rule (`extractPhoneNumber`), not by a looser
 * count of digits: a number the dialog let through and the route then refused came back as an
 * English «A valid phone number is required».
 */
export type LeadConversionBlocker = "name" | "phone" | "phoneInvalid" | "assignee" | "nobody"

export function leadConversionBlockers(input: {
  contactName: string
  phone: string
  assigneeId: string
  /** How many people the dialog offers the lead to. */
  offered: number
}): LeadConversionBlocker[] {
  const blockers: LeadConversionBlocker[] = []
  if (!input.contactName.trim()) blockers.push("name")
  if (!input.phone.trim()) blockers.push("phone")
  else if (extractPhoneNumber(input.phone) === null) blockers.push("phoneInvalid")
  if (!input.assigneeId) blockers.push(input.offered > 0 ? "assignee" : "nobody")
  return blockers
}
