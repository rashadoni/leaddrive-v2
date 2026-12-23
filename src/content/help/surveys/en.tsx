/**
 * Surveys — help article (English). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SurveysHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You want to know whether clients are satisfied"
        goal="Create a survey, send it to the right people and see the score"
      >
        The page opens from the Marketing menu. Every survey has a card: how many answers it has and what score.
      </HelpScenario>

      <HelpSection title="Create a survey">
        <HelpStep n={1}>Press <HelpKey>New survey</HelpKey>, write the name and choose the kind. The client sees the name in the letter and on the survey’s page.</HelpStep>
        <HelpStep n={2}>NPS asks whether people would recommend you, from 0 to 10. CSAT asks whether the client is satisfied, from 1 to 5. CES asks whether it was easy, from 1 to 7.</HelpStep>
        <HelpStep n={3}>Press <HelpKey>Create</HelpKey>, then <HelpKey>Start</HelpKey> on the card: until the survey is started its link does not open.</HelpStep>
        <HelpCallout kind="tip">The ready-made question and the thanks are written in your company’s language. Change the words and add questions on the survey’s own page.</HelpCallout>
      </HelpSection>

      <HelpSection title="Send it">
        <HelpStep n={1}>Press <HelpKey>Send invites</HelpKey> and choose to whom: a segment, all active contacts, or addresses you write.</HelpStep>
        <HelpStep n={2}>The window says at once how many people will get the survey and whom we leave alone: those asked or answered in the last 90 days and those who refused messages.</HelpStep>
        <HelpStep n={3}>Press <HelpKey>Send</HelpKey>. Keep the window open while it sends: at the end it says how many went out.</HelpStep>
        <HelpCallout kind="warning">Letters leave only from your company’s mail. When it is not connected, the window offers to connect it. Every SMS is paid.</HelpCallout>
      </HelpSection>

      <HelpSection title="Whose answer it is">
        <p>The invitation carries a personal link. By it the CRM knows who answered and about which ticket, and the client writes nothing about themselves. Opening it again changes the same answer instead of adding a second one.</p>
        <p><HelpKey>Copy the link</HelpKey> gives a shared link for a website or a QR code. Who answered by it is known only when the person writes their e-mail.</p>
      </HelpSection>

      <HelpSection title="What the card shows">
        <p>An NPS shows an index from −100 to 100: the share of those who would recommend you minus the share of those who would not. The other surveys show the average score.</p>
      </HelpSection>
    </div>
  )
}
