"use client"

/**
 * «Purchasing reports» — money, time and margin (English).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementReportsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A manager, finance or purchasing" goal="Look at purchasing over a period: what was spent, who delivers on time, what is left from a sale">
        The report covers purchase orders created in the chosen period. Reports and their files are seen by management, finance and purchasing.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="The dark band">the answer in one sentence: what the approved orders cost and how many deliveries came on time. On the right are the number of orders, the share on time, the average delay and how many hours an approval takes.</HelpDef>
          <HelpDef term="What to look at">the order late the longest, a supplier who is often late (twice or more, and at least a third of the orders) and the deal that earned the least. With nothing to say the block is not shown.</HelpDef>
          <HelpDef term="Who delivers on time?">every square is one order: green came on time, red says how many days late, an empty one is still on its way or awaits approval.</HelpDef>
          <HelpDef term="What is left for us from a sale?">what the customer pays, what the goods cost and what is left. An order in another currency is not counted.</HelpDef>
          <HelpDef term="In which month did the money go?">every column is one month.</HelpDef>
          <HelpDef term="Orders">all, late, on their way, awaiting approval, received and cancelled.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Choose the period at the top: <HelpKey>30 days</HelpKey>, <HelpKey>3 months</HelpKey>, <HelpKey>Half a year</HelpKey>, <HelpKey>One year</HelpKey> or <HelpKey>My dates</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The whole page is counted again for that period.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press a supplier.</p>
          <HelpCallout kind="see" label="What you'll see">Their latest orders open, with a link to their card.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press a month.</p>
          <HelpCallout kind="see" label="What you'll see">Only the orders of that month stay below. <HelpKey>All months</HelpKey> brings back the rest.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>To send the report to the manager, press <HelpKey>Download PDF</HelpKey> or <HelpKey>Download Excel</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">A file with the same figures for the chosen period downloads.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">A delay is counted in calendar days between the expected date and the actual receipt. An order without a due day is neither on time nor late.</HelpCallout>

      <HelpCallout kind="warning">Currencies are never added up: each is written apart, and in the columns by month you choose the currency.</HelpCallout>
    </div>
  )
}
