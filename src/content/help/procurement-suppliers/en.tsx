"use client"

/**
 * «Suppliers» — the companies you buy from (English).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function ProcurementSuppliersHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="A purchasing officer" goal="Keep suppliers in one place and link them to products">
        A supplier is a company too, with contacts, files and history, but it stays out of the client lists. Adding and importing is purchasing work.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <dl className="rounded-md border p-3">
          <HelpDef term="List">every supplier is a tile: how you stand to them, their stars, whether a paper runs out. Press it to open the card.</HelpDef>
          <HelpDef term="Search">«Search by name, VÖEN, phone or e-mail».</HelpDef>
          <HelpDef term="Filters"><HelpKey>Active</HelpKey>, <HelpKey>Inactive</HelpKey>, <HelpKey>All</HelpKey>.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: add a supplier">
        <HelpStep n={1}>
          <p>Press <HelpKey>Add supplier</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The VÖEN comes first in the window, and the cursor is already in it.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Type the 10 digits of the VÖEN. There is nothing to press: the program takes the name, director, city and address from the tax registry.</p>
          <HelpCallout kind="see" label="What you'll see">Whether the company is active and pays VAT. Fields that came from the registry say “from the registry”; what you typed yourself is left alone.</HelpCallout>
          <HelpCallout kind="tip">If you already have a supplier with this VÖEN, the window says so and shows <HelpKey>Open the card</HelpKey>. A foreign company has no VÖEN: leave the field empty and type the name yourself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Add the phone and e-mail, put the payment terms in the notes and press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The supplier appears in the list; its e-mail is later used to send the order PDF.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: import from Excel">
        <HelpStep n={1}>
          <p>Press <HelpKey>Import from Excel</HelpKey> and pick an .xlsx or .csv file with <HelpKey>Choose file</HelpKey> (column names in the first row).</p>
          <HelpCallout kind="see" label="What you'll see">The columns are recognised — «Ad / Name», «VÖEN», «Phone», «E-mail» — and you see which column goes to which field; change it if needed.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Check</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">You see how many suppliers will be added, duplicates and rows with errors — nothing is written yet.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Import</HelpKey>.</p>
          <HelpCallout kind="see" label="What you'll see">The new suppliers are added; existing ones (same VÖEN or name) are skipped.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Supplier and product">
        <p>In the «Purchase» block of a product card you choose the default supplier — with the purchase price and lead time. When the product is added to a deal, its purchase price becomes the line&apos;s planned cost.</p>
      </HelpSection>

      <HelpSection title="The card of a supplier">
        <p>One sentence on top says how you stand to this supplier and what to do now.</p>
        <HelpStep n={1}>
          <p><HelpKey>Check in the tax registry</HelpKey></p>
          <HelpCallout kind="see" label="What you will see">The registry is asked by VÖEN: active, VAT, risk list, director, changes, debt.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Ask for papers</HelpKey></p>
          <HelpCallout kind="see" label="What you will see">A letter with a link goes to the supplier. They take a photo and send it themselves; you press “Accept” or “Send back”. We remind you a month before a paper runs out.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Approve</HelpKey></p>
          <HelpCallout kind="see" label="What you will see">Orders may go to this supplier. If something is not in order we ask why. After “Close them” no new orders or requests for prices go.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>Write a price</HelpKey></p>
          <HelpCallout kind="see" label="What you will see">Write the agreed price and its last day. Then write the quantity and order with one press. When every line of a request has a price, “Order” appears on the card of the request as well.</HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip">The stars come from three things: delivered on time, prices beside others, how the goods were. When goods arrive, the card of the order asks one question: good, so-so, bad.</HelpCallout>
      </HelpSection>

      <HelpCallout kind="tip">Don&apos;t delete a supplier you no longer work with — make it inactive: old orders and reports stay linked to it.</HelpCallout>

      <HelpCallout kind="security">Purchase prices and the default supplier are seen only by management, finance and purchasing.</HelpCallout>
    </div>
  )
}
