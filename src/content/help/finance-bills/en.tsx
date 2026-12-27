"use client"

/** Finance → A/P: a supplier's bill — entered, corrected, paid (2026-12-14). The figures above the list are in "finance-overview". */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceBillsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are an accountant or the owner" goal="Know whom you owe and how much, with the bills themselves at hand">
        Open <HelpKey>Finance</HelpKey> and the <HelpKey>Payables (A/P)</HelpKey> tab. These are the bills your suppliers have sent you.
      </HelpScenario>

      <HelpSection title="Enter a bill">
        <HelpStep n={1}>
          <p>Press <HelpKey>New Bill</HelpKey> and start typing the supplier’s name.</p>
          <HelpCallout kind="see" label="What you will see">A list of your suppliers. If the one you need is not there, create it on the spot. You can also leave the name as typed: the bill is saved without a supplier card.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Enter the number, what the bill is for, the amount, the currency and the bill date. Add the due date if you know it.</p>
          <HelpCallout kind="see" label="What you will see">Whatever is missing is written in red at the field itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Attach a file</HelpKey> and choose the supplier’s bill: PDF, photo, Excel or Word, up to 9 MB each, no more than ten. Then press <HelpKey>Create bill</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The bill appears in the list. The paperclip by its number shows how many files it has.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Fill a bill in from a file">
        <HelpStep n={1}>
          <p>Press <HelpKey>New Bill</HelpKey> and, at the top of the window, choose the supplier's bill with <HelpKey>Choose a file</HelpKey>: a PDF or a photo (JPG, PNG, WEBP). The same window opens from the <HelpKey>Da Vinci</HelpKey> button in the top bar — «Read a supplier's bill from a file».</p>
          <HelpCallout kind="see" label="What you will see">Up to half a minute of «reading», then the fields filled in: supplier, number, amount, currency, date. The file stands beside the fields, to check them against.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Look at the mark beside each field: <HelpKey>from the file</HelpKey> — the value was taken from the file; <HelpKey>not in the file</HelpKey> — the file does not say it, the field is empty; <HelpKey>not readable</HelpKey> — it is in the file but could not be read. Fill in what is empty and correct what is wrong.</p>
          <HelpCallout kind="see" label="What you will see">As soon as you change a field its mark goes: it is yours now.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Save as a draft</HelpKey>. If everything is right, press <HelpKey>Activate</HelpKey> on that line of the list.</p>
          <HelpCallout kind="see" label="What you will see">The bill in the list with the status «Draft», and the file that was read attached to it. A draft is not a debt and is never overdue — only after «Activate».</HelpCallout>
        </HelpStep>
        <HelpCallout kind="security">Da Vinci saves and pays nothing by itself, and never makes up what the file does not say. The reading is paid from the company's AI limit (Settings → AI & spend).</HelpCallout>
      </HelpSection>

      <HelpSection title="Correct a bill">
        <HelpStep n={1}>
          <p>Press <HelpKey>Edit</HelpKey> in the bill’s row, or the number itself.</p>
          <HelpCallout kind="see" label="What you will see">The same window with everything filled in, the files and the payments.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Correct what is wrong and press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The balance and the status are worked out again. The payments stay.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Record a payment">
        <HelpStep n={1}>
          <p>Press <HelpKey>Pay</HelpKey>. The amount is what is left and the day is today; change them if you paid differently.</p>
          <HelpCallout kind="see" label="What you will see">The balance goes down, and the payment appears in Overview and Payments on the day you named.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What the CRM will not let you do">
        <ul className="list-disc space-y-1 pl-5">
          <li>Change the currency of a bill that already has payments.</li>
          <li>Set an amount lower than what has been paid.</li>
          <li>Pay more than is left, or pay a bill a second time: neither with the button nor with a payment order.</li>
          <li>Cancel a bill that has a payment. An administrator takes it off first: <HelpKey>Edit</HelpKey> → «Payments on this bill» → <HelpKey>Take off</HelpKey>.</li>
          <li>Enter a second bill of the same supplier with the same number in the same year. Another supplier may use the same number.</li>
        </ul>
      </HelpSection>

      <HelpCallout kind="security">Bills and their files are seen by people who have access to Finance. The files are stored encrypted. Only an administrator can delete a bill or a file; a bill’s payments and files go with it.</HelpCallout>
    </div>
  )
}
