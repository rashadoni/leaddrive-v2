"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function TicketDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Whoever answers the customer" goal="Read the request, answer it and finish the matter">
        <p>The conversation refreshes itself, there is no need to reload.</p>
      </HelpScenario>
      <HelpSection title="The way of a request">
        <HelpStep n={1}><p>There are four steps at the top: <HelpKey>Came in</HelpKey>, <HelpKey>Taken</HelpKey>, <HelpKey>Answered</HelpKey>, <HelpKey>Solved</HelpKey>. The coloured one is where you are now.</p></HelpStep>
        <HelpStep n={2}><p>When the matter is finished, press <HelpKey>Solved</HelpKey>. If the customer disagrees, <HelpKey>Open again</HelpKey>.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Answering">
        <HelpStep n={1}><p>With <HelpKey>To the customer</HelpKey> chosen, the customer sees what you write. <HelpKey>A note to the team</HelpKey> is yellow and only colleagues see it.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Let Da Vinci write</HelpKey> prepares a draft. Read it, correct it and send it yourself.</p></HelpStep>
        <HelpStep n={3}><p>You can attach a file: a picture, PDF, Word or Excel, up to 10 MB each.</p></HelpStep>
      </HelpSection>
      <HelpSection title="With one press">
        <HelpStep n={1}><p>Steps you repeat often are tiles. A press first shows what will change, then you confirm.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>Record as a complaint</HelpKey> puts the request into the register of complaints. This cannot be undone.</p></HelpStep>
      </HelpSection>
      <HelpSection title="The blocks on the right">
        <HelpStep n={1}><p><HelpKey>Time</HelpKey> shows how much is left. <HelpKey>Who is on it</HelpKey> hands the request over with one press, and <HelpKey>Find the right person</HelpKey> picks somebody who knows.</p></HelpStep>
        <HelpStep n={2}><p>Under <HelpKey>More</HelpKey> is the former detailed form: subject, priority, category, calls and the knowledge base.</p></HelpStep>
      </HelpSection>
      <HelpCallout kind="tip"><p>You cannot write in a closed request. Open it again first.</p></HelpCallout>
    </div>
  )
}
