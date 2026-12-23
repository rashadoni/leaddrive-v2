/**
 * Events — help article (English). The names of buttons and fields are the screen's own words (messages, the module's namespace).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function EventsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You run conferences, webinars or customer meetings"
        goal="Create an event, gather the guests and see how it ended"
      >
        The page opens from the Marketing menu. It has two tabs: <HelpKey>List</HelpKey> and <HelpKey>Analytics</HelpKey>.
      </HelpScenario>

      <HelpSection title="Create an event">
        <HelpStep n={1}>Press <HelpKey>New Event</HelpKey>. The window has three steps.</HelpStep>
        <HelpStep n={2}><HelpKey>Basic Info</HelpKey>: the name, the description, the type and the status. Guests see the description: it stands in the invitation and on the sign-up page.</HelpStep>
        <HelpStep n={3}><HelpKey>Location & Time</HelpKey>: the start and the end, the address or the link of an online meeting, <HelpKey>How many seats</HelpKey>. An empty number of seats means no limit.</HelpStep>
        <HelpStep n={4}><HelpKey>Budget & Tags</HelpKey>: the budget, the expected revenue and tags. Press <HelpKey>Create</HelpKey>.</HelpStep>
        <HelpCallout kind="tip">You write the time by your own clock. Guests see it by your company’s clock, in the letter and on the sign-up page.</HelpCallout>
      </HelpSection>

      <HelpSection title="Find an event">
        <p>The status buttons and the search by name leave what you need on the list. Press a card to open the event: the guests, the invitations and the money are there.</p>
      </HelpSection>

      <HelpSection title="How the events went">
        <p>The <HelpKey>Analytics</HelpKey> tab counts your own data only: for 90 days, a year or all time.</p>
        <p><HelpKey>Signed up</HelpKey> is who signed up. <HelpKey>Came</HelpKey> is who you marked as having come. When nobody is marked, a dash stands instead of a number.</p>
        <p><HelpKey>Result</HelpKey> is what the event brought in minus what it cost. You write both amounts in the event itself once it is over.</p>
      </HelpSection>

      <HelpSection title="Who can do what">
        <p>Administrators and managers create and edit events, administrators delete them. Everybody else sees the events without the buttons they may not use.</p>
      </HelpSection>
    </div>
  )
}
