"use client"

/** «Budgets» (English). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementBudgetsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A manager or finance" goal="Set how much a department may spend on purchases and see what is left">A budget works from the moment an order is sent for approval: its sum is taken off, and comes back when the order is refused or cancelled. Sums include VAT, in the company’s own currency.</HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="Goods arrived">goods taken in; of an order that comes in parts, only the part that came.</HelpDef>
          <HelpDef term="Ordered">approved orders whose goods have not come yet.</HelpDef>
          <HelpDef term="Waiting for approval">orders sent for approval.</HelpDef>
          <HelpDef term="Left">the budget less these three.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Press <HelpKey>New budget</HelpKey> and answer three questions: who buys, for which time, how much.</p>
          <HelpCallout kind="see" label="What you will see">The card “What comes of it” beside them shows your answers at once.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>In a purchase request, at <HelpKey>Who is it for?</HelpKey>, choose the department.</p>
          <HelpCallout kind="see" label="What you will see">“… is left in the budget” appears at once. The order made from the request takes the department itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Send the order for approval.</p>
          <HelpCallout kind="see" label="What you will see">If the budget is not enough, we ask why. Whoever approves sees the reason on the order, and later everybody in the history of the budget.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>When the period is over, open the budget and press <HelpKey>Carry the rest over</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The rest comes to the budget of the next period, the old one closes.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Another sum needs a reason; the old sum stays in the history. When the department has a budget for this kind of purchase, the order takes from it, otherwise from “All purchases”.</HelpCallout>

      <HelpCallout kind="tip">Many budgets at once are loaded from Excel: <HelpKey>Load from Excel</HelpKey>. Every line is checked first, lines with a mistake are not written.</HelpCallout>

      <HelpCallout kind="security">Budgets are changed by a manager, finance and an administrator. Somebody who does not see purchase prices sees in a request not the sum but only whether there is money. An order without a department takes money from no budget.</HelpCallout>
    </div>
  )
}
