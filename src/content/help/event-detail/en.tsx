/**
 * Event card — help article (English). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function EventDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You run one event"
        goal="Invite the guests, collect the sign-ups, mark who came and count the money"
      >
        Open the event from the list. The status line stands at the top, four tiles under it, then the tabs with the details, the money and the guests.
      </HelpScenario>

      <HelpSection title="Invite the guests">
        <HelpStep n={1}>On the guests tab press <HelpKey>Add a guest</HelpKey> and choose people from your contacts or write them in. A guest on the list is <HelpKey>Invited</HelpKey> and takes no seat.</HelpStep>
        <HelpStep n={2}>Press <HelpKey>Send invitations</HelpKey>. The window says how many people get the letter and from which address. You can write more addresses right there.</HelpStep>
        <HelpStep n={3}>Check the subject and write your own text if you like. The letter adds the date, the place and the sign-up button itself.</HelpStep>
        <HelpStep n={4}>After sending, the window says how many letters went out, who refused e-mails and who has no address.</HelpStep>
        <HelpCallout kind="warning">Invitations leave only from your company’s mail. When it is not connected, no letters are sent and nobody is marked as invited. An administrator connects it in Settings → Company mail.</HelpCallout>
      </HelpSection>

      <HelpSection title="How a guest signs up">
        <p>The guest presses the button in the letter or opens the link, which <HelpKey>Sign-up link</HelpKey> copies. The page opens in your company’s language.</p>
        <p>After signing up the guest is <HelpKey>Confirmed</HelpKey> and gets a letter with a calendar file. The seat is taken at that moment. When the seats run out, sign-up closes by itself.</p>
        <p>A person who is neither in your contacts nor in your leads becomes a lead with the source «event». The mark next to the name leads to their card.</p>
      </HelpSection>

      <HelpSection title="Mark who came">
        <p>Choose <HelpKey>Came</HelpKey> or <HelpKey>Did not come</HelpKey> on the guest’s line. Attendance is counted from these marks.</p>
        <p>If you marked somebody as <HelpKey>Signed up</HelpKey> yourself, the button <HelpKey>Confirm those who signed up</HelpKey> confirms all of them at once and sends each a letter with a calendar file.</p>
      </HelpSection>

      <HelpSection title="Count the money">
        <p>After the event press <HelpKey>Edit</HelpKey> and fill in <HelpKey>Spent</HelpKey> and <HelpKey>Brought in</HelpKey> on the step <HelpKey>Budget & Tags</HelpKey>. Until then a dash stands instead of the result.</p>
      </HelpSection>

      <HelpSection title="What the page does not do">
        <p>It does not remind guests the day before and does not sync with Google Calendar by itself: the event gets into a calendar from the file in the letter or with the button <HelpKey>Calendar file</HelpKey>.</p>
      </HelpSection>
    </div>
  )
}
