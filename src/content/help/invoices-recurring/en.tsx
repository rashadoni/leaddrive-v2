"use client"

/** Invoices that write themselves — the list, the card, a new one (English; rewritten 2026-12-28 with the screens). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoicesRecurringHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You send the same customers the same invoice every month" goal="Set the invoice up once, so that it appears by itself from then on">
        Open <HelpKey>Invoices</HelpKey> and choose the view <HelpKey>Every month</HelpKey>. At the top you see how much will be invoiced by itself this month or the next, and on which days. Below are the customers.
      </HelpScenario>

      <HelpSection title="How to set up a new one">
        <HelpStep n={1}>
          <p>Press <HelpKey>New monthly invoice</HelpKey>, choose the customer and a service from the catalogue.</p>
          <HelpCallout kind="see" label="What you will see">The invoice itself is drawn beside it, the way the customer will get it.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Say which day you need it on: the 1st, the <HelpKey>Last day</HelpKey>, <HelpKey>Another day</HelpKey>, or another period.</p>
          <HelpCallout kind="see" label="What you will see">The block <HelpKey>This is how it goes</HelpKey> shows the nearest dates and the sum for a year.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Choose how it goes out: <HelpKey>Let it go by itself</HelpKey> or <HelpKey>I look first</HelpKey>, and press <HelpKey>Create</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">If the first invoice falls on today, it appears at once. “I look first” means a draft and a notification to you: nothing reaches the customer without you.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How to raise prices for many at once">
        <HelpStep n={1}>
          <p>Press <HelpKey>Raise prices</HelpKey>, choose the per cent and the month the new price starts from.</p>
          <HelpCallout kind="see" label="What you will see">Each customer shows the old sum and the new one. Untick those the raise does not concern.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>To let customers know in advance, keep the tick <HelpKey>Let the customers know by letter: the new price and from which month</HelpKey>. <HelpKey>See the letter</HelpKey> opens the text.</p>
          <HelpCallout kind="see" label="What you will see">The letter goes from your company&apos;s mail. Those with no address are marked “no email”. Invoices already made do not change.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The customer’s card: one invoice after another">
        <HelpStep n={1}>
          <p>Press <HelpKey>Open</HelpKey> in the customer&apos;s row. Every month is a tile: paid, late, a draft, or still ahead.</p>
          <HelpCallout kind="see" label="What you will see">Press a tile, and the number, the days and a button appear under it: <HelpKey>Remind</HelpKey> for a late one, <HelpKey>Check and send</HelpKey> for a draft.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Change the price</HelpKey> asks for the new sum of the invoice and the month it holds from.</p>
          <HelpCallout kind="see" label="What you will see">Until that month the invoices keep the old price. If you change your mind, press <HelpKey>Cancel it</HelpKey> beside the new price.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>The button “Skip January” takes out the nearest invoice only; the next one comes on its day.</p>
          <HelpCallout kind="see" label="What you will see">You can bring it back until the day comes.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Stop</HelpKey> ends new invoices, <HelpKey>Resume</HelpKey> goes on from the nearest day.</p>
          <HelpCallout kind="see" label="What you will see">The months it stood still do not pile up. Invoices already made stay.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="How long it goes on">
        <HelpStep n={1}>
          <p>Under <HelpKey>Until when?</HelpKey> choose <HelpKey>Until I stop it</HelpKey>, <HelpKey>Until a date</HelpKey> or <HelpKey>A number of invoices</HelpKey>.</p>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">Invoices of a contract stand in the same list. Their price and end belong to the contract, so here you can only look, and <HelpKey>Open the contract</HelpKey> takes you to it.</HelpCallout>
      <HelpCallout kind="security">The list is seen by those who have “Finance”. Whoever writes invoices can set one up, change and stop it; an administrator can delete it.</HelpCallout>
    </div>
  )
}
