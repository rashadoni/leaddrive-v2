"use client"

/** «Kampaniyalar» — receipt campaigns with instant prizes (src/app/(dashboard)/loyalty/campaigns/page.tsx). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyCampaignsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are a marketing manager or run a brand" goal="Run a prize campaign for shoppers who send their receipts">
        Section: <HelpKey>Loyalty</HelpKey> → <HelpKey>Campaigns</HelpKey>. A shopper opens the QR in the store, confirms a number, sends a photo of the receipt and learns at once whether they won.
      </HelpScenario>

      <HelpSection title="Set a campaign up">
        <HelpStep n={1}>
          <strong>New campaign.</strong> Press <HelpKey>New campaign</HelpKey>, enter the name, the dates and how many products one receipt needs.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Products.</strong> Enter the product and how it is printed on receipts. The system recognises it by those words.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Prizes.</strong> Count, chance and daily limit. A prize that ran out or reached its daily limit is not drawn.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Stores.</strong> Optional. Each store gets its own QR.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Start.</strong> After <HelpKey>Start</HelpKey> the QR works. Download it in <HelpKey>Overview</HelpKey> and print it.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Every day">
        <HelpStep n={1}>
          <strong>Receipts.</strong> Receipts the system is not sure of wait under <HelpKey>To review</HelpKey>. Open the photo, accept it, or reject it with a reason the shopper will see too.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Handing a prize over.</strong> In <HelpKey>Prizes</HelpKey> type the shopper’s code and press <HelpKey>I handed it over</HelpKey>. A code works once. The till staff can do this as well.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Changing the rules.</strong> Dates, products and prizes of a running campaign change once a second colleague approves the change in <HelpKey>Overview</HelpKey>. The name and the stores change at once.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        Add an unfamiliar name from a receipt to the product in <HelpKey>Rules</HelpKey> — the system will accept the next such receipt itself.
      </HelpCallout>
    </div>
  )
}
