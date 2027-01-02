"use client"

/** MTM Live Map — concise guide for the read-only team monitoring page. */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function MtmmapHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You're a field operations manager or supervisor"
        goal="Understand where the team is now and inspect a past GPS trail only when you need it"
      >
        Open <HelpKey>MTM</HelpKey> → <HelpKey>Live Map</HelpKey>. This is a read-only monitoring
        page: it shows server-accepted locations and route information for your organization.
      </HelpScenario>

      <HelpSection title="Understand the page at a glance">
        <p>
          The employees are on the left, the map is on the right. Each row says without a press what the person is doing, whom he is going
          to, when he will be there and how many visits are done. The time is counted along the roads. Above the list are{" "}
          <HelpKey>Live</HelpKey> and <HelpKey>History</HelpKey>, the search, and the statuses with how many people are in each. Press a status to
          keep only them.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Live">Only a recent, server-accepted coordinate. Shown as a current location.</HelpDef>
          <HelpDef term="Last known">A delayed coordinate with its real age. It is never presented as live.</HelpDef>
          <HelpDef term="No GPS">The employee remains in the list, but there is no admissible map coordinate.</HelpDef>
          <HelpDef term="History">A date-specific GPS trail that you request explicitly.</HelpDef>
          <HelpDef term="Late">The route was not started by the hour in the settings, or the next customer will be reached more than 15 minutes later than planned. A stop with no planned time is never late.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: use Live mode">
        <HelpStep n={1}>
          <p>
            Keep <HelpKey>Live</HelpKey> selected and use the status filters or employee search to find
            a person. Press <HelpKey>Refresh</HelpKey> when you want the newest server result now.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The summary, compact employee list and map update together. Each row states whether its
            coordinate is live, last known or unavailable.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press an employee in the list or on the map.</p>
          <HelpCallout kind="see" label="What you'll see">
            His day opens under the map: when he is at the next customer, how much road is left, how many visits are done and all the
            stops in order. On the map the dark line is the way ahead, the pale one is behind him.{" "}
            <HelpKey>More</HelpKey> opens the day&apos;s events, his phone and links; <HelpKey>Call</HelpKey> rings him. On a break neither his place nor
            an arrival time is shown.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: inspect a GPS trail">
        <HelpStep n={1}>
          <p>Switch from <HelpKey>Live</HelpKey> to <HelpKey>History</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">
            History controls appear separately from live monitoring. Choose the employee and date,
            then explicitly request the trail.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Open the requested result to inspect the recorded points and replay.</p>
          <HelpCallout kind="see" label="What you'll see">
            The full-day trail belongs only to History mode. Returning to <HelpKey>Live</HelpKey>
            restores the current team view without carrying the old trail into it.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Buttons on the map">
        <p>
          <HelpKey>Layers</HelpKey> turn on customers, your own zones, names and the trail. <HelpKey>Address or point</HelpKey> shows who is
          nearest, <HelpKey>Ruler</HelpKey> measures a distance, <HelpKey>Full screen</HelpKey> opens the map wide. <HelpKey>Table</HelpKey> above the
          list turns it into a wide table with every column.
        </p>
      </HelpSection>

      <HelpCallout kind="warning">
        <p>
          A background-map failure is not a GPS failure. If CARTO/OSM tiles cannot load, the page says
          that the <strong>map background</strong> is unavailable and offers a retry. Employee names,
          GPS state, coordinate age and selection remain usable in the list. Conversely, a{" "}
          <strong>No GPS</strong> row means that employee has no admissible coordinate even if the
          background map is visible.
        </p>
      </HelpCallout>

      <HelpCallout kind="tip">
        <p>
          Trust the timestamp and GPS label, not just the marker. Old coordinates stay labelled as
          last known and never become a green live position simply because an employee is online.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          Locations, statuses, routes and events are limited to your organization. The page cannot
          edit an employee&apos;s location or route.
        </p>
      </HelpCallout>
    </div>
  )
}
