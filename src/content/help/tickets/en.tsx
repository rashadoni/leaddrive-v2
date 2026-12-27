"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function TicketsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="Whoever answers customers, or their manager" goal="See who is waiting for an answer and answer in time">
        <p>The page refreshes itself: a new request appears within 20 seconds.</p>
      </HelpScenario>
      <HelpSection title="Everything at a glance">
        <HelpStep n={1}><p><HelpKey>The main thing now</HelpKey> shows the customer who has waited longest: what they wrote and how much time is left. <HelpKey>Answer</HelpKey> opens the request, <HelpKey>I will take it</HelpKey> gives it to you, <HelpKey>Next</HelpKey> goes to the next customer.</p></HelpStep>
        <HelpStep n={2}><p><HelpKey>The promised time</HelpKey> counts how many open requests are on time.</p></HelpStep>
        <HelpStep n={3}><p>Four shelves sort the requests: <HelpKey>These first</HelpKey>, <HelpKey>Waiting for our answer</HelpKey>, <HelpKey>We wait for the customer</HelpKey>, <HelpKey>Solved</HelpKey>. Press a shelf and only those requests stay below.</p></HelpStep>
      </HelpSection>
      <HelpSection title="What does the time bar say?">
        <p>Green: there is time. Orange: less than two hours are left. Red: the promised time has passed. Deadlines are set under <HelpKey>Response times</HelpKey>.</p>
      </HelpSection>
      <HelpSection title="Write down a new request">
        <HelpStep n={1}><p>If a customer called, press <HelpKey>New request</HelpKey> and fill in the subject, the category and the customer.</p></HelpStep>
        <HelpStep n={2}><p>Only the subject is required. The rest can be added later.</p></HelpStep>
      </HelpSection>
      <HelpSection title="The board and the list">
        <p>The buttons beside the search change the view. On the board a card can be dragged between columns; the list has filters and all the columns.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>Deleting removes a request for good. If the matter is finished, do not delete it: press <HelpKey>Solved</HelpKey> and the history stays.</p></HelpCallout>
    </div>
  )
}
