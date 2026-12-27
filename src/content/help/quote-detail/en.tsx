"use client"

/**
 * Quote detail / editor — help article (English).
 * Covers ONLY the page of one quote — /quotes/[id]: lines in blocks
 * («Every month», «Every year», «Once», «Optional for the customer»), the
 * block discount, the contract term, VAT, the trial period, the total for
 * the customer, sending to the customer by a link, status transitions, PDF,
 * versions and deletion. The quotes LIST is NOT part of this article.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function quotedetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You are a sales rep or a manager"
        goal="Build one quote, send it to the customer and bring it to «Accepted» or «Rejected»"
      >
        You land here by opening a quote from the list, or right after the{" "}
        <HelpKey>Create draft</HelpKey> button. A quote stands in blocks: what the customer pays
        every month, every year and once — separately, and separately what you only offer.{" "}
        <strong>Note:</strong> as soon as a quote gets a final status — accepted, rejected or
        expired — it is locked; after that you can only view it, open the PDF, make a new version
        or delete it.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <p>
          At the top left: the <HelpKey>All quotes</HelpKey> button, the quote number, a version
          mark such as <strong>v2</strong> (for versions after the first) and a colored{" "}
          <strong>status badge</strong>: Draft / Sent / Viewed / Accepted / Rejected / Expired. If
          the quote is linked to a deal, the line <em>«Linked to deal:»</em> with the deal name
          stands below.
        </p>
        <p>
          At the top right are the buttons: on a draft, <HelpKey>Send to the customer</HelpKey>;
          the status steps allowed right now (for example, <HelpKey>Customer accepted</HelpKey>);
          then <HelpKey>PDF</HelpKey>, <HelpKey>Delete</HelpKey> and the help button. A quote that
          has been sent has a strip under the header: how and when it was sent, whether the
          customer opened it, and the <HelpKey>Send again</HelpKey> button.
        </p>
        <p>
          Below is the customer block (who the quote is for and the customer name for the PDF), then the quote
          itself: on the left the blocks with lines and the <strong>Add a line</strong> field, on
          the right the cards <strong>Total for the customer</strong> and{" "}
          <strong>When the customer agrees</strong>. Under them are <strong>Valid until</strong>,{" "}
          <strong>Notes</strong> and <strong>Versions</strong>.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Blocks">
            <strong>Every month</strong>, <strong>Every year</strong>, <strong>Once</strong> —
            each with its own total on the right of its heading. A block is visible only when it
            has lines.
          </HelpDef>
          <HelpDef term="Optional for the customer">
            Options and lines «by agreement». The customer sees them, but they are not in the
            total.
          </HelpDef>
          <HelpDef term="A line">
            The name, the price, the quantity with the − and + buttons, the sum. Under the line —{" "}
            <strong>Details</strong> and <strong>Remove</strong>.
          </HelpDef>
          <HelpDef term="Block discount">
            For the «Once» block: None / Amount / %. For the «Every month» and «Every year»
            blocks: None / 5% / 10% / 15% / your own.
          </HelpDef>
          <HelpDef term="Total for the customer">
            The total of each block, the contract term, the sum for the term, the VAT and trial
            period checkboxes.
          </HelpDef>
          <HelpDef term="When the customer agrees">
            The sum the CRM will create the contract draft for, and the dates of the quote:
            created, sent, viewed, accepted or rejected.
          </HelpDef>
          <HelpDef term="Customer">
            Who the quote is for: a company, a person or a deal. Start typing a name — the field
            searches all three lists at once. A person of a company means the quote is for the
            company and addressed to them; a person with no company is a private customer. Under the
            field it says who is chosen.
          </HelpDef>
          <HelpDef term="Customer name (PDF)">
            Free text. When filled in, the PDF prints it instead of the chosen customer.
          </HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: build the lines and save">
        <HelpStep n={1}>
          <p>
            Click the <strong>Add a line</strong> field: the catalog opens in the same blocks as
            the quote — «Every month», «Once», «Optional for the customer». The buttons above keep one
            block; start typing a name and the list narrows. Packages of one product stand in one
            row as buttons — pick the one you need.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The product goes to its own block by itself: a subscription to «Every month», a setup
            to «Once», an option and a product «by agreement» to «Optional for the customer». The
            price, the unit and the description come from the catalog.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Need a line that is not in the catalog? Type its name and click{" "}
            <HelpKey>Add my own line</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The line goes to the «Once» block with its details already open — type the price into
            the <strong>Price</strong> field above them.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Set the quantity with the − and + buttons or type a number. For subscriptions the
            quantity is whole; one-time lines may also take a fraction, for example 2.5 hours.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The line sum and the block total change at once. For a product with a price by
            quantity you do not type the price: under the name stands the price reached, marked{" "}
            <em>«price by quantity»</em>, and a hint such as{" "}
            <em>«13 more — and the price becomes 15 AZN»</em>.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Click <HelpKey>Details</HelpKey> under a line to correct it: what the customer sees
            under the line, how the customer pays, what one price is for, the line discount, the
            SKU, and the checkboxes{" "}
            <HelpKey>In a quote — as an optional extra, not in the total</HelpKey> and{" "}
            <HelpKey>Price by agreement — no price, shown as an option</HelpKey>.{" "}
            <HelpKey>Remove</HelpKey> deletes the line.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            If you change «How the customer pays», the line moves to another block. A line ticked
            as an option or «by agreement» moves to «Optional for the customer».
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Click <HelpKey>Save</HelpKey> at the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The message <em>«Quote saved»</em> appears. Lines without a name or without a price
            are dropped on save.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: discounts, contract term, VAT and trial period">
        <HelpStep n={1}>
          <p>
            Under the lines of a block choose the <strong>Block discount</strong>. For the «Once»
            block — <HelpKey>None</HelpKey>, <HelpKey>Amount</HelpKey> or <HelpKey>%</HelpKey> and
            a number. For the «Every month» and «Every year» blocks — <HelpKey>None</HelpKey>,{" "}
            <HelpKey>5%</HelpKey>, <HelpKey>10%</HelpKey>, <HelpKey>15%</HelpKey> or your own
            percent in the field next to them.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            To the right of the buttons a mark such as <em>«discount −16.00 AZN»</em> appears, and
            the block total in the heading goes down.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            If the quote has a subscription, choose the <strong>Contract term</strong> in the{" "}
            <strong>Total for the customer</strong> card: <HelpKey>12 mo</HelpKey>,{" "}
            <HelpKey>24 mo</HelpKey>, <HelpKey>36 mo</HelpKey> or <HelpKey>No term</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Under the buttons is the sum for the term: the one-time part plus the monthly part
            times the number of months (and the yearly part times the number of years). With no
            term it is counted for the first 12 months and is labelled so:{" "}
            <em>«For the first 12 months»</em>
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Catalog prices are VAT excluded. In the totals card, under “Who for”, choose{" "}
            <HelpKey>Company — 18% VAT on top</HelpKey> or <HelpKey>Private person — no VAT</HelpKey>.
            Choosing the customer sets it for you.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            For a company VAT is added to each block and the sum grows. A private person pays none: the
            sum is the price itself, and the quote says <em>«VAT is not charged»</em>.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To let the customer try first, tick <HelpKey>Free trial period</HelpKey> and set the
            number of days — 14 stands there first. The checkbox is there when the quote has a
            subscription.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The trial period does not change the sums — it is printed in the PDF as a line such as
            «The first 14 days are free.»
          </HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Fill in <strong>Valid until</strong> and, if needed, <strong>Notes</strong>, then
            click <HelpKey>Save</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The card <strong>When the customer agrees</strong> shows the sum the contract draft
            will be created for: the one-time part and the subscription for the term.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: the customer and status transitions">
        <HelpStep n={1}>
          <p>
            In the customer block find a company, a person or a deal in the{" "}
            <HelpKey>Customer</HelpKey> field or type a name into the{" "}
            <HelpKey>Customer name (PDF)</HelpKey> field, then save.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            After saving, the header names the customer, and for a deal also shows the line «Linked
            to deal:». The «Send to customer» window fills in the chosen person's e-mail and number
            by itself. If the customer name is filled in, the PDF prints it.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            The status buttons are at the top right. When the customer answers you directly (by
            phone, in a chat), press <HelpKey>Customer accepted</HelpKey> or{" "}
            <HelpKey>Customer declined</HelpKey> — at once, even if the quote has not been sent
            yet. When the date passes, <HelpKey>Mark expired</HelpKey>. «Sent» and «Viewed» are not
            set by hand: the first is set by <HelpKey>Send to the customer</HelpKey>, the second by
            the customer opening the link. Unsaved edits go with the press.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The message <em>«Quote marked as …»</em> appears, the status badge changes color, and
            the date of this step appears in the <strong>When the customer agrees</strong> card.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            When you mark the quote accepted, the CRM creates a contract draft for the sum of the
            quote. The contract&apos;s term is the quote&apos;s term. The contract gets Annex No. 1 with the
            prices right away: the subscription in the «Every month» section, the rest in «Once»;
            discounts are already inside the prices, options and «by agreement» lines are not in it.
          </p>
          <p>
            Once the contract and the annex are signed, the CRM makes the monthly invoice by itself
            — as a draft, on the day the subscription starts. If the quote had a free trial, the
            first invoice comes after it.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The CRM first asks «Did the customer agree?». After «Yes» a green line stays at the top
            of the page with the contract&apos;s number (for example 2026-014) and the{" "}
            <HelpKey>View contract</HelpKey> button. The contract is named after the products and
            the customer. It has no text yet: the contract itself will ask you to write it.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To reject the quote, click <HelpKey>Mark rejected</HelpKey>, type the reason into the
            red panel and click <HelpKey>Confirm rejection</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A red panel opens at the top: the «Rejection reason (encrypted)» field and the buttons{" "}
            <HelpKey>Confirm rejection</HelpKey> and <HelpKey>Cancel</HelpKey>. While the reason
            is empty, the confirm button is inactive and «Reason is required.» is written next to
            it. After you confirm, the status becomes «Rejected» and the reason is shown in a
            block of its own.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: PDF, sending to the customer, versions and deletion">
        <HelpStep n={1}>
          <p>
            To get the document for the customer, save the quote and click <HelpKey>PDF</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The PDF opens in a new tab. In it every block has its own table and its own total;
            options stand apart with a note that they are not included in the total; under a line
            with a price by quantity the price scale is printed. At the bottom, side by side, are
            the sums «One-time», «Every month», «Every year» and, when a term is chosen, the sum for
            that term. Below are the lines about the trial period and VAT, and your notes under
            the «Notes» heading. A quote made only of one-time lines with no options prints as
            before: one table and one total.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            To send the quote to the customer, save it and click{" "}
            <HelpKey>Send to the customer</HelpKey>. A panel with three ways opens above the quote:{" "}
            <HelpKey>By e-mail</HelpKey> — a letter with the «Open the quote» button and, if ticked,
            the PDF; <HelpKey>By WhatsApp</HelpKey> — your own WhatsApp opens with the message
            ready, and you send it yourself (the number needs its country code);{" "}
            <HelpKey>Link only</HelpKey> — the link is copied, and you send it any way you like.
          </p>
          <p>
            By the link the customer sees, without signing in, this quote only: the blocks, the
            total and the last day it is valid. There they download the PDF, press{" "}
            <strong>I accept the quote</strong> (the page asks for a name and a position), ask a
            question or decline.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The status becomes «Sent», and a strip appears under the header: how and when it was
            sent and how many times the customer opened it. When the customer opens the link, the
            status becomes «Viewed» by itself. You get a notification about the opening, a
            question, an acceptance and a refusal, and everything that happened is kept in the{" "}
            <strong>What happened to this quote</strong> block. The customer's acceptance creates
            a contract draft just as the «Customer accepted» button does. If the customer is
            silent for three days, the CRM reminds you once. If the letter was not sent, the quote
            is not treated as sent, and the panel says so.
          </HelpCallout>
          <p>
            When the quote belongs to a deal, sending it <strong>updates the deal by itself</strong>: products,
            amount (without VAT, monthly services over 12 months), close date and stage. With no deal
            chosen, the panel offers this customer’s open deals.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To revise a quote without touching the one already sent, click{" "}
            <HelpKey>New version</HelpKey> in the <strong>Versions</strong> block.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A new draft opens with the same number and the next version: lines, blocks, discounts,
            VAT and the term are copied. The earlier version stays as it was. When there is more
            than one version, the same block lets you compare two: what was added, removed and
            changed.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To delete the quote, click <HelpKey>Delete</HelpKey> at the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The «Delete quote» window opens with a warning that the line items are removed along
            with it. After you confirm, you return to the list of quotes.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          The status moves forward only — there is no way back to a draft. Click{" "}
          <HelpKey>Save</HelpKey> before changing the status and before <HelpKey>PDF</HelpKey>:
          the status change and the PDF take what is saved, and unsaved edits on the screen are
          lost.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          Deletion cannot be undone, and it removes <strong>all line items</strong> of the quote.
          By default only the administrator can delete quotes. <strong>Notes</strong> are printed
          in the PDF — do not write there what the customer should not see.
        </p>
      </HelpCallout>

      <HelpCallout kind="tip">
        <p><strong>The price of a discount.</strong> To those who see purchase prices CRM says under the discount of the whole quote how many percent more has to be sold to earn the same and what is left of the profit. If a product has no purchase price, this is not counted. The customer sees it neither on the page nor in the PDF.</p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          The quote, its lines and the linked deal belong only to your organization. The rejection
          reason is stored encrypted and does not appear in the PDF. The PDF is printed in the
          customer language chosen in the organization settings; if none is chosen — in the
          language your CRM is open in.
        </p>
      </HelpCallout>
    </div>
  )
}
