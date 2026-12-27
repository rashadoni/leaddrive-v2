"use client"

/** Customer invoices — the list, who owes, what repeats every month (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You invoice your customers" goal="See who owes how much and get paid on time">
        Open <HelpKey>Invoices</HelpKey>. What the customers owe stands on top, the list of invoices under it.
      </HelpScenario>

      <HelpSection title="How to read the debt">
        <HelpStep n={1}>
          <p>The dark band shows the whole debt and how much of it is late. Another currency is written apart and never added.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press a column: not due yet, 1–30, 31–60 or over 60 days.</p>
          <HelpCallout kind="see" label="What you will see">Only the invoices that column counts stay in the list. Press it again to bring them all back.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to remind of a late payment">
        <HelpStep n={1}>
          <p>Press <HelpKey>Remind the late ones</HelpKey>, check the list and press <HelpKey>Send</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">One letter an invoice: what is left, the link and the PDF. A customer without an e-mail stands unticked. Those reminded today are not offered again.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>To write to one, press <HelpKey>Remind</HelpKey> in its row. You can change the text or choose WhatsApp.</p>
          <HelpCallout kind="see" label="What you will see">WhatsApp opens with the text ready, and you send it there.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="When the money comes">
        <HelpStep n={1}>
          <p>Press <HelpKey>Paid</HelpKey> in the row. The sum is what is left and the day is today; change them if it was paid otherwise and press <HelpKey>Record the payment</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">An invoice paid in full moves to «Paid», one paid in part stays with its balance. An administrator can take a mistake back with <HelpKey>Undo</HelpKey> in the message.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The other views">
        <HelpStep n={1}>
          <p><HelpKey>Customers</HelpKey>: who owes and how old the oldest debt is. <HelpKey>Invoices</HelpKey> opens that customer’s invoices.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Every month</HelpKey>: invoices made by themselves. The switch stops and starts one, <HelpKey>Change</HelpKey> opens its terms.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Figures</HelpKey> shows the charts, <HelpKey>Excel</HelpKey> gives the chosen invoices as a file.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Invoices are seen by whoever has «Finance». Writing, reminding and recording payments is for an administrator, a manager and finance.</HelpCallout>
    </div>
  )
}
