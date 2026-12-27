"use client"

/** Finance → Bank: the statement uploaded, its lines sorted out, a mistake undone (2026-12-15). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBankHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are an accountant or the owner" goal="Know how much money is on the accounts, and stop marking payments by hand">
        Open <HelpKey>Finance</HelpKey> and the <HelpKey>Bank</HelpKey> tab. The statement from your internet bank goes here: the CRM shows the balance of each account and finds which customer invoices and supplier bills are paid.
      </HelpScenario>

      <HelpSection title="Upload a statement">
        <HelpStep n={1}>
          <p>If there are no accounts yet, add one: the name, the bank, the account number (IBAN) and the currency.</p>
          <HelpCallout kind="see" label="What you will see">An account card saying «The balance appears after the first statement».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>In your internet bank, export the statement for the days you need as Excel (.xlsx), CSV, MT940 or the file for 1C. A PDF will not do.</p>
          <HelpCallout kind="see" label="What you will see">The file on your computer.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Upload a statement</HelpKey>, choose the account and the file, then <HelpKey>Read</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A message with how many lines were read and how many are new. The account card shows the balance on the statement’s last day.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>If the CRM did not recognize the columns, it shows the table. Above each column choose what it holds: date, in, out, purpose. Press <HelpKey>Read the statement</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The CRM remembers the answer: the next statement of this bank is read by itself.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Sort out the lines">
        <HelpStep n={1}>
          <p>Open <HelpKey>To sort out</HelpKey>. Under each line the CRM writes what it looks like and why: the number in the purpose, the same VÖEN, the same sum.</p>
          <HelpCallout kind="see" label="What you will see">When the CRM is sure, a «Confirm all» button appears on top.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Yes, that’s it</HelpKey> if the suggestion is right. If not, <HelpKey>Choose a customer invoice</HelpKey> or <HelpKey>Choose a supplier bill</HelpKey> and find the right one.</p>
          <HelpCallout kind="see" label="What you will see">The payment is recorded on the document with the statement’s day. The document becomes paid or partly paid.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Mark a bank fee, salaries, taxes or a transfer between your own accounts with <HelpKey>Other…</HelpKey>. What is not to be counted — <HelpKey>Skip</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The line moves to «Sorted out». A transfer between your own accounts is neither income nor expense.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to check the expenses">
        <HelpStep n={1}>
          <p>Open the <HelpKey>Expense check</HelpKey> tab at the top.</p>
          <HelpCallout kind="see" label="What you will see">CRM points at expenses of the last 12 months of statements worth a look: one payment sent twice, a monthly one that got dearer, a sum with no document that leaves every month.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>On each card choose an answer: what you will do, or that the expense is right.</p>
          <HelpCallout kind="see" label="What you will see">The answer is remembered and the card moves down. <HelpKey>Take back</HelpKey> returns it. CRM itself cancels nothing and asks nothing back.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Correct a mistake">
        <HelpStep n={1}>
          <p>Open <HelpKey>Sorted out</HelpKey> and press <HelpKey>Undo</HelpKey> on the line.</p>
          <HelpCallout kind="see" label="What you will see">The line waits for a decision again. The payment it recorded is taken off the document.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>A statement uploaded by mistake can be deleted in «Uploaded statements» while none of its lines is sorted out.</p>
          <HelpCallout kind="see" label="What you will see">The statement and its lines are gone.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>Uploading the same statement again, or one for overlapping days, makes no duplicates: the CRM knows the lines it has.</li>
          <li>If the payment was recorded by hand already, the CRM offers to link the line to it instead of recording it twice.</li>
          <li>The balance on the Overview is the sum of all accounts in the chosen currency by their latest statements.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">The statement and its file are seen by people with access to Finance. The file is stored encrypted. Lines are sorted out by those who may record payments.</HelpCallout>
    </div>
  )
}
