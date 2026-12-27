"use client"

/** A new customer invoice — three questions (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceCreateHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are writing a new invoice" goal="Prepare and send an invoice in a minute">
        <HelpKey>Invoices</HelpKey> → <HelpKey>New invoice</HelpKey>. Three questions on the left, the document on the right: what you write shows on it at once.
      </HelpScenario>

      <HelpSection title="How to fill it in">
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
          <HelpCallout kind="see" label="What you will see">If you write the same invoice every month, switch on <HelpKey>Repeat every month</HelpKey>: from next month a draft appears by itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Check and send</HelpKey>. If it is too early to send, press <HelpKey>Keep as draft</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The invoice is saved and the sending form opens. It goes to the customer only when you send it there.</HelpCallout>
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

      <HelpCallout kind="security">Your company’s details and stamp come from «Invoice Settings».</HelpCallout>
    </div>
  )
}
