"use client"

/**
 * Finance — Financial Overview (Overview tab) help article (English).
 * Split out of the old shared "budgeting" article: covers ONLY the
 * Finance → Overview tab (year/date-range picker, Excel export, alerts,
 * 5 cards, money by month, what it went on, aging, financial summary).
 * The Receivables/Payables/Funds/Payments tabs are separate and NOT here.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function FinanceoverviewHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You are a finance person, business owner, or manager"
        goal="See on one screen how much money came in and went out, who owes you and whom you owe, and spot what is late"
      >
        Reach the page from the left menu under <HelpKey>Finance</HelpKey>, staying on the{" "}
        <HelpKey>Overview</HelpKey> tab (the page always opens on it). Every number is calculated only
        from your own organization's data. Overview is a read-only dashboard — you don't create anything
        here, you just look, pick a period and export; the actual invoices, payments and funds live in
        the neighboring tabs.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <p>
          The header shows <HelpKey>Finance</HelpKey> with tour-replay and help buttons next to it.
          Below it sit the sections: <HelpKey>Overview</HelpKey>, <HelpKey>Payables (A/P)</HelpKey>,{" "}
          <HelpKey>Bank</HelpKey>, <HelpKey>Funds</HelpKey>, <HelpKey>Payments</HelpKey> and others. Who owes you is in{" "}
          <HelpKey>Invoices</HelpKey> → <HelpKey>Customers</HelpKey>. This article covers only the <strong>Overview</strong> tab. At
          the top of Overview is the <strong>Financial Overview</strong> heading and the selected period
          (e.g. "Key metrics and trends for 2026", or a date range); on the right are the period controls
          and the <HelpKey>Export Excel</HelpKey> button. Below that — if any — an alerts strip, then five
          cards, the charts and the financial summary.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Received">Customer payments in the selected period — by the day of the payment, not the date of the invoice. Below it stands the "Sales plan" when the sales forecast is filled in.</HelpDef>
          <HelpDef term="Paid out">Payments of supplier bills and payment orders carried out — also by the day of the payment.</HelpDef>
          <HelpDef term="Difference">Received minus paid out. It is the movement of money, not profit.</HelpDef>
          <HelpDef term="Receivables (A/R)">Money owed to you; if any invoices are overdue, the count is noted under the card.</HelpDef>
          <HelpDef term="Payables (A/P)">Money you owe; if any payments are overdue, the count is shown.</HelpDef>
          <HelpDef term="Sales plan">The amount from the sales forecast. It is a plan beside the money: a month with no payments shows zero.</HelpDef>
          <HelpDef term="Receivables aging">A breakdown of how old the money owed to you is: not yet due, 1-30 days, 31-60 days, 61-90 days and 90+.</HelpDef>
          <HelpDef term="Net Position">Receivables minus Payables — the overall balance of who owes whom.</HelpDef>
          <HelpDef term="Currency">CRM keeps no exchange rates, so different currencies are never added up. When you have more than one, a switch appears at the top: every card and chart shows one currency.</HelpDef>
        </dl>
        <p>
          Below sit two rows of charts: the first has <strong>Money by month</strong> on the left and the
          donut <strong>Where the money went</strong> on the right; the second has{" "}
          <strong>Receivables Aging</strong> on the left and a line-by-line{" "}
          <strong>Financial Summary</strong> card on the right.
        </p>
      </HelpSection>

      <HelpSection title="Step by step: pick a period and read the metrics">
        <HelpStep n={1}>
          <p>
            From the year dropdown at the top right, pick a year (last year, this year and next year are
            offered).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The subtitle changes to "Key metrics and trends for &lt;selected year&gt;", and every
            card, chart and the summary reload with that year's numbers.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            For a specific date range, fill the two date fields after the <HelpKey>or</HelpKey> label
            next to the year dropdown — the first is the "from" date, the second the "to" date.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Once both dates are set, the subtitle switches to a "&lt;from&gt; – &lt;to&gt;" range, the
            year dropdown turns gray (disabled), and the metrics recompute over the chosen range. The
            "to" date can't be earlier than the "from" date.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To cancel the range and go back to a full year, click the <HelpKey>Clear range</HelpKey>{" "}
            button that appears next to the dates.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Both date fields empty, the year dropdown becomes active again, and the metrics return to
            that year. The <HelpKey>Clear range</HelpKey> button only shows while a range is set.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Read the five cards: received, paid out, difference, receivables and payables.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Under "Received" stand the sales plan and the percentage against it, when there is a plan. If any
            documents are overdue, the Receivables and Payables cards show "&lt;count&gt; overdue"; the due day
            itself is not overdue yet.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>If there is a "no payment day" line under the cards, read it.</p>
          <HelpCallout kind="see" label="What you'll see">
            It appears when an invoice was marked paid but the payment itself was not recorded: CRM knows the
            money came but not when, and shows it in the month of the invoice. To keep a month exact, record
            the payment on the invoice.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: check the alerts">
        <HelpStep n={1}>
          <p>
            Look at the <HelpKey>Alerts</HelpKey> strip above the cards (it doesn't appear at all when
            there's nothing wrong).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Each alert appears as a colored row: red (critical), amber (warning) or blue (info) — with a
            matching icon. An alert is about customers' overdue
            invoices or your own overdue payments — in every currency, whichever one is selected.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            If an alert has an <HelpKey>Open</HelpKey> link, click it.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            It takes you to the page that issue belongs to (e.g. the list of customers who owe for overdue
            invoices) so you can act directly from there. Not every alert has this link.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: read the charts and the summary">
        <HelpStep n={1}>
          <p>
            Look at the wide <HelpKey>Money by month</HelpKey> chart on the left: received (green bars), paid
            out (red bars), the difference (blue line) and the sales plan (gray dashes, if there is one).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Hovering opens a small tooltip with that month's figures in the selected currency. Month labels
            render in your selected language.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Look at the <HelpKey>Where the money went</HelpKey> donut on the right — payments by the category
            of the bill, and without a category by whom they went to.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Below the donut each category is listed with a colored dot, name and percentage; smaller
            leftover categories are rolled up under "Other". If nothing was paid, it says so: "Nothing was
            paid out in this period".
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Look at the <HelpKey>Receivables Aging</HelpKey> horizontal bar chart — how old the money owed
            to you is (not yet due, 1-30, 31-60, 61-90, 90+ days).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Each aging band gets its own color; hovering a bar shows the amount with the currency. If
            there's no open receivable, "No receivables aging data" is shown.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Read the <HelpKey>Financial Summary</HelpKey> card on the right — a line-by-line list of every
            key figure.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The sales plan, received, paid out, the difference, receivables, payables and{" "}
            <strong>Net Position (A/R – A/P)</strong> — line by line, with amounts.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: export the report to Excel">
        <HelpStep n={1}>
          <p>
            Click the <HelpKey>Export Excel</HelpKey> button at the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The financial report for the current view — your selected year or date range — downloads as an
            Excel file. The export already honors whatever period is selected, so pick your year/range
            first. The file holds every currency, each on its own row.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          The year picker and the date range are mutually exclusive: once a range is filled, the year
          dropdown is disabled. Use the date range for an exact view of a specific quarter or month; for
          a full-year comparison the year dropdown is handier.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          The Overview tab only reads existing data — it <strong>does not change</strong> any invoice or
          payment. The money left on your accounts is not here: CRM doesn't know the opening balance and reads
          no bank statement. If a card shows zero, no payments were recorded in the period.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          All financial metrics are limited to your own organization — you never see another
          organization's numbers. The Excel export likewise contains only your own tenant's data.
        </p>
      </HelpCallout>
    </div>
  )
}
