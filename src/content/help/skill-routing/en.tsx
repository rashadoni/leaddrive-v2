"use client"

/** Written anew with the screens of 2026-12-27 (mock-up docs/mockups/service-desk): only what is on the page. */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function SkillRoutingHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="The support manager" goal="Make sure a request reaches somebody who knows">
        <p>A manager or an administrator makes changes here.</p>
      </HelpScenario>
      <HelpSection title="Try it first">
        <HelpStep n={1}><p>Choose a kind of request at the top. The page says at once who gets it.</p></HelpStep>
        <HelpStep n={2}><p>If there are several names, one of them gets it: whoever has the time and has solved more of these.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Who knows what">
        <HelpStep n={1}><p>On a person's card press what they do. Every press is saved at once.</p></HelpStep>
        <HelpStep n={2}><p>If somebody is away, turn the switch off: they get no new requests. The ones they already have stay with them.</p></HelpStep>
      </HelpSection>
      <HelpSection title="Queues">
        <p>The section below holds the queues: which request falls into which, and whether it is handed out by itself or by hand.</p>
      </HelpSection>
      <HelpCallout kind="tip"><p>If nobody knows it, the request is not lost: it goes to the freest one at work.</p></HelpCallout>
    </div>
  )
}
