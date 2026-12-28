"use client"

/** The contact's card (/contacts/[id], src/components/person-card) — help article, English. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function ContactdetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A manager who looks after a customer" goal="Open the card and know at once what to do now, how things stand and what happened before">The card opens from the «Contacts» list. What it shows depends on your rights: another section's data (invoices or conversations, for example) appears only when that section is open to you.</HelpScenario>

      <HelpSection title="What the card is made of">
        <dl className="rounded-md border p-3">
          <HelpDef term="The customer's path">The line at the bottom of the dark band: the main turns from the first request to today. The last point is where you stand now.</HelpDef>
          <HelpDef term="Do this now">The large line and the light button in the dark band: the most important thing, chosen by the card, and why. The order: an unhappy review, an unanswered question, an overdue ticket, a debt, a silent quote, a task, a birthday. The rest wait under it in «Then», and you may press them without waiting.</HelpDef>
          <HelpDef term="A number from 0 to 100">How things stand. The reasons are written beside it: when a reason is gone, the number rises. There is no number while nothing has happened with the customer yet.</HelpDef>
          <HelpDef term="Blocks under the band">Conversation, reviews, money, quote, deals, tasks, meetings, contract, loyalty. What is empty is not shown and can be added from «Not yet, you can add».</HelpDef>
          <HelpDef term="History">Calls, messages, sales, payments, meetings and reviews in one list. If the person was a lead before, the records of that time are here too.</HelpDef>
          <HelpDef term="More about them">At the bottom: contracts, identity document, website actions, activity in 3 months, what to offer.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Call and write down the result">
        <HelpStep n={1}>
          <p>Press <HelpKey>Call</HelpKey> and choose the number.</p>
          <HelpCallout kind="see" label="What happens">The call goes from your phone or, when the company has telephony, from the browser or the station.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>After the talk press <HelpKey>We talked</HelpKey>, mark what you agreed on and press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The talk goes into the history, the number is updated and the card shows the next thing to do. A note is optional.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If nobody answered, press <HelpKey>No answer</HelpKey> and choose when to call again.</p>
          <HelpCallout kind="see" label="What happens">A task is made and you are reminded in time. It does not count as a talk: the card will remind you of the call again.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Work right on the card">
        <HelpStep n={1}>
          <p>In the conversation press a ready phrase or write your own, then <HelpKey>Send</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The answer goes to the channel the customer wrote in. If the channel refuses it, the text stays and the reason is written. After 24 hours WhatsApp takes only a template: send it from the whole conversation.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press a bar of the deal.</p>
          <HelpCallout kind="see" label="What happens">The stage changes. A winning stage asks first. If the stage has its own rules, the card says what is missing.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press the circle of a task, or write a new one and choose the day.</p>
          <HelpCallout kind="see" label="What happens">A finished task is struck through; press again to put it back.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>In the money block press <HelpKey>Record a payment</HelpKey> or <HelpKey>Remind</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The payment is written to the invoice. «Remind» sends the invoice to the customer's e-mail again: you see the address before it goes.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Press a day for a meeting.</p>
          <HelpCallout kind="see" label="What happens">The Meetings window opens with that day's free times and the customer already filled in.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Correct the details"><p>Press <HelpKey>Edit</HelpKey> at the top right. Search for the company, or create it right there. Beside an empty field, such as <HelpKey>Add the birthday</HelpKey>, there is a button that opens the same window.</p></HelpSection>

      <HelpCallout kind="tip"><p>Opening the card for the first time? Press <HelpKey>More</HelpKey> at the top right, then <HelpKey>How does it work?</HelpKey>, and it shows its parts one by one. The question mark beside a block's name says what the block is.</p></HelpCallout>
      <HelpCallout kind="warning"><p>The number is built only from what the card shows: reviews, unanswered questions, debt, open tickets and the last contact. It is not an opinion of AI and is never sent to the customer.</p></HelpCallout>
      <HelpCallout kind="security"><p>Which fields you see and change depends on your role. The whole identity document is seen only by those who may change contacts; others see the last three characters of the FİN. What was said on an employee's recorded call is seen only by the manager and that employee.</p></HelpCallout>
    </div>
  )
}
