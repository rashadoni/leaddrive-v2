"use client"

/**
 * «Purchase requests» — where buying for a customer order starts (English).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementRequestsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A salesperson or a purchasing officer" goal="Ask purchasing to buy what a customer order needs and pick the best supplier price">
        The Purchasing module must be on for your organization. Sales raises the request, purchasing collects prices; purchase prices are seen only by management, finance and purchasing.
      </HelpScenario>

      <HelpSection title="The whole way at a glance">
        <p>Sales agrees with the customer and adds products to the deal → requests a purchase → purchasing collects supplier quotes and picks the best → a purchase order is made from the quote → the order is approved by the limits, sent and received → the deal shows its real cost and margin. The video above walks through it end to end.</p>
      </HelpSection>

      <HelpSection title="What's on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="List">each request's number (PR-0001), title, deal, status and number of lines.</HelpDef>
          <HelpDef term="Filters"><HelpKey>Open</HelpKey>, <HelpKey>Draft</HelpKey>, <HelpKey>Ordered</HelpKey>, <HelpKey>Closed</HelpKey>, <HelpKey>All</HelpKey>.</HelpDef>
          <HelpDef term="Statuses">Draft → Sent to purchasing → In purchasing → Ordered → Closed; or Cancelled.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: a request from a deal">
        <HelpStep n={1}>
          <p>Open the deal, go to the <HelpKey>Purchasing</HelpKey> tab and press <HelpKey>Request purchase</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">A window opens with the deal's lines already filled in, units included; you can change quantities, remove a line, set the needed-by date and a note.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Keep <HelpKey>Send to purchasing now</HelpKey> ticked and press <HelpKey>Create</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The request appears with the status «Sent to purchasing» and purchasing is notified. For a request without a deal, this page has <HelpKey>New request</HelpKey>.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: suppliers write their prices themselves">
        <HelpStep n={1}>
          <p>Open the request and press <HelpKey>Ask for prices</HelpKey>. Tick the suppliers, pick the last day and press <HelpKey>Send</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">Whoever has an e-mail gets a letter with a link of their own at once. To the others send the link yourself with <HelpKey>WhatsApp</HelpKey>.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>The supplier opens the link without registering, writes the prices and sends them. They do not see the customer, the deal or the other suppliers.</p>
          <HelpCallout kind="see" label="What you'll see">The prices line up in the comparison by themselves and you get a notification. Until the last day they can be changed; the CRM reminds the silent ones itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>The block <HelpKey>Asking for prices</HelpKey> shows who answered, who opened it and is silent, who declined. There you can remind, add a supplier, attach a drawing or move the day.</p>
          <HelpCallout kind="see" label="What you'll see">Once the day is over answers are no longer taken. A new day opens the asking again.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: quotes and the order">
        <HelpStep n={1}>
          <p>Open the request and press <HelpKey>Take</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The top of the card says «Supplier prices are needed» and the request is yours. The dark band always says how the request stands, and its light button is what to do now.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Add quote</HelpKey>: pick the supplier, fill in <HelpKey>Lead time, days</HelpKey>, <HelpKey>Terms</HelpKey> and the <HelpKey>Price per unit</HelpKey> of every line.</p>
          <HelpCallout kind="see" label="What you'll see">The quote becomes a column of the table; each row's lowest price is highlighted green (only prices in one currency are compared), each quote's total is at the bottom. «2 of 3 lines» means the supplier did not price everything, so the total looks smaller.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press the light <HelpKey>Order from …</HelpKey> button — it offers the supplier who costs least for every line — or <HelpKey>Make order</HelpKey> under another quote, and confirm.</p>
          <HelpCallout kind="see" label="What you'll see">A draft purchase order is created and listed under «Orders from this request»; the request becomes «Ordered». When the supplier is late the band says so in red; when everything has arrived it offers to close the request.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">No need to delete a quote you don't want — press <HelpKey>Reject</HelpKey>, and <HelpKey>Restore</HelpKey> brings it back. Cancelling a request or closing it early is under <HelpKey>More</HelpKey>.</HelpCallout>

      <HelpCallout kind="warning">If the deal changes after the request was sent (quantity, line, a change the customer approved), the request is flagged «the deal changed — check» and purchasing is notified.</HelpCallout>

      <HelpCallout kind="security">Sales follows its own request but does not see supplier prices: «Prices are seen by management, finance and purchasing».</HelpCallout>
    </div>
  )
}
