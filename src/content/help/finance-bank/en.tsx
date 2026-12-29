"use client"

/** Finance → Bank: the statement, the questions, came and went, the cash desk (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceBankHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are an accountant or run the business" goal="Know how much is on the accounts and in cash, and stop recording payments by hand">
        Open <HelpKey>Bank</HelpKey> in the menu. You upload a statement from the internet bank: the CRM shows the balance, finds which invoices were paid and asks you about the rest.
      </HelpScenario>

      <HelpSection title="How to upload a statement">
        <HelpStep n={1}>
          <p>If there is no account yet, press <HelpKey>Add an account</HelpKey>: a name, the bank and the currency are enough.</p>
          <HelpCallout kind="see" label="What you will see">The account appears at the top, beside the balances.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Download the statement for the days you need from the internet bank: Excel (.xlsx), CSV, MT940 or a 1C file. PDF will not do.</p>
          <HelpCallout kind="see" label="What you will see">The file is on your computer. The CRM is not connected to the bank itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Upload a statement</HelpKey>, pick the account, then <HelpKey>Choose a file</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">It says how many lines were read and how many are new, and the balance is updated.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>If the CRM sees such a table for the first time it shows the columns. Check what each of them is and press <HelpKey>Correct, read it</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The answer is remembered: it will not ask about this bank’s next statement.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Confirm what the CRM found">
        <HelpStep n={1}>
          <p>Press <HelpKey>Look and confirm</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Each line says which invoice was paid and why the CRM thinks so: the number, the VÖEN, the sum.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Untick what looks wrong and press <HelpKey>Confirm</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The payments are written with the bank’s day and the debts go down. What you unticked becomes a question.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Answer the questions">
        <HelpStep n={1}>
          <p>In <HelpKey>Unclassified transactions</HelpKey> there is one question: what the bank wrote and what the CRM thinks. If it is right, press <HelpKey>Yes, it is</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The payment is written. If the money is less than the invoice, it says in advance how much will still be owed.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>If it is something else, choose beside it: <HelpKey>Bank fee</HelpKey>, <HelpKey>Salaries</HelpKey>, <HelpKey>Taxes</HelpKey>, <HelpKey>To our own account</HelpKey>, or <HelpKey>Another invoice</HelpKey> and <HelpKey>A supplier&apos;s bill</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A transfer between your own accounts is neither income nor expense. When the same movement comes again, the CRM offers your earlier answer.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If you do not know, <HelpKey>I don&apos;t know, later</HelpKey>. If nothing should be written, <HelpKey>Leave this line out</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The next question opens. The one you skipped stays in the list.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="If one transfer paid several invoices">
        <HelpStep n={1}>
          <p>When a customer paid several invoices with one transfer, the CRM ticks them itself. Check them and change the ticks if needed. If the CRM did not offer it, press <HelpKey>Several invoices</HelpKey> beside the question.</p>
          <HelpCallout kind="see" label="What you will see">The coloured bar shows how the money is divided. Under each invoice it says whether it is paid in full or how much stays owed.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>If money is left over, choose what it is: an advance, other income, or money you will return. Then press “Yes, record on 2 documents” (the button names how many).</p>
          <HelpCallout kind="see" label="What you will see">Each invoice gets its own payment on the bank&apos;s day. A mistake? <HelpKey>A mistake, take it all back</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If an advance is left, open the next sent invoice of this customer and press “Use 100.00 ₼ of the advance”.</p>
          <HelpCallout kind="see" label="What you will see">The invoice owes less and nothing changes in the bank: this money had already come. What you sent to a supplier ahead works the same way.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to check the expenses">
        <HelpStep n={1}>
          <p>Open the <HelpKey>Expense check</HelpKey> tab at the top.</p>
          <HelpCallout kind="see" label="What you will see">CRM points at expenses of the last 12 months of statements worth a look: one payment sent twice, a monthly one that got dearer, a sum with no document that leaves every month.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>On each card choose an answer: what you will do, or that the expense is right.</p>
          <HelpCallout kind="see" label="What you will see">The answer is remembered and the card moves down. <HelpKey>Undo</HelpKey> returns it. CRM itself cancels nothing and asks nothing back.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Receipts and payments">
        <HelpStep n={1}>
          <p>Open <HelpKey>Receipts and payments</HelpKey> and pick a month, an account or the cash desk.</p>
          <HelpCallout kind="see" label="What you will see">The three figures at the top are the sum of the list below. Press <HelpKey>Came in</HelpKey> or <HelpKey>Went out</HelpKey> and only that side stays.</HelpCallout>
        </HelpStep>
        <dl className="rounded-md border p-3">
          <HelpDef term="Confirmed by the bank">The money is in the statement and somebody has said what it is.</HelpDef>
          <HelpDef term="Not checked">The money is in the statement and nobody has said what it is yet. It is in the total.</HelpDef>
          <HelpDef term="Not in the statement">The payment was written by hand but the statement of that day does not have it. Check it: the money may not have gone.</HelpDef>
          <HelpDef term="The day is unknown">The invoice is marked paid but the payment itself was never written. It stands on the invoice’s own day.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="The accounts and the cash desk">
        <HelpStep n={1}>
          <p>In <HelpKey>Accounts</HelpKey> press <HelpKey>Count it</HelpKey> beside the cash desk and write how much is in it.</p>
          <HelpCallout kind="see" label="What you will see">The cash desk appears beside the balances. Cash payments written later change it by themselves.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>The files you uploaded are below: <HelpKey>Download</HelpKey> gives the file back.</p>
          <HelpCallout kind="see" label="What you will see">If none of its lines has been answered, the administrator can delete the statement.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to fix a mistake">
        <HelpStep n={1}>
          <p>Right after the answer press <HelpKey>Undo</HelpKey> in the message at the bottom of the screen.</p>
          <HelpCallout kind="see" label="What you will see">The line waits for an answer again and the payment it wrote is removed.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Later the administrator does it: opens the payment in <HelpKey>Receipts and payments</HelpKey> and presses <HelpKey>It is wrong, check again</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">For a payment written by hand the button is called <HelpKey>Take the payment back</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="If Accounting works too">
        <HelpStep n={1}>
          <p>When the books keep an account, its statement is answered only in Accounting, so one movement is never written twice. <HelpKey>Open the statement</HelpKey> takes you there. All the money that came and went is still seen here.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>The <HelpKey>Not in the books</HelpKey> filter shows customers&apos; payments written here that the books do not have, a card payment for example. <HelpKey>Bring in</HelpKey> opens a document that is already filled in.</p>
        </HelpStep>
        <HelpStep n={3}>
          <p>Accounts the books do not keep, a dollar one for example, are checked here as before.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Uploading the same statement again makes no duplicates: the CRM knows the lines it already has.</li>
          <li>If the payment was already written by hand, the CRM ties the bank’s line to it instead of writing it twice.</li>
          <li>When a statement is more than a week old, it says so beside the account.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">The statement is seen by the staff who have Finance. The file is kept encrypted. The questions are answered by those who may record payments.</HelpCallout>
    </div>
  )
}
