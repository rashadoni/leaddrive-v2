/**
 * Survey card — help article (English). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveyDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You run one survey"
        goal="Read the answers, change the questions and switch on sending that happens by itself"
      >
        Open the survey from the list. The figures for the chosen time stand at the top, the settings and the answers below.
      </HelpScenario>

      <HelpSection title="Read the answers">
        <p>In <HelpKey>Recent responses</HelpKey> every answer has the score, the client’s name and the comment. The name leads to the client’s card, the ticket number to the ticket.</p>
        <p>There is no name when the person answered by the shared link and did not introduce themselves.</p>
        <p>When somebody gives an NPS from 0 to 6, administrators, managers and support get a notification and a letter with the score and the comment at once.</p>
      </HelpSection>

      <HelpSection title="Send by itself">
        <HelpStep n={1}>In <HelpKey>When to send by itself</HelpKey> tick the events: <HelpKey>When a ticket is resolved</HelpKey>, <HelpKey>When a deal is won</HelpKey>, <HelpKey>When a lead becomes a deal</HelpKey>, <HelpKey>When an invoice is paid</HelpKey>.</HelpStep>
        <HelpStep n={2}><HelpKey>Also by SMS</HelpKey> sends the same link by SMS too. SMS are paid.</HelpStep>
        <HelpStep n={3}>Press <HelpKey>Save</HelpKey>.</HelpStep>
        <HelpCallout kind="tip">A survey asks one person at most once in 90 days, and about each ticket once, even when the ticket is opened again.</HelpCallout>
      </HelpSection>

      <HelpSection title="Change the questions">
        <p>In <HelpKey>Questions</HelpKey> edit the text, add questions and mark the required ones, then press <HelpKey>Save the questions</HelpKey>. The earlier answers stay.</p>
      </HelpSection>

      <HelpSection title="Whom not to write to">
        <p><HelpKey>Unsubscribes</HelpKey> are those who pressed «Unsubscribe» in a letter or answered STOP to an SMS. Add an address or a phone yourself when a client asked for it another way.</p>
      </HelpSection>

      <HelpSection title="Download">
        <p><HelpKey>Export CSV</HelpKey> saves all the answers as a table.</p>
      </HelpSection>
    </div>
  )
}
