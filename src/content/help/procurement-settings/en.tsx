"use client"

/**
 * “Approval limits” — who approves an order to a supplier, by its sum (English).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementSettingsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Administrator" goal="Decide who looks at an order to a supplier, and in what order">
        Only an administrator changes the rule; everybody else sees it. Until there is a rule, the manager approves every order.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="The dark band">the whole rule in one sentence. Move the sum on the ruler below it to see, by name, who the order will go through.</HelpDef>
          <HelpDef term="A step">orders from one sum to another and the people who approve them. Steps follow one another with no gap between them.</HelpDef>
          <HelpDef term="The yellow warning">nobody has the chosen role, or the chosen person no longer works here. Only an administrator can pass such an order.</HelpDef>
          <HelpDef term="From which sum is a tender needed?">an order of this sum and more is bought by tender; without one the program asks for the reason. It saves as soon as you press.</HelpDef>
          <HelpDef term="From whom may we buy?">from anybody, or only from suppliers you have approved. A closed supplier gets no order either way.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>With no rule yet, choose one of the three ready ones: <HelpKey>One person approves everything</HelpKey>, <HelpKey>A second person for large orders</HelpKey> or <HelpKey>Three steps</HelpKey>. With a rule, press <HelpKey>Change</HelpKey> next to a step.</p>
          <HelpCallout kind="see" label="What you will see">The step opens in place. Whatever you change shows in the dark band at once.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Type the sum the step begins at, or press a ready one.</p>
          <HelpCallout kind="see" label="What you will see">It says how many orders of this sum or more there were in 3 months, so the border is easier to choose.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Under <HelpKey>Whom to add?</HelpKey> choose a role or a person. Change the order with the arrows, take someone out with ×.</p>
          <HelpCallout kind="see" label="What you will see">A role means anyone who has it can approve. A name means only that person.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>If you need it, press <HelpKey>Add a step for larger orders</HelpKey>. Then <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">“The rule is saved”. Changed your mind before saving? Press <HelpKey>Leave as it was</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">An order in another currency is counted in yours at the rate of the day and compared with the limit that way. With no rate it goes through the top step.</HelpCallout>

      <HelpCallout kind="warning">A new rule is for new orders: an order already waiting for approval goes by the rule it began with.</HelpCallout>

      <HelpCallout kind="security">Whoever wrote the order cannot approve it. One person does not approve two steps when somebody else can take the second. An administrator may approve any step. Finance can approve but does not run purchasing.</HelpCallout>
    </div>
  )
}
