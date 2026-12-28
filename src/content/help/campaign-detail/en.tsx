"use client"

/**
 * The card of one campaign, /campaigns/[id] — help article (English).
 * The list, the wizard and the form are in the "campaigns" article.
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function CampaigndetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You work with campaigns"
        goal="Open one campaign, check it, send it and see the result"
      >
        The card opens when you press a campaign in the list. The dark band at the top says how the campaign stands and offers the next step. The details are below.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <p>On the right of the band: how many people will get the campaign (or already did), when it goes and the budget. At the bottom of the band is its way: draft, planned, sending, sent.</p>
        <p>Below the band: what people will get, who the recipients are, the money and the facts about the campaign. The results appear on top once it is sent.</p>
      </HelpSection>

      <HelpSection title="Check and send">
        <HelpStep n={1}>
          <p>Read the block <HelpKey>What people will get</HelpKey>. It holds the subject and the letter or message itself.</p>
          <HelpCallout kind="see" label="What you see">With no text, the card says “Add the text of the campaign” and shows what would go now.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Look at the block of recipients.</p>
          <HelpCallout kind="see" label="What you see">How many people will get it, and why the others will not: no address, unsubscribed, repeated address.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Send</HelpKey> and confirm: <HelpKey>Yes, send</HelpKey>.</p>
          <HelpCallout kind="see" label="What you see">The card names the number of people and the channel. What is sent cannot be taken back. If it cannot be sent, you see the reason and the campaign stays a draft.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Set a time">
        <HelpStep n={1}>
          <p>Press <HelpKey>Set a time</HelpKey>, choose the day and the hour and confirm.</p>
          <HelpCallout kind="see" label="What you see">The campaign goes by itself at that time, once. Until then you can move it, send it at once or press <HelpKey>Do not send</HelpKey>, which makes it a draft again.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>A date written only in the form does not send the campaign.</p>
          <HelpCallout kind="see" label="What you see">The card says so. Press <HelpKey>Set a time</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Results">
        <p>Sent, opens, clicks and bounces, each with its share of the sent. Unsubscribes and spam are below.</p>
        <p>Opens, clicks, bounces and spam are recorded for e-mails only. For SMS, WhatsApp and Telegram you see “—”, not a zero.</p>
        <p>In an A/B test the variants stand side by side. When the test time is over, the CRM sends the better one to the rest by itself.</p>
      </HelpSection>

      <HelpSection title="WhatsApp: the check and sending by days">
        <p>Before the sending a check opens: how Meta rates your number, how many people you can write to in a day and who has not written to you yet. A large list is better sent in parts, by days.</p>
        <p>If Meta limits the number, the sending pauses by itself and the card names the reason. <HelpKey>Continue</HelpKey> sends to the rest, <HelpKey>End</HelpKey> finishes the campaign. This lowers the risk of a block but gives no guarantee: Meta decides.</p>
      </HelpSection>

      <HelpSection title="Edit, copy, delete">
        <p><HelpKey>Edit</HelpKey> changes a draft. A letter made in the wizard opens with <HelpKey>Open in the wizard</HelpKey>.</p>
        <p>In a campaign that has gone, only the name, the description and the budget change, under <HelpKey>More</HelpKey>. To send it again, press <HelpKey>Make a copy</HelpKey>: a new draft appears with the same text and recipients.</p>
        <p>Deleting is under <HelpKey>More</HelpKey>. The campaign is deleted for good, with its results. A started WhatsApp campaign cannot be deleted.</p>
      </HelpSection>

      <HelpCallout kind="tip"><p><HelpKey>Scheme</HelpKey> at the bottom is a drawing for your team. It does not affect who gets the campaign or what is sent.</p></HelpCallout>
      <HelpCallout kind="security"><p>You see only your own company&apos;s campaigns. The buttons are shown to those allowed to change campaigns.</p></HelpCallout>
    </div>
  )
}
