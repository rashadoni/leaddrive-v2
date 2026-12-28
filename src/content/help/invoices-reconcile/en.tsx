"use client"

/** Reconciliation with customers — the list, the letter, the difference, the customer's page (English; 2026-12-28). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesReconcileHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You do not know whether customers see the same debt as you do" goal="Check the accounts with everybody and find the difference">
        Open <HelpKey>Invoices</HelpKey> and choose <HelpKey>Statements</HelpKey>. The ring shows how many customers agree. Those who do not stand first below.
      </HelpScenario>

      <HelpSection title="How to send the statement">
        <HelpStep n={1}>
          <p>Choose the period at the top: a year or a quarter. Invoices and payments are in the program already, so the statement writes itself.</p>
          <HelpCallout kind="see" label="What you will see">Each customer&apos;s row says what they owe on the last day of the period.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Send to all</HelpKey>. Untick whoever does not need it and send.</p>
          <HelpCallout kind="see" label="What you will see">The letter goes from your company&apos;s mail with the PDF and a button to answer. For a customer without an e-mail press <HelpKey>Link</HelpKey> and send it yourself, for example by WhatsApp.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Remind</HelpKey> for those who are silent. One customer is written to once a day at most.</p>
          <HelpCallout kind="see" label="What you will see">The row says whether the customer has opened it.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What the customer sees">
        <HelpStep n={1}>
          <p>The customer opens the link without signing up: the debt, the invoices, the payments and two buttons, <HelpKey>Everything is right</HelpKey> and <HelpKey>It does not match</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">On the card of a statement that was sent <HelpKey>What does the customer see?</HelpKey> opens that page.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>When it does not match, they choose why: <HelpKey>Our payment is missing</HelpKey>, <HelpKey>This invoice is not ours</HelpKey> or <HelpKey>Our balance is another</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">You are notified as soon as they answer, and they move to the top of the list.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to find the difference">
        <HelpStep n={1}>
          <p>Press <HelpKey>See the difference</HelpKey>. Three figures stand side by side: <HelpKey>Yours</HelpKey>, <HelpKey>Theirs</HelpKey>, <HelpKey>Difference</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Below are the customer&apos;s words and the payment order they attached.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>When they speak of a payment, the program looks for it in the bank statement. If it says <HelpKey>Found in the bank</HelpKey>, press <HelpKey>Write it on the invoice</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The money pays the oldest invoices, and what is over becomes the customer&apos;s advance. It can be taken back in the Bank.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>When the bank has no such payment, press <HelpKey>Write it myself</HelpKey> or <HelpKey>Answer</HelpKey> the customer.</p>
          <HelpCallout kind="see" label="What you will see">Your answer appears on the customer&apos;s page and goes to them by e-mail.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Once the figures have changed, press <HelpKey>Send a new statement</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The old link opens the new statement too.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="When a signature on paper is needed">
        <HelpStep n={1}>
          <p>Press <HelpKey>PDF</HelpKey> on the card: it has places for the signature and stamp of both sides.</p>
          <HelpCallout kind="see" label="What you will see">An answer by the link is not a signature. When you need a legally binding document, print the PDF and sign it.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Each currency has a statement of its own. Drafts and cancelled invoices are not in it; money the customer paid ahead is.</HelpCallout>
      <HelpCallout kind="security">When the company has “Accounting” on, its debts and its statements are kept there. The list is open to whoever sees invoices; a payment from the bank is written by those who may write in Finance.</HelpCallout>
    </div>
  )
}
