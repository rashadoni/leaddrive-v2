"use client"

/** «Kampaniyalar» — receipt campaigns with instant prizes (src/app/(dashboard)/loyalty/campaigns/page.tsx). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyCampaignsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are a marketing manager or run a brand" goal="Run a prize campaign for shoppers who send their receipts">
        Section: <HelpKey>Loyalty</HelpKey> → <HelpKey>Campaigns</HelpKey>. A shopper opens the QR in the store, confirms a number, sends a photo of the receipt and learns at once whether they won.
      </HelpScenario>

      <HelpSection title="Making a campaign">
        <HelpStep n={1}>
          <strong>Name & dates.</strong> Press <HelpKey>New campaign</HelpKey>. There are five steps, and beside them what comes out: here, the shopper’s phone. Write the name, choose how long.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Products.</strong> How many products a receipt needs and which ones count. Add what the receipt prints as well; on the receipt beside the form, try whether the system knows a line.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Prizes.</strong> How many, the chance and the daily limit of each. A hundred boxes beside the form show how many hold a prize. A prize that ran out or reached its limit is not drawn.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Stores.</strong> One QR code for all or each store its own. Here you also say where a winner collects the prize.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Check & start.</strong> Look it over and press <HelpKey>Start the campaign</HelpKey>. Not ready? <HelpKey>Save as a draft</HelpKey>. Then download the QR code from <HelpKey>Overview</HelpKey> and print it.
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
          <strong>Changing the rules.</strong> Press <HelpKey>Edit</HelpKey> beside the campaign’s name. Dates, products and prizes of a running campaign change once another manager or administrator approves the change at the top of the campaign’s page; until then the old rules stay in effect. The name and the stores change at once.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Prices.</strong> The <HelpKey>Prices</HelpKey> tab shows from the receipts where your product is sold and for how much. Find the competitor’s product in the list below and press <HelpKey>A competitor</HelpKey>: its price joins yours. Only receipts sent to this campaign are counted, not the whole market.
        </HelpStep>
        <HelpStep n={5}>
          <strong>A break and the end.</strong> <HelpKey>Pause</HelpKey> is for a while: the campaign goes on later with the same QR code. <HelpKey>Finish</HelpKey> is for good: the page names the day it ended, the QR code takes no receipts and is no longer offered for printing. Prizes already won can still be handed over.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        Add an unfamiliar name from a receipt to the product in <HelpKey>Rules</HelpKey> — the system will accept the next such receipt itself.
      </HelpCallout>
    </div>
  )
}
