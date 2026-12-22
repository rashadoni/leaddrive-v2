"use client"

/** Loyalty module (src/app/(dashboard)/loyalty/builder/page.tsx): the forms ask one question at a time since 2026-12-22. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LoyaltyBuilderHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You run the loyalty program" goal="Set up the whole program on one page and see beforehand what a customer gets">
        Section: <HelpKey>Loyalty</HelpKey> → <HelpKey>Builder</HelpKey>. The tiles at the top are the parts of the program; the number says how many entries each holds.
      </HelpScenario>

      <HelpSection title="Starting">
        <HelpStep n={1}>
          <strong>The launch list.</strong> Seven steps, each with its state. The black button <HelpKey>Continue setup</HelpKey> opens the next one.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Quick start.</strong> A ready template makes a rule with one press: points for a purchase, a welcome gift, a birthday, a referral. With no tiers yet, it makes those too.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Trying it.</strong> Type an amount in the calculator on the right to see what each tier gets. Below it you can try a promo code.
        </HelpStep>
      </HelpSection>

      <HelpSection title="The parts">
        <HelpStep n={1}>
          <strong>Tiers, rules, promo codes, rewards.</strong> Press a tile and add: the form asks one thing at a time and shows what comes out.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Rewards.</strong> What the gift is, for how many points and how many there are. Customers take it at the till or in their account.
        </HelpStep>
        <HelpStep n={3}>
          <strong>Members.</strong> The program’s customers: search, tier and points.
        </HelpStep>
      </HelpSection>

      <HelpSection title="Settings for customers">
        <HelpStep n={1}>
          <strong>The customer gets the card themselves.</strong> An administrator switches it on and puts the QR at the till. The customer types a name and WhatsApp number and enters the code; the card opens. The “Signup bonus” rule gives the gift. Switch it off and the printed QR stops opening.
        </HelpStep>
        <HelpStep n={2}>
          <strong>Tell the customer in WhatsApp.</strong> Choose the number. The CRM sends the texts to Meta itself; nothing goes out until they are approved. Switching on sends nobody anything: customers hear about their next points. Every message says how to stop (STOP).
        </HelpStep>
        <HelpStep n={3}>
          <strong>Paying with points at the till.</strong> Write what one point is worth, for example 0.05 ₼. Left empty, points go to rewards only.
        </HelpStep>
        <HelpStep n={4}>
          <strong>Card protection.</strong> A code from the customer’s WhatsApp confirms a reward or a payment with points: 5 minutes, five tries. Without WhatsApp only an administrator can do it. One card gets points no more than five times a day.
        </HelpStep>
        <HelpStep n={5}>
          <strong>Show in customer portal.</strong> Customers see their points, tier and rewards in the portal.
        </HelpStep>
        <HelpStep n={6}>
          <strong>Auto-earn points on payment.</strong> A fully paid invoice gives points by the purchase rule. If you only use the till, skip this step.
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip" label="Tip">
        Whatever you save here works for customers at once. Keep what is not ready switched off.
      </HelpCallout>
    </div>
  )
}
