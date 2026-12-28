"use client"

/** The card of a company (companies/[id]) — help article (English). */
import { HelpCallout, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function CompanyDetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You work with client companies" goal="Open a company, see how things stand and take the next step">
        The card opens when you press a company in the list. The dark band on top says how things stand and offers the next step. Below are the ways to reach the company, the tabs and the details. A field hidden from your role is not shown here.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <p>The band has the name, how things stand (“3 open deals”, “No news for a long time”, “Add a contact person”) and the buttons. On the right: the money in open deals, each currency apart, contacts, live contracts, the last entry and the day the company was added to the CRM.</p>
        <p>“No news for a long time” appears when a deal is open but the last entry, call or e-mail is more than 30 days old.</p>
        <p>Under the band: phone, e-mail, website and city. The button next to the phone starts a real call.</p>
      </HelpSection>

      <HelpSection title="Take the next step">
        <HelpStep n={1}>
          <p>Press the light button in the band.</p>
          <HelpCallout kind="see" label="What you will see">It is the main thing now: open the deal, add a contact, write down a talk or create a deal. Next to it are the other actions you have rights for.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Write down</HelpKey> opens a form in the “History” tab.</p>
          <HelpCallout kind="see" label="What you will see">Choose a note, a call, an e-mail or a meeting, write what you agreed and save.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>New deal</HelpKey> and <HelpKey>New contract</HelpKey> fill in this company at once.</p>
          <HelpCallout kind="see" label="What you will see">After saving, the deal appears on the card.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Tabs">
        <HelpStep n={1}>
          <p><HelpKey>Overview</HelpKey> — open deals, latest entries, signatures, your own fields and facts about the company.</p>
          <HelpCallout kind="see" label="What you will see">On the right: VÖEN, director, address, responsible person, credit limit and bank. Empty rows are not shown. Your own fields are changed in place.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p><HelpKey>Contacts</HelpKey> — the people of the company.</p>
          <HelpCallout kind="see" label="What you will see">A new contact is created right in this company; an existing one can be found and linked. Taking a contact out of the company does not delete it.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p><HelpKey>Deals</HelpKey>, <HelpKey>Leads</HelpKey> and <HelpKey>Contracts</HelpKey> — everything linked to the company.</p>
          <HelpCallout kind="see" label="What you will see">Press a row to open it. Leads and contracts are seen by those who have access.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p><HelpKey>History</HelpKey> — notes, calls, e-mails, messages, tickets and deals, newest first.</p>
          <HelpCallout kind="see" label="What you will see">A deal or a ticket opens when pressed.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p><HelpKey>Calls</HelpKey> — the last 20 calls.</p>
          <HelpCallout kind="see" label="What you will see">Direction, how it ended, how long it took and with whom. If telephony is not connected, the tab says so.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p><HelpKey>Pricing</HelpKey> is there only for companies with a price profile.</p>
          <HelpCallout kind="see" label="What you will see">Press a category to see its services.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Change the data">
        <HelpStep n={1}>
          <p>Press <HelpKey>Edit</HelpKey> at the top right.</p>
          <HelpCallout kind="see" label="What you will see">A form with the current data opens. Only the name is required.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Correct it and save.</p>
          <HelpCallout kind="see" label="What you will see">The card shows the change at once.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">The card of a pharmacy from 1C opens on the “Orders” tab. The name, address and phone of such a pharmacy are changed in 1C.</HelpCallout>
    </div>
  )
}
