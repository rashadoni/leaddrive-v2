"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/tiers/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyTiersHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You run the loyalty program" goal="Set up the tiers customers climb">
        Section: <HelpKey>Loyalty</HelpKey> → <HelpKey>Tiers</HelpKey>. The more points a customer has collected, the higher the tier and the more points each purchase brings.
      </HelpScenario>

      <HelpSection title="Setting them up">
        <HelpStep n={1}>
          <strong>Five ready ones.</strong> When the list is empty, one press makes tiers from Bronze to Diamond. Change their names and points afterwards.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Your own.</strong> Press <HelpKey>New tier</HelpKey> and answer three questions: what it is called, how many points it starts at, how many more points a purchase brings.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Checking its place.</strong> On the ladder beside the form this tier is framed. The number on the right is what it gets for a purchase worth 100 points to a plain customer.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Afterwards">
        <HelpStep n={1}>
          <strong>Changing the points.</strong> Some customers may move to another tier; the form reminds you.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Switching off and deleting.</strong> Nobody moves to a tier that is off. Customers of a deleted tier move to another that fits their points; they lose none.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Tip">
        Three tiers are often enough: the next step should look close.
      </HelpCallout>
    </div>
  )
}
