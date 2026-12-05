"use client"

/**
 * Product detail — help article (English).
 * Covers the page of a single product/service: /products/[id].
 * Primary flow = open a product, see how it is sold (how it is paid, what
 * one price is for, the price, how it stands in a quote), change it in the
 * same form a new product uses, and delete it. The catalog list is NOT
 * covered here.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ProductdetailHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You're a catalog administrator or a sales lead"
        goal="Open one product or service, check how it is sold and how it will stand in a quote, change it or delete it"
      >
        You reach this page by clicking any row in the <HelpKey>Products &amp; Services</HelpKey>{" "}
        catalog. The pencil in a catalog row opens this same page straight in editing. The page
        shows one product of your organization.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <p>
          At the top: a back arrow, a box icon and the product <strong>name</strong>. Under the
          name are two badges: how it is paid (<strong>Once</strong>,{" "}
          <strong>Every month</strong>, <strong>Every year</strong> or{" "}
          <strong>Not chosen</strong>) and <strong>Active</strong> / <strong>Inactive</strong>. On
          the right are the <HelpKey>Edit</HelpKey> and <HelpKey>Delete</HelpKey> buttons.
        </p>
        <p>
          Below are four facts about the product. On a phone they are a list, on a computer four
          cards in a row.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Price">
            One price («150 AZN»), a span («15–25 AZN») when the price depends on quantity, or «by
            agreement». A price of 0 shows as «Free».
          </HelpDef>
          <HelpDef term="How it is paid">
            Once, every month or every year — this decides which block of a quote the line stands
            in.
          </HelpDef>
          <HelpDef term="In a quote">
            «In the total» — the line counts in the quote total; «Option, outside the total» — the
            customer sees it, but it is not in the total.
          </HelpDef>
          <HelpDef term="What one price is for">
            The unit: camera, branch, user, hour, pc or your own word. A dash means no unit is
            set.
          </HelpDef>
        </dl>
        <p>
          Under the facts are two cards. The <strong>Price</strong> card shows the price in one
          line, and for a price by quantity — the scale: «1–5 × camera — 25 AZN», «6–20 — 20 AZN»,
          «21 and more — 15 AZN». Below it are the status and the SKU, when it is filled in. The
          card <strong>What the customer sees under the line</strong> shows the description, the
          features (each with a green check) and the tags.
        </p>
        <p>
          If your organization has purchasing enabled and you are allowed to see costs, a{" "}
          <strong>Purchase</strong> card sits at the bottom: the purchase price, the default
          supplier and the lead time in days. A new deal line of this product takes this price as
          its planned cost.
        </p>
        <HelpCallout kind="tip">
          <p>
            A product marked <strong>Not chosen</strong> has a strip under the facts with the{" "}
            <HelpKey>Choose how it is paid</HelpKey> button. Such a product was saved before this
            question existed. Nothing is broken: it goes into a quote as a one-time line until you
            choose how it is paid.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: edit the product">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>Edit</HelpKey> at the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The cards give way to a form — the same one a new product uses. The fields are on the
            left, the card <strong>How it looks in a quote</strong> on the right.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Correct the <strong>name</strong>, choose <strong>how the customer pays</strong>{" "}
            (<HelpKey>Once</HelpKey>, <HelpKey>Every month</HelpKey>,{" "}
            <HelpKey>Every year</HelpKey>) and <strong>what one price is for</strong> — a ready
            word or your own.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The card on the right shows at once which block of a quote the line will stand in:
            «Once», «Every month», «Every year» or «Optional for the customer».
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Set the price, VAT excluded: <HelpKey>One price</HelpKey>,{" "}
            <HelpKey>Depends on quantity</HelpKey> or <HelpKey>By agreement</HelpKey>. The
            currency is chosen in the same place.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            With «By agreement» the price field disappears: no price is printed, and in a quote
            the line stands as an option and is not in the total.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            If needed, tick{" "}
            <HelpKey>In a quote — as an optional extra, not in the total</HelpKey>, correct{" "}
            <strong>What the customer sees under the line</strong> and open{" "}
            <HelpKey>More: SKU, features, tags</HelpKey> — the SKU, comma-separated features and
            tags, and the «On sale» checkbox are there.
          </p>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            Click <HelpKey>Save Changes</HelpKey> at the bottom of the form. Changed your mind —{" "}
            <HelpKey>Cancel</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The form closes and the page shows the new values. If the product cannot be saved, the
            reason is written next to the button — for example «Enter a name.» or «The first step
            starts from 1.»
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: a price that depends on quantity">
        <HelpStep n={1}>
          <p>
            In the form choose <HelpKey>Depends on quantity</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Steps appear: «from 1 — price». The first step always starts from 1 and its quantity
            cannot be changed.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Click <HelpKey>Add a step</HelpKey> and type from what quantity the next price
            applies: «from 6», «from 21»… Eight steps at most. <HelpKey>Remove</HelpKey> takes a
            step away.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            On the right, under the card, the scale <strong>Price by quantity</strong> appears.
            Change the quantity in the card with the − and + buttons to see which price it goes
            at.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Remember the rule: the whole quantity goes at the price of the step it reached. With
            steps «from 1 — 25» and «from 6 — 20», eight units cost 8 × 20 = 160.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            In a quote the manager sets only the quantity — the price follows by itself, and under
            the line a hint says how many more units make the price lower.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: delete the product">
        <HelpStep n={1}>
          <p>
            Click the <HelpKey>Delete</HelpKey> button at the top right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A confirmation window opens with the product name.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Confirm the deletion in the window (or click <HelpKey>Cancel</HelpKey> to back out).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            After the deletion you return to the <HelpKey>Products &amp; Services</HelpKey> list.
            If the product still has inventory stock it is not deleted — a message appears:
            «Cannot delete a product that still has inventory stock. Remove or reassign its
            inventory first.»
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          Catalog prices are VAT excluded. When VAT is needed, it is added in the quote itself
          with the «Add VAT 18% on top» checkbox — it is counted separately for each block.
        </p>
      </HelpCallout>

      <HelpCallout kind="warning">
        <p>
          A product with inventory stock cannot be deleted. To take it off sale, click{" "}
          <HelpKey>Edit</HelpKey>, open <HelpKey>More: SKU, features, tags</HelpKey> and untick
          «On sale»: the record and the stock stay, and the product becomes inactive.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          The product page is visible to everyone who builds quotes, deals, contracts or invoices.
          Changing and deleting a product is the administrator&apos;s by default; an organization
          can widen that in «Settings → Roles &amp; Permissions». You see only the products of
          your own organization.
        </p>
      </HelpCallout>
    </div>
  )
}
