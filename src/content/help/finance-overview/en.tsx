"use client"

/** The «Finance» panel: the money now, what waits today, the months and the sections (rewritten 2026-12-27 with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function FinanceoverviewHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You own the business, manage it or keep its books" goal="See at a glance how much money there is, who owes whom and what to do today">
        Open <HelpKey>Finance panel</HelpKey> in the menu. The panel only shows: nothing is changed here, and every figure opens the payments it is made of.
      </HelpScenario>

      <HelpSection title="At the top — your money">
        <HelpStep n={1}>
          <p>Press one of the debts.</p>
          <HelpCallout kind="see" label="What you will see">The list of customers or payments opens.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>If the balance is not known, press <HelpKey>Upload a statement</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see"><HelpKey>Bank</HelpKey> opens. The CRM never makes a balance up: with no statement it says so.</HelpCallout>
        </HelpStep>
        <dl className="rounded-md border p-3">
          <HelpDef term="In the bank and in cash">The balance of the latest statements, the payments written after them, and the cash desk.</HelpDef>
          <HelpDef term="Accounts receivable">The customers’ unpaid invoices. The striped part is money that has not come yet.</HelpDef>
          <HelpDef term="Accounts payable">The suppliers’ unpaid bills and the payment orders.</HelpDef>
          <HelpDef term="Will be left">What will be left if everybody pays you and you pay everybody.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="What waits for you today">
        <HelpStep n={1}>
          <p>In <HelpKey>Waiting for you today</HelpKey> every kind of work has one row and one button.</p>
          <HelpCallout kind="see" label="What you will see">It says how many there are, the sum and whose is the largest. The list does not grow when there is more work.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press the button: <HelpKey>Check</HelpKey>, <HelpKey>Remind</HelpKey>, <HelpKey>Pay</HelpKey> or <HelpKey>Answer</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The page of that work opens, already with the right list.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Money by month">
        <HelpStep n={1}>
          <p>In <HelpKey>Money by month</HelpKey> press a month.</p>
          <HelpCallout kind="see" label="What you will see">Below it — how much came, how much went and <HelpKey>What it went on</HelpKey>. <HelpKey>Show the whole year</HelpKey> shows the year as one.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press a figure, a line of the expenses or <HelpKey>Show the payments</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Exactly the payments that make up the figure open in <HelpKey>Bank</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Look at the line <HelpKey>Not checked yet</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">It is money the bank showed and nobody has named yet. It is in the total and gets smaller as you answer the questions.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The sections and Excel">
        <HelpStep n={1}>
          <p>Press one of the sections at the bottom.</p>
          <HelpCallout kind="see" label="What you will see">Under each it says what is in it now: how many unpaid invoices, how many unchecked e-qaimə.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Excel</HelpKey> at the top.</p>
          <HelpCallout kind="see" label="What you will see">The report of the shown year is downloaded. All the currencies are in it, each on its own line.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="If Accounting works too">
        <HelpStep n={1}>
          <p>Money written in the books is in these figures once, nothing is to be repeated. The <HelpKey>What is left in Accounting</HelpKey> line says what waits there and which debts are seen only there.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Open the statement</HelpKey> leads to the movements that wait for an answer, <HelpKey>Open the debts</HelpKey> leads to the debts.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <ul className="list-disc space-y-1 pl-5">
          <li>The CRM has no exchange rates, so currencies are never added: another currency is written beside, press it and the panel switches to it.</li>
          <li>Money stands in the month it was paid, not in the month of the invoice.</li>
          <li>If the sales forecast is filled in, the dashed line of the chart is the sales plan.</li>
        </ul>
      </HelpCallout>

      <HelpCallout kind="security">The panel is seen by the staff who have Finance. The figures are of your company only.</HelpCallout>
    </div>
  )
}
