"use client"

/** The answers of a survey (/surveys/[id], src/components/surveys/survey-results.tsx) — help article, English. The names of buttons are the screen's own words. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveyDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Somebody who collects customers' feedback" goal="See who is unhappy, call at once, and understand what the answers say">Open a survey from the list. At the top is what to do now; below are the figures and every answer.</HelpScenario>

      <HelpSection title="What is on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="Do this now">How many customers gave a low score and have not been called yet. Answers of the last 45 days count; a customer somebody has spoken to leaves the queue.</HelpDef>
          <HelpDef term="How customers feel">Every score in one number. For the recommendation question it is the share of the happy minus the share of the unhappy (NPS), for other surveys the average score.</HelpDef>
          <HelpDef term="Who gave which score">How many people gave each score.</HelpDef>
          <HelpDef term="What they speak about">Words met in the comments of at least two people: green are the happy, red the unhappy.</HelpDef>
          <HelpDef term="How many answered">How many were asked and how many answered.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Call an unhappy customer">
        <HelpStep n={1}>
          <p>Press <HelpKey>Start with the first</HelpKey> or <HelpKey>Call</HelpKey> under an answer.</p>
          <HelpCallout kind="see" label="What happens">The customer's number opens. The call goes from your phone and, with telephony connected, from the browser.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>After the talk press <HelpKey>We talked</HelpKey>, choose the result and save.</p>
          <HelpCallout kind="see" label="What happens">The talk goes into the customer's card, the answer says «talked to», and the next unhappy one comes forward.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If nobody picked up, press <HelpKey>No answer</HelpKey> and choose a time.</p>
          <HelpCallout kind="see" label="What happens">A task appears. The customer stays among those waiting for a call.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Choose answers">
        <HelpStep n={1}>
          <p>Press a score's column or a word.</p>
          <HelpCallout kind="see" label="What happens">Only those answers stay below. <HelpKey>Show all</HelpKey> brings the list back.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>On a happy customer's answer press <HelpKey>Say thank you</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">Your WhatsApp opens with the text ready; you send it yourself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Open the card</HelpKey>.</p>
          <HelpCallout kind="see" label="What happens">The customer's card opens with the whole history.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Remind those who have not answered">
        <HelpStep n={1}>
          <p>Press <HelpKey>Remind</HelpKey> and confirm.</p>
          <HelpCallout kind="see" label="What happens">Those who got the invitation by e-mail and have not answered for two days get the same link once more. Nobody is reminded twice.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="The survey's settings">
        <dl className="rounded-md border p-3">
          <HelpDef term="When it sends itself">The survey goes by itself when a ticket is solved, a deal is won, a lead becomes a deal or an invoice is paid. One person is asked no more than once in 90 days.</HelpDef>
          <HelpDef term="Questions">Change the text, add questions and save. Earlier answers stay.</HelpDef>
          <HelpDef term="Statistics over time">Charts by day and channel.</HelpDef>
          <HelpDef term="Opted out">Those who do not want surveys. You can add an address or a number yourself.</HelpDef>
        </dl>
      </HelpSection>

      <HelpCallout kind="tip"><p>A customer who answered by the common link and gave no name cannot be called: «Send invitations» sends a personal link.</p></HelpCallout>
      <HelpCallout kind="tip"><p><HelpKey>Download the answers</HelpKey> saves every answer as a table.</p></HelpCallout>
      <HelpCallout kind="security"><p>If customers' numbers are hidden from you, they are not shown here either.</p></HelpCallout>
    </div>
  )
}
