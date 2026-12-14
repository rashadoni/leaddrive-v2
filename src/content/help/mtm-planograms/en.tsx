"use client"

/**
 * Planogram — help (English).
 */
import { HelpCallout, HelpKey, HelpScenario, HelpSection } from "@/components/help/help-content"

export default function MtmPlanogramsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You look after store shelves" goal="Show agents how a shelf should stand and check it by photos">
        Lay the shelf out once, agents open it on the phone during a visit, and you see their photo beside the planogram.
      </HelpScenario>

      <HelpSection title="Lay a shelf out">
        <p>Press <HelpKey>New planogram</HelpKey> and name it. In <HelpKey>Department or brand</HelpKey> say which shelf this is: the agent finds it in the store by that name. A press on a product on the left puts it on the shelf; drag it with the mouse where you need it. <HelpKey>Facings</HelpKey> is how many packs stand side by side. Changes are saved by themselves.</p>
        <HelpCallout kind="tip">Photograph a product from the front on a white background: the background is removed, and when you type the width, the height follows from the photo.</HelpCallout>
      </HelpSection>

      <HelpSection title="Sizes and automatic layout">
        <p>Every shelf has a height: a taller product cannot stand on it. When the product and the shelf have a depth, you see how many packs a full shelf needs.</p>
        <p><HelpKey>Arrange automatically</HelpKey> asks which products to take and shows the result at once. Products marked <HelpKey>Main product</HelpKey> go to eye level and take more room. If you do not like it, press <HelpKey>Undo</HelpKey>.</p>
      </HelpSection>

      <HelpSection title="Send it to stores">
        <p><HelpKey>Publish</HelpKey> asks for stores: a whole category or a single store. The agents who serve them are notified, and the planogram opens in a store visit with the <HelpKey>Planogram</HelpKey> button.</p>
        <p>If you change something later, agents keep seeing the old layout until you press <HelpKey>Publish</HelpKey> again.</p>
      </HelpSection>

      <HelpSection title="What the agent does on the phone">
        <p>They start the visit in the store and press <HelpKey>Planogram</HelpKey>. Then three steps: a photo of the shelf as it is, arranging it like the picture, and one more photo after.</p>
        <p>Next to a product the store does not have they press <HelpKey>Missing</HelpKey>, and if there are not enough, <HelpKey>Too few</HelpKey>; the rest counts as in place. <HelpKey>Done</HelpKey> sends the photos and marks to the office. Without internet they go by themselves later.</p>
        <HelpCallout kind="tip">The button is in LeadDrive Route Field 3.13.0 and newer.</HelpCallout>
      </HelpSection>

      <HelpSection title="Check a photo">
        <p>On the <HelpKey>Check</HelpKey> tab the photo stands beside the planogram. The agent’s marks are already there; change them if they are wrong. The <HelpKey>Before</HelpKey> and <HelpKey>After</HelpKey> photos show what the agent fixed. Press the product that is not in its place: <HelpKey>Missing</HelpKey>, <HelpKey>Too few</HelpKey> or <HelpKey>Another product</HelpKey>.</p>
        <p><HelpKey>Accept</HelpKey> records the result. <HelpKey>Ask for a fix</HelpKey> sends the agent a task. A dark photo or a shelf cut off does not count in the results.</p>
        <HelpCallout kind="tip">If products are hard to find on the photo, press <HelpKey>Lay the planogram over the photo</HelpKey> and pull the four points to the shelf’s corners.</HelpCallout>
      </HelpSection>

      <HelpSection title="Share of shelf">
        <p>While checking a photo press <HelpKey>Count share of shelf</HelpKey> and enter how many facings competitors have on it and how many of yours stand outside the plan. Your own product outside the plan counts as yours. Counting is optional: without it the share is simply not shown in the results.</p>
      </HelpSection>

      <HelpSection title="The week">
        <p><HelpKey>Results</HelpKey> takes each store’s last checked photo, starts with the weakest and shows what is missing most often. <HelpKey>Give a task</HelpKey> sends a task to the agent of every store where the product is missing.</p>
        <HelpCallout kind="warning">The percentage comes from the agent’s marks and yours: the system does not recognise products on a photo by itself.</HelpCallout>
      </HelpSection>
    </div>
  )
}
