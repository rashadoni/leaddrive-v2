"use client"

/** «What products are made of» (docs/module-plans/manufacturing.md). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ManufacturingSpecsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Technologist, foreman or manager" goal="Write it once so every order takes its materials and stages by itself">
        The recipe is written for one piece. An order multiplies it by the quantity.
      </HelpScenario>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Press <HelpKey>New product</HelpKey> and name it. If it is in the catalogue, choose it: a deal will recognise it.</p>
          <HelpCallout kind="see" label="On screen">The line of the deal says the recipe is written.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Write the materials: quantity, unit, waste percent. A material written before brings its unit and price.</p>
          <HelpCallout kind="see" label="On screen">Waste is added to what is bought: 2 m² and 10 % make 2.2 m².</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Write the stages in order: how many minutes and who does it.</p>
          <HelpCallout kind="see" label="On screen">Stages open one after another.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Add a drawing or a photo.</p>
          <HelpCallout kind="see" label="On screen">The worker sees it on the phone.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Changes">
        <dl className="rounded-md border p-3">
          <HelpDef term="New version">a recipe changes only as a new version with a reason. Orders in work keep the recipe they started with.</HelpDef>
          <HelpDef term="One hour of work">one price for the whole workshop; the cost of new orders is counted with it.</HelpDef>
          <HelpDef term="Archive">a product you no longer make. Its orders stay.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="warning">An order has one currency, the one its product is priced in. Nothing is converted.</HelpCallout>

      <HelpCallout kind="security">Material prices and cost are seen only by those who may see costs.</HelpCallout>
    </div>
  )
}
