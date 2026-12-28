"use client"

/** «Maliyyə parametrləri» (/finance/settings): the invoice on its own sheet, its letter, where the alerts come (2026-12-28, with the screen). */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function FinanceSettingsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You send invoices to customers in your company’s name" goal="An invoice, a letter and alerts about money that suit you">
        Open <HelpKey>Finance settings</HelpKey> in the menu. The first tab holds the very invoice your customer gets: press the place you want to change and a question opens on the right.
      </HelpScenario>

      <HelpSection title="A new company: three questions">
        <HelpStep n={1}>
          <p>Write your VÖEN and press <HelpKey>Find</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The name and the address come from the tax service and are seen on the invoice at once.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Write the IBAN and the name of the bank, press <HelpKey>Next</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A wrong IBAN turns red: the CRM checks the digits itself.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Answer <HelpKey>Do you pay VAT?</HelpKey> and press <HelpKey>Done</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The total changes at once. You can write your first invoice.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Change one place of the invoice">
        <HelpStep n={1}>
          <p>On the sheet press the company’s name, the number, the due date, the bank account or the signature. The list <HelpKey>What shall we change?</HelpKey> leads there too.</p>
          <HelpCallout kind="see" label="What you will see">What you write is seen on the sheet at once; «Not saved yet» stands above it.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Save</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">New invoices go out like this. The number and the due date of sent ones do not change.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Choose a colour next to <HelpKey>Colour</HelpKey>, and in <HelpKey>Your company</HelpKey> press <HelpKey>Upload a logo</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The colour and the logo are the same on the sheet, in the PDF, in the letter and on the page the customer opens.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>In <HelpKey>Signature and stamp</HelpKey> upload a photo taken on white paper.</p>
          <HelpCallout kind="see" label="What you will see">The CRM removes the white background itself. The signature and the stamp stand on the invoice and letters a customer gets.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Switch on payment by card">
        <HelpStep n={1}>
          <p>Open <HelpKey>Payment by card</HelpKey> and write the login and the password Kapital Bank gave you.</p>
          <HelpCallout kind="see" label="What you will see">The bank gives them when you sign a contract with it.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Check and switch on</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The CRM asks the bank first. If they are wrong nothing is switched on, and the reason is written.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Write the letter">
        <HelpStep n={1}>
          <p>Open the tab <HelpKey>Letter</HelpKey>, press the text and write.</p>
          <HelpCallout kind="see" label="What you will see">The coloured places (company, number, sum, due date) are filled in by the CRM for every customer.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Bring a deleted place back with a button on the right, then press <HelpKey>Send to myself</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A trial letter comes to your own address. Nothing goes to a customer.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Where should alerts come?">
        <HelpStep n={1}>
          <p>On the tab <HelpKey>Notifications</HelpKey> choose <HelpKey>In the program</HelpKey>, <HelpKey>Telegram</HelpKey> or <HelpKey>E-mail</HelpKey> for every line.</p>
          <HelpCallout kind="see" label="What you will see">Every press is saved at once, and the right side shows how the alert will come.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>In <HelpKey>Connect Telegram</HelpKey> press <HelpKey>Connect</HelpKey> and add the bot to your finance group.</p>
          <HelpCallout kind="see" label="What you will see">The CRM finds the group by itself and shows its name. There are no numbers to copy.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>Send here</HelpKey> next to the group.</p>
          <HelpCallout kind="see" label="What you will see">A trial message comes to the group. If somebody removes the bot, it will be written here.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <p>The invoice, the letter and payment by card are changed by an administrator, the alerts also by whoever keeps the finances. The company’s details are the same as «Our details» in contracts: change one and the other changes too.</p>
    </div>
  )
}
