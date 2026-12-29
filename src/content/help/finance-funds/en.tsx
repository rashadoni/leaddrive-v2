"use client"

/** «Ayrılmış pul» (/finance/funds): what is free, an envelope and how it fills, what the bank sent (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceFundsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You answer for the company&apos;s money" goal="Know how much money is really free, and not spend the taxes and the salaries">
        Open <HelpKey>Designated funds</HelpKey> in the menu. At the top is what is free: what is on the accounts and in cash, less what you set aside. The money stays on your account, the CRM transfers nothing.
      </HelpScenario>

      <HelpSection title="Create an envelope">
        <HelpStep n={1}>
          <p>Press <HelpKey>New envelope</HelpKey> and choose what it is for: <HelpKey>Taxes</HelpKey>, <HelpKey>Salaries</HelpKey>, <HelpKey>Reserve</HelpKey> or another.</p>
          <HelpCallout kind="see" label="What you will see">For taxes and salaries the CRM suggests a sum itself, from the e-invoices and the months before. You can change it.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Write the sum and the day it is needed by. If it is needed every month, tick the box under the day.</p>
          <HelpCallout kind="see" label="What you will see">Without a day the CRM says when it will be full.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Under <HelpKey>How should it fill?</HelpKey> choose <HelpKey>A share of every payment</HelpKey>, <HelpKey>A sum every month</HelpKey> or <HelpKey>I will do it myself</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">On the right you see at once whether it will be full in time, or how much will be missing.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Create the envelope</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">It appears in the list. From now on a share of every new customer payment is set aside by itself.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Set aside and take out">
        <HelpStep n={1}>
          <p>Press <HelpKey>Set aside</HelpKey> or <HelpKey>Take out</HelpKey> on an envelope and write the sum.</p>
          <HelpCallout kind="see" label="What you will see">As you write you see how much will stay free. You cannot set aside more than there is.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Made a mistake? Press <HelpKey>Undo</HelpKey> in the message below.</p>
          <HelpCallout kind="see" label="What you will see">Everything is as it was. After ten minutes only an administrator can do it.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="When the bank sent a tax or the salaries">
        <HelpStep n={1}>
          <p>The CRM asks whether to take the sum out of the envelope. Press <HelpKey>Yes, take it</HelpKey> or <HelpKey>No, leave it</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The question is here and in “Bank”. Without an answer the CRM takes nothing.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>When you write a payment in “Accounts payable”, its envelope is already chosen. Not needed? Press <HelpKey>Do not take</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Undo the payment, and the money returns to the envelope too.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>The purchase is paid: the envelope says <HelpKey>Paid</HelpKey>. Close it, or press <HelpKey>Edit</HelpKey> and write a new aim.</p>
          <HelpCallout kind="see" label="What you will see">After its payment a monthly envelope starts saving for the next month by itself.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Open an envelope">
        <HelpStep n={1}>
          <p>Press the name of an envelope.</p>
          <HelpCallout kind="see" label="What you will see">How it filled month by month, how much there will be by its day, and where every sum came from.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>In <HelpKey>Fills by itself</HelpKey> switch the rule off or on.</p>
          <HelpCallout kind="see" label="What you will see">After it is switched on only new payments count.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>No longer needed? Press <HelpKey>Close the envelope</HelpKey>. An administrator does this.</p>
          <HelpCallout kind="see" label="What you will see">Its money is free again, the history stays.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>If the money is short a week before the day, the CRM tells the administrator. Free money is counted from the bank statement: without one this figure is not shown. Different currencies are never added together.</p>
    </div>
  )
}
