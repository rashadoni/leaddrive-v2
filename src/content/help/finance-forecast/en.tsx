"use client"

/** «Pul proqnozu» (/finance/forecast): the thirteen weeks, what can be done, «what if» and Monday's letter. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceForecastHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You look after the company's money" goal="See ahead which week the money runs short">
        Open <HelpKey>Cash flow forecast</HelpKey> in the menu. The top says which week is the hardest and how much will be missing.
      </HelpScenario>

      <HelpSection title="Reading the 13 weeks">
        <HelpStep n={1}>
          <p>Upload the latest bank statement in <HelpKey>Bank</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The forecast begins with its balance. With no statement the CRM names no sum.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press any column.</p>
          <HelpCallout kind="see" label="What you will see">Its week opens below: who pays you, whom you pay and by which document. A line marked «≈» is the average of the last 3 months, with no document yet.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Choose the <HelpKey>Reserve</HelpKey> with − and +.</p>
          <HelpCallout kind="see" label="What you will see">Weeks that leave less than that turn yellow.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What to do about a hard week">
        <HelpStep n={1}>
          <p>Under <HelpKey>What can be done?</HelpKey> press <HelpKey>Count</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The columns change: you see what happens if a debt is collected or a supplier waits. Nothing is paid or written.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Open the invoice or the payment by the link beside it.</p>
          <HelpCallout kind="see" label="What you will see">The work is done there: you remind the customer or change the day.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What if…">
        <HelpStep n={1}>
          <p>Open <HelpKey>What if…</HelpKey>, choose a branch, a loan or a new employee and type the figures.</p>
          <HelpCallout kind="see" label="What you will see">Three scenarios appear: income as you expect, a little more and much less. You see in how many months it pays back and which week the money runs short.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Monday letter">
        <HelpStep n={1}>
          <p>Press <HelpKey>Monday letter</HelpKey>, choose who gets it and switch it on.</p>
          <HelpCallout kind="see" label="What you will see">A one-page letter goes every Monday at 8 in the morning. <HelpKey>Send it to me now</HelpKey> sends it at once, to you only.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>A late debt is not in the forecast: until the money comes it cannot be relied on. Different currencies are never added.</p>
    </div>
  )
}
