"use client"

/**
 * Products & Services — help article (English).
 *
 * Covers the /products catalog: what you sell and how the customer pays
 * for it (once / every month / every year), what one price is for, a
 * price as one figure, by quantity or by agreement; the list with its
 * filter by how it is paid, the Excel import and the inventory
 * delete-guard.
 */
import {
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ProductsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpSection title="Why this matters">
        <p>
          <strong>Products &amp; Services</strong> is the list of what you sell and how the
          customer pays for it. Quote lines come from here: pick a product and it lands in the
          right block of the quote by itself, with its price and its unit.
        </p>
        <p>
          The section sits in the <strong>Sales</strong> group of the menu, next to quotes. If
          your organization does not have the Sales module, it stays in the <strong>Core</strong>{" "}
          group.
        </p>
      </HelpSection>

      <HelpSection title="What a product holds">
        <p>
          Every product answers three main questions: how it is paid, what one price is for, and
          how much. The rest is optional.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Name">Required — the name of the product or service.</HelpDef>
          <HelpDef term="How the customer pays">
            <strong>Once</strong> (setup, installation, goods), <strong>Every month</strong>{" "}
            (subscription, service) or <strong>Every year</strong> (licence, yearly support). This
            decides which block of a quote the line stands in.
          </HelpDef>
          <HelpDef term="What one price is for">
            One word: camera, branch, user, hour, pc — or your own. A quote asks the quantity in
            these units.
          </HelpDef>
          <HelpDef term="Price">
            VAT excluded. Three ways: <strong>One price</strong>,{" "}
            <strong>Depends on quantity</strong> or <strong>By agreement</strong>.
          </HelpDef>
          <HelpDef term="In a quote">
            The line counts in the quote total, or is shown to the customer as an optional extra
            outside the total.
          </HelpDef>
          <HelpDef term="Under the line">
            The description — what the customer sees under the line in the quote and in the PDF.
          </HelpDef>
          <HelpDef term="More">
            SKU, comma-separated features and tags, and the «On sale» checkbox.
          </HelpDef>
        </dl>
        <HelpCallout kind="tip">
          <p>
            A price <strong>by quantity</strong> is a list of steps: «from 1», «from 6», «from
            21»… The whole quantity goes at the price of the step it reached: with steps «from 1 —
            25» and «from 6 — 20», eight units cost 8 × 20, not five at 25 and three at 20. That
            is a sum the customer can check in their head.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Add or edit a product">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>New Product</HelpKey> — a page opens, not a window. Write the name. The{" "}
            <HelpKey>Fill with AI</HelpKey> button suggests, from the name, the description, how
            the customer pays, the unit, features and tags. It fills only empty fields and never
            touches the price or the SKU. The button works when Da Vinci AI is enabled for your
            organization.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Under <strong>How the customer pays</strong> choose <HelpKey>Once</HelpKey>,{" "}
            <HelpKey>Every month</HelpKey> or <HelpKey>Every year</HelpKey>. A new product must
            have this.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Under <strong>What one price is for</strong> click a ready word (camera, branch, user,
            hour, pc) or type your own — one word.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            Set the price, VAT excluded. <HelpKey>One price</HelpKey> — a number and a currency.{" "}
            <HelpKey>Depends on quantity</HelpKey> — steps: from what quantity and at what price
            per unit; <HelpKey>Add a step</HelpKey> adds the next one, eight at most, and the
            first always starts from 1. <HelpKey>By agreement</HelpKey> — no price: in a quote the
            line stands as an option «by agreement» and is not in the total.
          </p>
        </HelpStep>
        <HelpStep n={5}>
          <p>
            If the product is an optional extra, tick{" "}
            <HelpKey>In a quote — as an optional extra, not in the total</HelpKey>. In{" "}
            <strong>What the customer sees under the line</strong> write a short description. The
            collapsed block <HelpKey>More: SKU, features, tags</HelpKey> holds the SKU, features,
            tags and the «On sale» checkbox.
          </p>
        </HelpStep>
        <HelpStep n={6}>
          <p>
            On the right the card <strong>How it looks in a quote</strong> is visible all the
            time: which block the line will stand in and what it costs. Change the quantity with
            the − and + buttons — the sum and the price step follow at once. Save with{" "}
            <HelpKey>Create Product</HelpKey>.
          </p>
        </HelpStep>
        <HelpStep n={7}>
          <p>
            To change a product later, click the pencil in its row (or open the product and click{" "}
            <HelpKey>Edit</HelpKey>) — the same form opens. Finish with{" "}
            <HelpKey>Save Changes</HelpKey>.
          </p>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            The currency is picked from a list (AZN, USD, EUR, GBP, RUB, PLN and others) and each
            product keeps its own. There is no automatic conversion between currencies, so set the
            currency you actually invoice in.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="The catalog list">
        <p>
          Four figures sit at the top of the page: <strong>Total Products</strong>,{" "}
          <strong>Active</strong>, <strong>Subscriptions</strong> (paid every month or every year)
          and <strong>Payment not chosen</strong>.
        </p>
        <HelpStep n={1}>
          <p>
            Under the figures is a filter by how the customer pays: <HelpKey>All</HelpKey>,{" "}
            <HelpKey>Every month</HelpKey>, <HelpKey>Every year</HelpKey>, <HelpKey>Once</HelpKey>,{" "}
            <HelpKey>Not chosen</HelpKey>. A filter button appears only when such products exist,
            and shows how many.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            The table shows <strong>Product</strong> (name and description),{" "}
            <strong>How it is paid</strong>, <strong>Price</strong>, <strong>In a quote</strong>{" "}
            and <strong>Status</strong>. The price is written the way the customer will hear it:
            «150 AZN / branch», «15–25 AZN / camera per month» when it depends on quantity, or «by
            agreement». A product priced 0 shows as «Free».
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            The <strong>In a quote</strong> column says «In the total» or «Option, outside the
            total». At the end of the row the pencil opens editing and the trash can deletes the
            product. Clicking the row opens the product page. The table has a search by name.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            On a phone the table becomes cards: the name, how it is paid and the price.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            Products saved earlier are marked <strong>Not chosen</strong>. Nothing is broken: they
            go into a quote as one-time lines. Open such a product and choose how it is paid.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Import from Excel">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>Import from Excel</HelpKey> and <HelpKey>Choose file</HelpKey>: an
            .xlsx or .csv file up to 5 MB and 5000 rows, with the column names in the first row.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Check which field each column goes to: name, code (SKU), price, currency, category,
            note, and also <strong>Unit (what the price is for)</strong> and{" "}
            <strong>How it is paid (once / month / year)</strong>. How it is paid is understood
            from words: «monthly», «month», «yearly», «annual», «once», «ежемесячно», «в год»,
            «разово», «aylıq», «illik».
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click <HelpKey>Check</HelpKey> — you see how many products will be added and which
            rows are skipped — then <HelpKey>Import</HelpKey>. A product with the same code or
            name as one already in the catalog is not added a second time.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            If the «how it is paid» cell is empty or holds a word that is not understood, the
            product is added as <strong>Not chosen</strong> — choose how it is paid later on its
            page.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="The product page">
        <p>
          Clicking a row opens the page of one product: its name, badges (how it is paid, whether
          it is active), the <HelpKey>Edit</HelpKey> and <HelpKey>Delete</HelpKey> buttons, four
          facts — price, how it is paid, in a quote, what one price is for — a price card (with
          the scale when the price depends on quantity) and a card with the description, features
          and tags. It has its own help article — the help button next to the product name.
        </p>
      </HelpSection>

      <HelpCallout kind="security">
        <p>
          The catalog is visible to everyone who builds quotes, deals, contracts or invoices from
          it. Changing it — adding, editing and deleting products — is the administrator&apos;s by
          default; an organization can widen that in «Settings → Roles &amp; Permissions». You see
          only the products of your own organization.
        </p>
        <p className="mt-2">
          Deletion is blocked while a product still has inventory stock: it stays where it is and
          the screen shows{" "}
          <em>
            «Cannot delete a product that still has inventory stock. Remove or reassign its
            inventory first.»
          </em>
        </p>
      </HelpCallout>
    </div>
  )
}
