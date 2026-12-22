"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/earn-rules/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyEarnRulesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You run the loyalty program" goal="Set what customers get points for, and how many">
        Section: <HelpKey>Loyalty</HelpKey> → <HelpKey>What earns points</HelpKey>. Each rule answers one question: what a customer gets points for.
      </HelpScenario>

      <HelpSection title="Making a rule">
        <HelpStep n={1}>
          <strong>What for.</strong> Press <HelpKey>New rule</HelpKey> and choose the reason: a purchase, signing up, a birthday, bringing a friend, a review, a survey, a won deal or an event of your own.
        </HelpStep>
        <HelpStep n={2}>
          <strong>How many.</strong> For a purchase, by the amount (for every 1 ₼) or the same each time. For anything else the points are always the same. Beside the form you see what each tier gets.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Terms.</strong> The rule’s name, its dates and whether a higher tier gets more. <HelpKey>Finer terms</HelpKey> holds the product category and the order.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Afterwards">
        <HelpStep n={1}>
          <strong>Switching off.</strong> The switch in the list stops the rule; points already given stay.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Changing.</strong> <HelpKey>Edit</HelpKey>. The reason does not change: make a new rule for another one.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Two rules fit.</strong> The one with the larger order number works.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Tip">
        Two rules are enough to begin: 1 point for every 1 ₼ and a small gift for signing up.
      </HelpCallout>
    </div>
  )
}
