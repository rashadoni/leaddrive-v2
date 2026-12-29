"use client"

/** «Мы платим» (/finance/pay): the list, a new payment, the consent and the payment itself (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBillsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You pay your suppliers" goal="See whom to pay, how much and when, and know whether the money is enough">
        Open <HelpKey>Accounts payable</HelpKey> in the menu. The total you have to pay is at the top, the payments are below it. All supplier bills are in one list.
      </HelpScenario>

      <HelpSection title="Is there enough money">
        <HelpStep n={1}>
          <p>The band <HelpKey>Is there enough money?</HelpKey> shows the money on your accounts, then what is overdue, due this week and next week.</p>
          <HelpCallout kind="see" label="What you'll see">It says until which day the money lasts and how much is missing to pay everything. The money comes from the bank statement: with no statement CRM names no sum.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press any of the bars.</p>
          <HelpCallout kind="see" label="What you'll see">Only the payments counted in it stay in the list. Press it again to see all of them.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to add a payment">
        <HelpStep n={1}>
          <p>Press <HelpKey>New payment</HelpKey>. If you have the bill as a file (PDF or photo), pick it with <HelpKey>Choose a file</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">Da Vinci reads the file and fills the fields in. Compare the fields with a green mark with the document beside them and correct what is wrong.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>With no file, answer three questions: whom, what for and how much, by which day.</p>
          <HelpCallout kind="see" label="What you'll see">What is still missing is written next to the button. For rent or internet switch on <HelpKey>Repeat every month</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Add to the list</HelpKey>. For a large sum the button is called <HelpKey>Send for consent</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see"><HelpKey>Keep as a draft</HelpKey>: the payment is not a debt yet, you can open and complete it later.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Bills that came by e-qaimə">
        <HelpStep n={1}>
          <p>The group <HelpKey>To check</HelpKey> holds suppliers&apos; e-invoices nobody has looked at. Press <HelpKey>Check</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The fields are filled in from the e-invoice. If this purchase is in the list already, CRM says so and offers to tie the e-invoice to that bill, so the debt is not written twice.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The manager's consent">
        <HelpStep n={1}>
          <p>Below the list it says from which sum a consent is needed. An administrator changes it.</p>
          <HelpCallout kind="see" label="What you&apos;ll see">A payment of such a sum waits for the manager&apos;s answer, and the manager is notified. Without a consent no payment is recorded.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>The manager presses <HelpKey>I agree</HelpKey> or <HelpKey>Refuse</HelpKey>. A refusal needs a reason.</p>
          <HelpCallout kind="see" label="What you'll see">Whoever added the payment is notified of the answer. If the sum is raised later, the consent is asked again. Only an administrator can agree to a payment they added themselves.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to pay">
        <HelpStep n={1}>
          <p>Press <HelpKey>Pay</HelpKey> in the row. Copy the supplier&apos;s account number and send the money in your own bank.</p>
          <HelpCallout kind="see" label="What you'll see">CRM does not send money from the bank, it records the payment.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Choose from which account, how much and when you paid, then press <HelpKey>Paid, write it down</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">You can pay in parts: the rest stays in the list. A payment recorded by mistake is taken back by an administrator.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>To pay several, press <HelpKey>Pay this week&apos;s</HelpKey>. <HelpKey>List for the bank</HelpKey> is an Excel file with the account numbers.</p>
          <HelpCallout kind="see" label="What you'll see">Once you upload the bank statement, CRM finds the payment in it and says that the bank confirmed it.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Other views of the list">
        <HelpStep n={1}>
          <p><HelpKey>Suppliers</HelpKey>: whom you owe, how much, and how many days the oldest debt is late.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Every month</HelpKey>: payments that are created by themselves. The switch on the right stops and resumes one.</p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="If Accounting works too">
        <HelpStep n={1}>
          <p>When a bill has been taken into the books, its debt is kept there and its payment is written there. The row says <HelpKey>To be paid in Accounting</HelpKey>, and <HelpKey>Pay in Accounting</HelpKey> on the card opens a payment that is already filled in.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>A payment written there is not to be repeated here: what is left goes down by itself.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>If a bill was paid here first and taken into the books later, its card says how much the books still show as owed.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="security">Payments are seen by those who have Finance open. Administrators, managers and finance staff add them and record payments. Only an administrator deletes a payment or takes a recorded one back. Files are stored encrypted.</HelpCallout>
    </div>
  )
}
