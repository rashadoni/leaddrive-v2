"use client"

/**
 * Help for the «Quotes» section (English): the /quotes list, the
 * «New Quote» window, statuses and how the total is counted for a quote
 * that stands in blocks — «Every month», «Every year», «Once» and options
 * outside the total. The page of one quote is covered by the quote-detail
 * article.
 */
import {
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function QuotesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpSection title="What is a quote?">
        <p>
          A <strong>quote</strong> is the document you send a customer between an open deal and a
          signed contract. It says <em>what</em> you sell, <em>at what price</em>,{" "}
          <em>how the customer pays</em> — once, every month or every year — and{" "}
          <em>until what day</em> the price holds.
        </p>
        <p>
          Every quote has a number, a version and a status, and it can be linked to a deal. Quote
          lines come from the «Products &amp; Services» catalog or are typed by hand.
        </p>
      </HelpSection>

      <HelpSection title="When to use it">
        <ul className="list-disc pl-5 space-y-1">
          <li>A customer asked «what will this cost?» — send a quote, not a hand-typed email.</li>
          <li>
            You sell a subscription together with one-time work (for example,{" "}
            <em>8 cameras at 20 a month and installation in two branches</em>) — the quote shows
            the monthly and the one-time sums separately.
          </li>
          <li>The deal is at its final stage and a document with the sum is needed before work starts.</li>
        </ul>
      </HelpSection>

      <HelpSection title="How to create a quote">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>New Quote</HelpKey> at the top right.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            The window asks only who the quote is for and what it is called:{" "}
            <strong>Customer</strong> (a company, a person or a deal) — optional, <strong>Customer name (PDF)</strong>,{" "}
            <strong>Quote number</strong> (you may leave it empty — the CRM gives the next one,
            for example KP-2026-001), <strong>Currency</strong> (from the list; the currency chosen
            in Settings → Invoices stands there first), <strong>Valid until</strong> and{" "}
            <strong>Notes</strong>.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click <HelpKey>Create draft</HelpKey>. The quote page opens at once — lines are added
            there: a catalog product goes to its own block by itself — «Every month», «Every year»
            or «Once».
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            On the quote page set the quantity, discounts, the contract term and, if needed, VAT,
            then click <HelpKey>Save</HelpKey>. The details are in the help on the quote page
            itself.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The list of quotes">
        <p>
          The list shows the number (with a version mark such as v2), the customer, the deal, the
          products, the status, the total, the validity date and the creation date. The{" "}
          <HelpKey>Columns</HelpKey> button above the table adds, removes and reorders columns; the
          set is saved as your view. Above the list are a search by number, customer, product, deal
          and notes, and the status buttons: <HelpKey>All</HelpKey>,{" "}
          <HelpKey>Draft</HelpKey>, <HelpKey>Sent</HelpKey>, <HelpKey>Viewed</HelpKey>,{" "}
          <HelpKey>Accepted</HelpKey>, <HelpKey>Rejected</HelpKey>, <HelpKey>Expired</HelpKey>.
          Clicking a row opens the quote.
        </p>
        <HelpCallout kind="tip">
          <p>
            When a quote has a contract term, <strong>for N months</strong> is written under its
            total — the total is counted for that term. For a quote with a subscription and no
            term, the total is counted for the first 12 months.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Lifecycle (statuses)">
        <p>
          A quote moves through statuses forward only — its page shows buttons only for the steps
          that are allowed right now.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Draft">
            Not sent yet. Next: <em>Sent</em> or <em>Expired</em>.
          </HelpDef>
          <HelpDef term="Sent">
            You sent it to the customer — by e-mail, by WhatsApp or as a link. Next: <em>Viewed</em>,{" "}
            <em>Rejected</em> or <em>Expired</em>.
          </HelpDef>
          <HelpDef term="Viewed">
            The customer opened it. Next: <em>Accepted</em>, <em>Rejected</em> or{" "}
            <em>Expired</em>.
          </HelpDef>
          <HelpDef term="Accepted">
            The customer agreed. A final status: the quote can no longer be changed. At this
            moment the CRM creates a contract draft for the sum of the quote, with Annex No. 1 —
            the prices in «Once» and «Every month» sections.
          </HelpDef>
          <HelpDef term="Rejected">
            The customer declined. <em>A reason is required</em> (see below). A final status.
          </HelpDef>
          <HelpDef term="Expired">
            The <strong>Valid until</strong> date passed before the customer agreed. A final
            status.
          </HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Math: how totals are counted">
        <p>
          A quote never adds a monthly sum to a one-time sum: every block has its own total. The
          totals are visible on the page at once, while you change quantities, and are counted
          again on save by the same rule.
        </p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            <strong>A line</strong> = quantity × price − line discount. For a product with a price
            by quantity, the price is taken from the step reached.
          </li>
          <li>
            <strong>A block</strong> («Every month», «Every year», «Once») = the sum of its lines
            − the block discount, plus VAT when it is switched on.
          </li>
          <li>
            <strong>The quote total</strong> = the «Once» block + the «Every month» block × the
            number of months in the term + the «Every year» block × the number of years in the
            term (a part of a year counts as a whole one). No term chosen — the first 12 months
            are counted.
          </li>
          <li>
            Lines <strong>by agreement</strong> and <strong>options</strong> («Optional for the
            customer») are in no total. A discount cannot be larger than the sum of its block.
          </li>
        </ol>
        <HelpCallout kind="tip">
          <p>
            An example: a subscription of 160 a month, installation of 150 once, a term of 24
            months. The quote total = 150 + 160 × 24 = 3,990. The same sum goes into the contract
            draft.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Rejection reason">
        <HelpCallout kind="security" label="Security">
          <p>
            When you mark a quote rejected, the rejection reason field is{" "}
            <strong>required</strong>. The text is stored encrypted with your organization&apos;s
            key and does not appear in the customer&apos;s PDF.
          </p>
          <p className="mt-2">
            This is deliberate: rejection reasons often hold sensitive details — the
            customer&apos;s budget, internal blockers, a competitor&apos;s name.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Editing rules">
        <HelpCallout kind="warning" label="Heads up">
          <p>
            As soon as a quote gets a final status (<em>Accepted</em>, <em>Rejected</em>,{" "}
            <em>Expired</em>), it is locked: lines, discounts, the term, notes and the validity
            date no longer change, and the <strong>Save</strong> button is inactive.
          </p>
          <p className="mt-2">
            To revise such a quote, click <strong>New version</strong> in the{" "}
            <strong>Versions</strong> block on its page: a new draft appears with the same number
            and the same lines, and the earlier version stays as it was.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="What's next">
        <HelpCallout kind="next" label="Next steps">
          <p>On the quote page you can:</p>
          <ul className="list-disc pl-5 mt-2 space-y-0.5">
            <li>
              <strong>PDF</strong> — open the document for the customer: blocks with their own
              totals, options apart, the term and the trial period.
            </li>
            <li>
              <strong>Send to the customer</strong> — by e-mail, by WhatsApp or as a link. The
              customer opens the quote by the link without signing in, and it moves from «Sent» to
              «Viewed» by itself; there they press «I accept the quote», ask a question or decline.
            </li>
            <li>
              <strong>Contract</strong> — when you mark the quote accepted, the CRM creates a
              contract draft for the sum of the quote.
            </li>
          </ul>
        </HelpCallout>
      </HelpSection>
    </div>
  )
}
