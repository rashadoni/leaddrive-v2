"use client"

/** Payment reminders from the company's own WhatsApp number (2026-12-28, docs/mockups/whatsapp-reminders). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function InvoiceWhatsappHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Your customers forget to pay" goal="A reminder that goes by itself from the company's WhatsApp number">
        Above the list of customer invoices press <HelpKey>WhatsApp reminders</HelpKey>.
      </HelpScenario>

      <HelpSection title="Switch it on">
        <HelpStep n={1}>
          <p>Pick the number, look at the days and press <HelpKey>Switch on</HelpKey>. An administrator does this.</p>
          <HelpCallout kind="see" label="What you will see">Meta checks the text: usually minutes, sometimes a day. You are told when it is approved. Until then reminders go by letter.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Move a day with the buttons under it; <HelpKey>Add a day</HelpKey> adds one.</p>
          <HelpCallout kind="see" label="What you will see">The days are for new invoices. Change those of an older invoice on its own page.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Send a trial to me</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The message comes to the number in your profile. It is not counted as a reminder.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="When the customer answers">
        <HelpStep n={1}>
          <p>You are notified and the invoice moves to <HelpKey>Answered</HelpKey>. <HelpKey>Answer</HelpKey> opens the conversation.</p>
          <HelpCallout kind="see" label="What you will see">The CRM writes no more about this invoice by itself and waits for you.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>On the invoice choose <HelpKey>In 3 days</HelpKey>, <HelpKey>In a week</HelpKey> or <HelpKey>Do not write again</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">On the day you chose the reminder goes again, unless it is paid.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Hold one reminder back">
        <HelpStep n={1}>
          <p>In <HelpKey>Going today</HelpKey> press <HelpKey>Do not send</HelpKey> beside the invoice. Changed your mind? Press <HelpKey>Let it go</HelpKey>.</p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Who gets a letter instead">
        <HelpStep n={1}>
          <p>A customer without WhatsApp, without a number, or who wrote STOP gets a letter.</p>
          <HelpCallout kind="see" label="What you will see">The reason stands beside the invoice. Correct the number on the customer&apos;s card.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">The words cannot be changed: Meta approves them as a service text, about 4 qəpik a message. Meta charges your WhatsApp account.</HelpCallout>
      <HelpCallout kind="security">An administrator switches it on and off. Administrators, managers and finance send and hold reminders. Only those with the Inbox read the customer&apos;s words.</HelpCallout>
    </div>
  )
}
