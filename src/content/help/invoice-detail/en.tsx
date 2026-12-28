"use client"

/** One customer invoice (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You opened one invoice" goal="Know where the invoice stands and take the next step">
        Press the customer’s name in the list. The dark band shows how the invoice stands, one main button and what is left.
      </HelpScenario>

      <HelpSection title="The way of an invoice">
        <HelpStep n={1}>
          <p>Look at the four steps under the band: draft, sent, opened, paid.</p>
          <HelpCallout kind="see" label="What you will see">«Opened» is written by itself when the customer first opens the link. Your own look does not count.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Send it to the customer">
        <HelpStep n={1}>
          <p>In a draft press <HelpKey>Send</HelpKey> and choose a letter or WhatsApp.</p>
          <HelpCallout kind="see" label="What you will see">The link and the PDF go with the letter. If you gave it yourself, press <HelpKey>Mark it as sent</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Let the CRM remind by itself">
        <HelpStep n={1}>
          <p>Switch on <HelpKey>The CRM reminds by itself</HelpKey>. <HelpKey>Change the days</HelpKey> changes when.</p>
          <HelpCallout kind="see" label="What you will see">One reminder goes on each of those days, between 9 and 18: in WhatsApp where it is on, otherwise a letter. It stops once the invoice is paid. Until you switch it on, only you write to the customer.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>If the customer answered in WhatsApp, press <HelpKey>In 3 days</HelpKey>, <HelpKey>In a week</HelpKey> or <HelpKey>Do not write again</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Their words stand at the top of the page. Until you choose, the CRM does not write about this invoice.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Correct a mistake">
        <HelpStep n={1}>
          <p>If a line or a sum is wrong, press <HelpKey>Edit</HelpKey>. If a payment is wrong, an administrator presses <HelpKey>Take back</HelpKey> in «Payments».</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>If the invoice is not needed, press <HelpKey>More</HelpKey> → <HelpKey>Cancel the invoice</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">It leaves the debt, stays in the list and can be restored. An invoice with a payment is not cancelled.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">The PDF with the stamp is under <HelpKey>PDF</HelpKey>; without it, a copy and the acceptance act are under <HelpKey>More</HelpKey>.</HelpCallout>
    </div>
  )
}
