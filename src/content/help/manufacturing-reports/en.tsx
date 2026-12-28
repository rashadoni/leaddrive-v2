"use client"

/** «Production report» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpDef } from "@/components/help/help-content"

export default function ManufacturingReportsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Manager or finance" goal="See whether the workshop keeps its dates and what it earns">
        The report covers orders whose due day falls in the chosen period.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="On time">how many of the ready or overdue orders were ready on their day.</HelpDef>
          <HelpDef term="Late now">the day has passed and the order is not ready.</HelpDef>
          <HelpDef term="Planned profit">the selling price minus planned materials and work. Each currency on its own; an order without a price is not counted.</HelpDef>
          <HelpDef term="Time of stages">plan and fact of finished stages. The colour changes when the fact is above the plan.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Choose the period on top.</p>
          <HelpCallout kind="see" label="On screen">The figures and the list change at once.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Export the report to Excel with the button next to it.</p>
          <HelpCallout kind="see" label="On screen">Every order is a row of the file.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">If the fact keeps running above the plan, correct the minutes with a new version of the recipe.</HelpCallout>

      <HelpCallout kind="warning">This report has no actual material use. If the company keeps “Warehouse”, it stands on the order’s page, in the “Cost” tab.</HelpCallout>

      <HelpCallout kind="security">Profit is seen only by those who may see costs.</HelpCallout>
    </div>
  )
}
