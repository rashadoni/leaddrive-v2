"use client"

/** The lead's card (/leads/[id], src/components/person-card/lead-card.tsx) — help article, English. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LeadDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A seller who works with new requests" goal="Open the card and see at once what to do now, what the lead wants and when to turn it into a deal">The card opens from the «Leads» list. What belongs to a section you cannot open (conversations or meetings, for example) is not shown.</HelpScenario>

      <HelpSection title="What the card is made of">
        <dl className="rounded-md border p-3">
          <HelpDef term="The lead's stage">The line under the name: New, Talked, Fits, Deal. Press a stage to change it.</HelpDef>
          <HelpDef term="Do this now">The card follows the lead's own way: answer, call, set a meeting, turn into a deal, open the deal. The rest waits below under «Then».</HelpDef>
          <HelpDef term="The score">How close the lead is to buying. Beside it is what raises and lowers it most. There is no number until it has been counted.</HelpDef>
          <HelpDef term="What they want">The interest from the request, the expected amount, the priority and your note.</HelpDef>
          <HelpDef term="History">The form, calls, messages, notes and tasks in one list. When the lead becomes a deal, the history moves to the contact too.</HelpDef>
          <HelpDef term="More about them">At the bottom: call analysis, what makes the score, a text and tasks by Da Vinci, and the mood.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Call and write down the result">
        <HelpStep n={1}>
          <p>Press <HelpKey>Call</HelpKey> and choose how to call.</p>
          <HelpCallout kind="see" label="What happens">The call goes from your phone. If the company has telephony, you can call from the browser, through the station, or let the AI call.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>After the talk press <HelpKey>We talked</HelpKey>, choose the result and press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The talk goes into the history and a new lead moves to «Talked». If the responsible seller or a manager chose the result, it also goes into the sales report.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If nobody picked up, press <HelpKey>No answer</HelpKey> and choose when to call again.</p>
          <HelpCallout kind="see" label="What happens">A task appears and reminds you in time. The stage stays: the card will offer the call again.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Turn it into a deal">
        <HelpStep n={1}>
          <p>Press the «Deal» stage or the <HelpKey>Turn into a deal</HelpKey> button.</p>
          <HelpCallout kind="see" label="What happens">A window opens with the name, the amount and the company filled in. If there is no company, it is created right there.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Check and confirm.</p>
          <HelpCallout kind="see" label="What happens">The contact and the deal are made and the deal opens. The lead's calls, messages and notes are seen on the contact's card too.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Work without leaving the card">
        <HelpStep n={1}>
          <p>Write an answer in the conversation and press <HelpKey>Send</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">It goes to the channel the lead wrote in. If the channel refuses it, the text stays in place with the reason.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Change the note in «What they want» and press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The note is kept on the lead itself and the whole team sees it.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press a day to set a meeting.</p>
          <HelpCallout kind="see" label="What happens">The «Meetings» window opens with that day's free times, the lead already chosen.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip"><p>Do not delete a lead that did not fit: <HelpKey>More</HelpKey> → <HelpKey>Mark as lost</HelpKey>. It stays in the list and asks for nothing; change the stage to bring it back.</p></HelpCallout>
      <HelpCallout kind="tip"><p>Opening the card for the first time? Press <HelpKey>How does it work?</HelpKey>: it walks through the parts.</p></HelpCallout>
      <HelpCallout kind="security"><p>Only a manager or an administrator can hand a lead to another seller. What was said in a recorded employee call is seen only by the manager and that employee.</p></HelpCallout>
    </div>
  )
}
