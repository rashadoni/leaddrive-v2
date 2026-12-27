"use client"

/** The correction of customer invoice (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceEditHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are correcting an invoice" goal="Correct a mistake and keep the rest">
        Open the invoice and press <HelpKey>Edit</HelpKey>. It is the form of a new invoice, filled in.
      </HelpScenario>

      <HelpSection title="What can be changed">
        <HelpStep n={1}>
          <p>«For whom?»: press one of the recent customers or start typing a name.</p>
          <HelpCallout kind="see" label="What you will see">A company that is not there yet can be created right here.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>«What for?»: press a product of the catalogue or write your own with <HelpKey>Blank line</HelpKey>. Correct the quantity and the price.</p>
          <HelpCallout kind="see" label="What you will see">The sum on the right is counted at once. For VAT switch it on under the lines: prices are written without it.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>«To be paid by when?»: choose the number of days or press <HelpKey>Another day</HelpKey>.</p>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The balance is counted again and the payments stay. By the same link the customer sees the corrected invoice.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="More details">
        <HelpStep n={1}>
          <p>Contact, deal, contract, discount, currency, language, signer and note are under <HelpKey>More details</HelpKey>. None of it is required.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>For details or a discount on one line press <HelpKey>Add details or a discount</HelpKey> under it.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">An invoice paid in full is not changed. If you need to, make a new one with <HelpKey>More</HelpKey> → <HelpKey>Make a copy</HelpKey>.</HelpCallout>
    </div>
  )
}
