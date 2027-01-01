"use client"

/** «Rollar və giriş» — help article (en): what a role is made of, how to change one and how to make your own. */
import { HelpCallout, HelpDef, HelpKey, HelpScenario, HelpSection, HelpStep } from "@/components/help/help-content"

export default function RolesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are the organization's administrator" goal="Give each person exactly what their work needs">
        The page opens from <HelpKey>Settings</HelpKey> → <HelpKey>Roles & Permissions</HelpKey>. Each person has one role.
      </HelpScenario>

      <HelpSection title="What is on the page">
        <p>Role tiles at the top: the ready ones and those your company made, with the number of people. Press a role and everything it may do opens below, next to the menu that person will have.</p>
        <dl className="rounded-md border p-3">
          <HelpDef term="None">the role does not have the section.</HelpDef>
          <HelpDef term="Looks">reads only.</HelpDef>
          <HelpDef term="Changes">adds and changes, does not delete.</HelpDef>
          <HelpDef term="All">deletes too.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Change a role">
        <HelpStep n={1}>Press the role&apos;s tile.</HelpStep>
        <HelpStep n={2}>Press a level in each section. The buttons at the top of a block change all of it.</HelpStep>
        <HelpStep n={3}>Below, choose whose records the role sees: its own, its team&apos;s or the whole company&apos;s, and what stays hidden: phones, e-mail, deal amounts, tax ID.</HelpStep>
        <HelpStep n={4}>Press Save. Nothing changes until then, and Put it back takes your presses away.</HelpStep>
      </HelpSection>

      <HelpSection title="Make your own role">
        <HelpStep n={1}>Press New role and choose a pattern: cashier, lawyer, logistics, analyst, trainee, from scratch, or any existing role.</HelpStep>
        <HelpStep n={2}>Write its name and press Create the role.</HelpStep>
        <HelpStep n={3}>Adjust the levels and press Give this role to someone. The person is signed out and signs in again.</HelpStep>
        <HelpCallout kind="warning">The administrator&apos;s role cannot be changed, and company settings are open to it alone. Your own role can be deleted once nobody has it.</HelpCallout>
        <HelpCallout kind="tip">For a storekeeper and an accountant the warehouse and the books are set in Accounting → Who does what. A section can be hidden from one person in their card in Users.</HelpCallout>
      </HelpSection>
    </div>
  )
}
