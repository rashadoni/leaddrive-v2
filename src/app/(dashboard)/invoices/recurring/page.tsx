import { redirect } from "next/navigation"

/**
 * The list of invoices that write themselves is a view of «Счета» since 2026-12-28 (docs/mockups/invoice-monthly). Links
 * made before — of notices, lessons and bookmarks, «?new=1» and «?edit=<id>» among them — lead where the same is done now.
 */
export default async function RecurringInvoicesPage({ searchParams }: { searchParams: Promise<{ new?: string; edit?: string }> }) {
  const asked = await searchParams
  if (asked.edit) redirect(`/invoices/recurring/${encodeURIComponent(asked.edit)}/edit`)
  redirect(asked.new ? "/invoices/recurring/new" : "/invoices?view=monthly")
}
