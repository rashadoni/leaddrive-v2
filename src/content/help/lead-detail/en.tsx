"use client"

/** The lead's card (/leads/[id], src/components/person-card/lead-card.tsx) — help article, English. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function LeadDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A seller who works with new requests" goal="Open the card and see at once what to do now, what the lead wants and when to turn it into a deal">The card opens from the «Leads» list. What belongs to a section you cannot open (conversations or meetings, for example) is not shown.</HelpScenario>

      <HelpSection title="What the card is made of">
        <dl className="rounded-md border p-3">
          <HelpDef term="The dark band">Who this is, how long they have waited and what they wrote in their own words. There is one main button: answer, call, set a meeting, turn into a deal or open the deal.</HelpDef>
          <HelpDef term="The lead's stage">The arrows under the band: New, Talked, Fits, Deal. Press an arrow to change the stage.</HelpDef>
          <HelpDef term="The score">How close the lead is to buying. «Why?» shows the reasons: every lead is given 30 points, and the phone, the talk, the money and how fresh the request is add to them or take away. There is no number until it has been counted.</HelpDef>
          <HelpDef term="Six blocks">What they want, the reasons of the score, tasks, conversation, meeting and Da Vinci's help. A section you cannot open has no block here.</HelpDef>
          <HelpDef term="The strip of facts">Who is responsible, the company, where the lead came from, since when it is here and the permission to call.</HelpDef>
          <HelpDef term="History">The form, calls, messages, notes and tasks in one list. When the lead becomes a deal, the history moves to the contact too.</HelpDef>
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
          <p>In «What they want» write the amount, choose the priority, add a note and press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The amount is saved when you leave the field, the priority at once. The note is kept on the lead itself and the whole team sees it.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>If there are no messages yet, choose a ready text and press <HelpKey>Open WhatsApp</HelpKey> or <HelpKey>Write a letter</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The text opens in your own WhatsApp or mail and you send it yourself. If the lead has written, your answer goes from the block to the same channel; if the channel refuses it, the text stays in place with the reason.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>For a meeting choose a day, then a free hour, and press <HelpKey>Book</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The meeting is booked for this lead and appears in «Meetings». <HelpKey>More options</HelpKey> lets you choose the host, extras and a note.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>To have the score checked by Da Vinci press <HelpKey>Recalculate with Da Vinci</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">Da Vinci reads the request, sets the score and the chance of a sale and says why. This score stands until the lead is changed.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>In «Let Da Vinci help» choose one: a letter, tasks, the calls, the mood or an opinion.</p>
          <HelpCallout kind="see" label="What happens">It opens below. Nothing is sent or created until you do it yourself.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip"><p>Do not delete a lead that did not fit: <HelpKey>More</HelpKey> → <HelpKey>Mark as lost</HelpKey>. It stays in the list and asks for nothing; change the stage to bring it back.</p></HelpCallout>
      <HelpCallout kind="tip"><p>Opening the card for the first time? Press <HelpKey>More</HelpKey> → <HelpKey>How does it work?</HelpKey>: it walks through the parts.</p></HelpCallout>
      <HelpCallout kind="security"><p>Only a manager or an administrator can hand a lead to another seller. What was said in a recorded employee call is seen only by the manager and that employee.</p></HelpCallout>
    </div>
  )
}
