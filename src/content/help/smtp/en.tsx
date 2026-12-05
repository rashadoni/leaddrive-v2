"use client"

/**
 * “Company mail” — help article (English).
 * Describes only what the page (src/components/settings/company-mail.tsx)
 * and the server (src/lib/company-mail) do.
 */
import {
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function SmtpHelpEn() {
  return (
    <div className="space-y-6">
      <HelpSection title="What this is for">
        <p>
          This page connects the address the CRM writes to customers from on
          behalf of your company: campaigns, letters from a customer record,
          invoices. Customers see your address and your company name in their
          mailbox, and their replies come to your mailbox.
        </p>
        <p>
          <strong>Campaigns go out only from your company's connected domain.</strong>{" "}
          Until mail is connected, the campaign wizard says so and sends no
          letter at all. Other CRM letters leave from the shared LeadDrive
          address with your company name until then.
        </p>
      </HelpSection>

      <HelpSection title="Connecting in three steps">
        <HelpStep n={1}>
          <p>
            Enter a <HelpKey>Sending address</HelpKey> on your company's domain —
            for example, <em>hello@yourcompany.com</em> — and a{" "}
            <HelpKey>Sender name</HelpKey>. Press{" "}
            <HelpKey>Next: records for the domain</HelpKey>. If a mailbox with
            this address already exists, it keeps working as before.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            The page shows three records. Whoever runs your domain or website
            adds them — in the registrar's panel, DNS section.{" "}
            <HelpKey>Copy all three</HelpKey> puts them on the clipboard as one
            text to send to that person.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Press <HelpKey>Check the records</HelpKey>. The page says of each
            record: <em>in place</em> or <em>not seen yet</em>. Once all three
            are seen, the mail service confirms the domain — usually within a
            few minutes.
          </p>
        </HelpStep>
      </HelpSection>

      <HelpSection title="What the records are">
        <dl className="rounded-md border p-3">
          <HelpDef term="TXT resend._domainkey">The letters' signature: proves you sent them</HelpDef>
          <HelpDef term="MX send">Where mail servers report letters that could not be delivered</HelpDef>
          <HelpDef term="TXT send">Permission to send letters on behalf of the domain</HelpDef>
        </dl>
        <p>
          All three sit on separate names, so your mailboxes, forwarding and
          website keep working as before.
        </p>
      </HelpSection>

      <HelpSection title="How long it takes">
        <p>
          New records appear in anything from a few minutes to a day. You can
          close the page: the CRM checks the records by itself every 10 minutes
          and sends administrators a notification in the bell and by email when
          mail is connected.
        </p>
        <p>
          If the records do not appear within two weeks, the connection is
          cancelled by itself — a notification says so too. You can start again
          at any time.
        </p>
        <HelpCallout kind="warning">
          <p>
            Once mail is connected, the CRM checks it once a day. If a record is
            removed from the domain, a “Company mail stopped working”
            notification arrives, and campaigns do not go out until the record
            is back.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Why not Gmail or mail.ru">
        <p>
          An address on a public mail service (Gmail, mail.ru, Yandex, Outlook
          and the like) will not do: you cannot prove such a domain is yours,
          and mail services treat campaigns from it as forged and put them in
          spam. You need an address on your company's domain. No domain of your
          own? Whoever built your website, or any domain registrar, can set one
          up.
        </p>
      </HelpSection>

      <HelpSection title="Once mail is connected">
        <dl className="rounded-md border p-3">
          <HelpDef term="Customers' replies arrive at">Where replies to new letters go. Usually your company mailbox; a manager's mailbox works too</HelpDef>
          <HelpDef term="Send myself a test letter">A letter to your own address, to see it as the customer will</HelpDef>
          <HelpDef term="Create a campaign">Opens the campaign wizard</HelpDef>
          <HelpDef term="Turn off mail">Campaigns do not go out until mail is connected again</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Your own SMTP server">
        <p>
          The folded section at the bottom of the page is the former setting,
          for specialists. It is needed only if your server's administrator said
          so. Campaigns never go through it.
        </p>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          Only an organization administrator can connect or turn off mail. A
          domain can be connected to one LeadDrive organization only: if yours
          is already taken, the page says so — write to support.
        </p>
      </HelpCallout>
    </div>
  )
}
