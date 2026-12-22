"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/promo-codes/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyPromoCodesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You run the loyalty program" goal="Give a customer a discount code and be sure the till counts it right">
        Section: <HelpKey>Loyalty</HelpKey> → <HelpKey>Promo codes</HelpKey>. The list shows each code’s discount, its condition and how many times it was used.
      </HelpScenario>

      <HelpSection title="Making a code">
        <HelpStep n={1}>
          <strong>Discount and code.</strong> Press <HelpKey>New code</HelpKey>. Choose a percentage or an amount, then write the word the customer will say: Latin letters and digits. Ready examples fill it all in with one press.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Dates.</strong> <HelpKey>Always</HelpKey>, a ready length or your own dates. The last day counts too: the code works until that evening.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Conditions.</strong> The smallest purchase, how many times in all and how many times per customer. Leave them and the code works for everyone, without limits.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Trying it.</strong> Change the purchase amount in the coupon beside the form: the till counts the same way. If the code does not work for that purchase, it says why.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Afterwards">
        <HelpStep n={1}>
          <strong>Switching off.</strong> The switch in the list stops the code at once; its history stays.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Changing.</strong> <HelpKey>Edit</HelpKey>. The code itself and the kind of discount do not change; everything else does.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Deleting.</strong> Only a code nobody has used can be deleted. Switch off one that has been used.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Tip">
        For an ad, limit how many times the code can be used in all; for a first-purchase discount, set 1 time per customer.
      </HelpCallout>
    </div>
  )
}
