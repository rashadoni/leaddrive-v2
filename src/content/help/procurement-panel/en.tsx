"use client"

/** «Purchasing panel» (English). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementPanelHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Purchasing" goal="See at a glance where to begin the day">The panel answers three questions: what waits for me, what is on its way and what the buying costs.</HelpScenario>

      <HelpSection title="Words">
        <dl className="rounded-md border p-3">
          <HelpDef term="Waits for you">only what you can do yourself. An order waiting for somebody else's approval is not here.</HelpDef>
          <HelpDef term="Saved">how much cheaper an order is than the average offer for the same goods.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Press the button on the dark band.</p>
          <HelpCallout kind="see" label="What you will see">The most important thing opens. If there is one, its own card.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Look at <HelpKey>These wait too</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Every tile is one kind of work with its number.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Below choose 30 days, 90 days or 1 year.</p>
          <HelpCallout kind="see" label="What you will see">Spending, savings, months, suppliers and budgets are counted for that period.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">A saving is counted only for orders that had at least two whole offers. The number of compared orders stands beside it.</HelpCallout>

      <HelpCallout kind="tip">If you bought dearer than the average, the panel says so.</HelpCallout>

      <HelpCallout kind="security">Only those who may see purchase prices see the sums.</HelpCallout>
    </div>
  )
}
