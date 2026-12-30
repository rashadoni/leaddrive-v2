"use client"

/** Finance → E-qaimə: bringing the invoices in, answering, writing to payments, checks, purchases (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceEQaimeHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are an accountant or a business owner" goal="See the electronic invoices beside your payments and stop retyping them">
        Open <HelpKey>E-qaimə</HelpKey> in the menu. The invoices of the e-Taxes portal stand here by what there is to do: which waits for your answer, which is not in payments yet, what is paid.
      </HelpScenario>

      <HelpSection title="How to bring the invoices in">
        <HelpStep n={1}>
          <p>The first time press <HelpKey>Install the extension</HelpKey> and follow the four steps. It is done on a computer, in Google Chrome. Do not delete the unpacked folder later: the extension runs from it. Leave “Developer mode”, which you turn on in Chrome, on as well.</p>
          <HelpCallout kind="see" label="What you will see">The button “LeadDrive · e-qaimə” shows at the bottom right of the portal.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Sign in to e-Taxes as usual, with ASAN İmza, and pick the period.</p>
          <HelpCallout kind="see" label="What you will see">The extension reads the invoices itself and they show in LeadDrive. It does not ask for the portal&apos;s password.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Later press <HelpKey>Refresh</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">At the top it says when the invoices were last read and by whom.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>If it says <HelpKey>A new version of the extension is out</HelpKey> over the page, press <HelpKey>How to update</HelpKey> and follow the four steps.</p>
          <HelpCallout kind="see" label="What you will see">You remove the old extension and install the new one from the file. After you reload the page the message is gone. The extension does not update itself.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Let invoices come in by themselves">
        <HelpStep n={1}>
          <p>Press <HelpKey>Refresh by themselves</HelpKey>, then <HelpKey>Sign in on the portal</HelpKey>, and sign in once with ASAN İmza.</p>
          <HelpCallout kind="see" label="What you will see">While Chrome and the portal tab stay open, new invoices are read by themselves: by default every 15 minutes, from 9 to 18, on working days.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Settings</HelpKey> to choose the hours, how often to read and who hears about a new invoice.</p>
          <HelpCallout kind="see" label="What you will see">Beside it you see how your day will go. The program never approves an invoice or writes a payment by itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If it says <HelpKey>The portal closed the sign-in</HelpKey>, press <HelpKey>Sign in again</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The missed time is read too. If nobody signs in, a notification reminds you.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Answer the invoices">
        <HelpStep n={1}>
          <p>At the top of the list are those <HelpKey>Waiting for your answer</HelpKey>, the oldest first. Press <HelpKey>Open e-Taxes</HelpKey> and confirm or refuse the invoice on the portal.</p>
          <HelpCallout kind="see" label="What you will see">LeadDrive signs and changes nothing on the portal: only you give the answer.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Come back and press <HelpKey>Refresh</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A confirmed invoice moves to <HelpKey>Not in payments</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Send an e-qaimə from an invoice">
        <HelpStep n={1}>
          <p>If this is open for your company, the card of an invoice has the button <HelpKey>Send an e-qaimə</HelpKey>. For several invoices open <HelpKey>To send</HelpKey> on the E-qaimə page.</p>
          <HelpCallout kind="see" label="What you will see">Goods, sums and VAT come from the invoice. A missing tax code is asked once and remembered.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Upload to the portal</HelpKey> and sign in to e-Taxes as your own company.</p>
          <HelpCallout kind="see" label="What you will see">The extension writes a draft on the portal. Nothing goes without a signature. If the portal refuses, the reason is in LeadDrive.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>On the portal, in the LeadDrive window, press <HelpKey>Sign</HelpKey>. If the four-digit code matches the one in your phone, type PIN2 there.</p>
          <HelpCallout kind="see" label="What you will see">The number of the e-qaimə goes to the invoice. The PIN never reaches LeadDrive. <HelpKey>Refresh</HelpKey> brings the customer’s answer.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Write an invoice to payments">
        <HelpStep n={1}>
          <p>Press <HelpKey>To payments</HelpKey> and choose the day to pay by: <HelpKey>Today</HelpKey>, in 15 or 30 days, <HelpKey>Another day</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Before you press, it says which sum and which day will show in “Accounts payable”.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Write to payments</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A mistake is taken back by <HelpKey>Undo</HelpKey> in the message below. If there is nothing to pay, press <HelpKey>Nothing to pay</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If such a bill was entered by hand already, the row says <HelpKey>Answer</HelpKey>. If it is this one, press <HelpKey>Yes, this is it</HelpKey>, if not, <HelpKey>No, another purchase</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The invoice is tied to the bill already written and the debt is not doubled.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Open an invoice">
        <HelpStep n={1}>
          <p>Press the company&apos;s name in the list.</p>
          <HelpCallout kind="see" label="What you will see">Goods, quantity and price as on the invoice itself, its PDF, its payment and the way from its coming to being paid.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Look at <HelpKey>The price went up</HelpKey> or <HelpKey>The price went down</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">How much the price of an item changed since the last purchase from the same supplier.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Check whom you work with">
        <HelpStep n={1}>
          <p>Open <HelpKey>Checks</HelpKey> and press the check button: up to 10 companies at a time.</p>
          <HelpCallout kind="see" label="What you will see">LeadDrive asks the public tax registry: whether the company works, has overdue debts, is on the risky list.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>At a company with a remark press <HelpKey>Look</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">It is a reason to look, not an accusation. The screen never calls an unchecked company clean.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Purchases and sales">
        <HelpStep n={1}>
          <p>Open <HelpKey>Purchases and sales</HelpKey> and choose a month or a year.</p>
          <HelpCallout kind="see" label="What you will see">How much was bought without VAT, and how much more or less that is than the same days of the month before.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Look at <HelpKey>Whose price changed?</HelpKey>, <HelpKey>Whom you buy from</HelpKey> and <HelpKey>What you buy</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The overpaid sum is counted from the price before the chosen period.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What the groups mean">
        <dl className="rounded-md border p-3">
          <HelpDef term="Not in payments">The invoice is confirmed, but it is not in “Accounts payable” yet.</HelpDef>
          <HelpDef term="Written and paid">The payment is written or paid, the invoice is in the books, or there is nothing to pay.</HelpDef>
          <HelpDef term="Refused by the customer">An outgoing invoice the customer refused: e-Taxes does not count that sale.</HelpDef>
          <HelpDef term="Cancelled">In no sum.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>To download the invoices as a table press <HelpKey>Excel</HelpKey>: a row for every item.</li>
          <li>If there are invoices of several of your companies, choose one at the top.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">The invoices are seen by those who have “Finance” open. Writing to payments and checking companies is for those who may record payments.</HelpCallout>
    </div>
  )
}
