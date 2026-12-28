"use client"

/** «Production orders» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingOrdersHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Workshop foreman or manager" goal="Hand an order to the workshop and have it ready on time">
        An order is made from a line of a deal or here. It takes its materials and stages from the product by itself.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="Board">three columns: planned, in work, ready. Nobody drags the cards: the status changes when a stage is started and finished.</HelpDef>
          <HelpDef term="Card">product and quantity, customer, the bar of stages, who works now, the due day. Red marks a stopped or late order.</HelpDef>
          <HelpDef term="Order page">on top, the one step needed now; below, <HelpKey>Stages</HelpKey>, <HelpKey>Materials</HelpKey>, <HelpKey>Cost</HelpKey> and <HelpKey>History</HelpKey>.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Press <HelpKey>New order</HelpKey>, choose the product, the quantity and the day. From a deal, use the button in its Production part.</p>
          <HelpCallout kind="see" label="On screen">The order gets a number (İS-0001) and its stages appear on the workers’ phones.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>In <HelpKey>Materials</HelpKey> mark what is missing, then send the request to purchasing from the top of the page.</p>
          <HelpCallout kind="see" label="On screen">Everything missing goes in one request. When it arrives, mark it in the same row.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Choose who does each stage. The worker marks start and finish on the phone; you can do it from here too.</p>
          <HelpCallout kind="see" label="On screen">Planned and actual time stand side by side.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>After the last stage, mark the order as handed over to the customer.</p>
          <HelpCallout kind="see" label="On screen">The order leaves the board for the delivered list.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">If a stage was started long ago, the system asks how long the work took: a night is not working time.</HelpCallout>

      <HelpSection title="If the company has “Warehouse”">
        <HelpStep n={1}>
          <p>The <HelpKey>Materials</HelpKey> tab says how much of each material is in stock and how much will go. What lies in the warehouse needs no mark; purchasing is asked only for what is missing.</p>
        </HelpStep>
        <HelpStep n={2}>
          <p>The order is ready — press <HelpKey>Hand over to the warehouse</HelpKey>. The materials are written off, the ready goods come into stock, and the sale to the customer is made afterwards.</p>
          <HelpCallout kind="see" label="On screen">Only a part is ready? Write how many: the rest waits in the order.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="warning">Without the “Warehouse” module the CRM does not count stock: the foreman marks what is there.</HelpCallout>

      <HelpCallout kind="security">Sales see the stage and the due day, not the cost. Assigning people, moving the date and cancelling belong to administrators and managers.</HelpCallout>
    </div>
  )
}
