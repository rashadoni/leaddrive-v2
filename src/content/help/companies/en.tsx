"use client"

/**
 * Companies — help article (English).
 * Covers ONLY the Companies list page: statuses, categories, search/sort,
 * bulk actions, cards.
 *
 * A card click opens the company's page /companies/[id] (its own article).
 * The former quick-view panel is gone (2026-12-06).
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function CompaniesHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="a sales or account manager running the customer base"
        goal="find customer companies, update their status, make bulk changes, and open company details"
      >
        The Companies page shows your organization's companies one category at a time:
        «Clients» first, the others in the category list next to the search box. From here you can
        add a new company, edit existing ones, or delete them.
      </HelpScenario>

      <HelpSection title="What's on the page">
        <p>
          At the top, the title shows the currently visible company count in parentheses (e.g.{" "}
          <strong>Companies (12)</strong>), next to it the replay-tour button and this help button.
          The top-right <HelpKey>Add</HelpKey> button opens the new-company form.
        </p>
        <p>
          Below the title come the page description, then the status filter buttons, the search+sort
          row, a bulk-action bar for selected companies, saved-view chips, and finally the grid of
          company cards.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Status badge">
            An editable badge on each card: <strong>Active</strong>, <strong>Prospect</strong>, or{" "}
            <strong>Inactive</strong>. You can change it straight from the card.
          </HelpDef>
          <HelpDef term="Score pill (HOT / WARM / COLD)">
            Shows on the right of the card when the lead score is above 0: ≥70 hot (HOT, green), ≥40
            warm (WARM, amber), below that cold (COLD, blue), with the number next to it.
          </HelpDef>
          <HelpDef term="Card metrics">
            The people icon is the contact count, the trending-up icon is the deal count; if an SLA
            policy is set, it shows as «SLA: …».
          </HelpDef>
          <HelpDef term="Category">
            The company's group: <strong>Clients</strong>, <strong>Partners</strong>,{" "}
            <strong>Prospects</strong>, or <strong>Inactive</strong>. The category list sits next to
            the search box and shows how many companies each one holds. The page shows one category
            at a time; a company's category is changed in the bulk bar. It is a separate field from
            the status badge.
          </HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: find and sort companies">
        <HelpStep n={1}>
          <p>
            To narrow by status, click one of the filter buttons:{" "}
            <HelpKey>All</HelpKey>, <HelpKey>Active</HelpKey>, <HelpKey>Prospect</HelpKey>, or{" "}
            <HelpKey>Inactive</HelpKey>. Each button shows the count for that status in parentheses.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The selected button is filled (default), the rest stay outlined; the card grid shows only
            companies matching that status and the count in the title updates.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Search by name: type a company name into the search field (magnifier icon, placeholder{" "}
            <HelpKey>Search companies…</HelpKey>).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The grid filters instantly as you type — only companies whose name contains that text
            remain; with no match, the <strong>«No companies match the filter»</strong> message shows.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Pick an order from the sort menu on the right: <HelpKey>Name A → Z</HelpKey>,{" "}
            <HelpKey>Name Z → A</HelpKey>, <HelpKey>Hot → Cold</HelpKey>,{" "}
            <HelpKey>Cold → Hot</HelpKey>, <HelpKey>Score ↓</HelpKey>, or{" "}
            <HelpKey>Contacts ↓</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The cards re-sort instantly — for example «Hot → Cold» puts HOT companies first, and
            «Contacts ↓» puts the ones with the most contacts first.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>
            Filter, search, and sort work together: narrow by status first, then search by name, then
            order the result by score. You can save a frequently-used combination to the saved-view
            chips below.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: the list as a table with your own columns">
        <HelpStep n={1}>
          <p>
            Above the list, on the right, switch <HelpKey>Cards</HelpKey> to <HelpKey>Table</HelpKey>. The fields your company made come first, then status, city, phone and the number of contacts and deals. The browser remembers your choice.
          </p>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Press <HelpKey>Columns</HelpKey>: <HelpKey>Add</HelpKey> puts a column into the table, the arrows move it, <HelpKey>Remove</HelpKey> takes it out. An administrator can create a new field right here.
          </p>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Press a column&apos;s name to sort by it, press again for the other way; empty ones always stay last. The filter icon next to it picks values, and <HelpKey>Group by</HelpKey> above the table gathers companies, for example by district or status.
          </p>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To keep the columns, the filter and the order, press <HelpKey>Save to this view</HelpKey> or <HelpKey>Save as a new view</HelpKey> in the yellow line above the table.
          </p>
          <HelpCallout kind="see" label="What you will see">
            Custom fields are edited right in the cell. A locked field is changed by an administrator only. On a phone there are cards instead of a table, each with up to four filled custom fields.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: add a new company">
        <HelpStep n={1}>
          <p>
            Click the top-right <HelpKey>Add</HelpKey> button.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The company form opens empty — you fill in name, industry, status, city/country, website,
            email, phone, and other fields here.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Fill in the fields and save the form.</p>
          <HelpCallout kind="see" label="What you'll see">
            The form closes, the list refreshes automatically, and the new company appears as a card in
            the grid; the count in the title goes up by one.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: edit status from the card">
        <HelpStep n={1}>
          <p>
            Click the status badge on the card (<strong>Active</strong> / <strong>Prospect</strong> /{" "}
            <strong>Inactive</strong>). This field is edited right on the card.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The badge turns into a dropdown; choosing a new status updates the card in place.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            The status badge is separate from the card body. Clicking the badge changes the status;
            clicking the rest of the card opens the <strong>company's page</strong>. If you click the
            wrong spot, go back with the «back» arrow.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: bulk actions">
        <HelpStep n={1}>
          <p>
            Select several companies by clicking the checkbox in each card's top-left corner.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A selected card is marked with a thin ring and a faint tint; the bulk-action bar shows how
            many companies are selected.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            In the bar, pick a new status from the <HelpKey>Set status…</HelpKey> menu (Active /
            Prospect / Inactive), or a category from the <HelpKey>Set category…</HelpKey> menu
            (Client / Partner / Prospect / Inactive).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The change applies to every selected company, a «{"{count}"} companies updated»
            notification appears, the selection clears, and the list refreshes.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To delete the selected ones, click the <HelpKey>Delete</HelpKey> button on the right of the
            bar.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A confirmation dialog asks how many companies it will delete («{"{count}"} companies»);
            after confirming, they leave the grid and a «{"{count}"} companies deleted» notification
            appears.
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            Changing the filter or search clears the selection automatically — because selected
            companies may no longer be visible. Bulk delete can't be undone, so check the count before
            confirming.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: open a company">
        <HelpStep n={1}>
          <p>Click a company card (anywhere outside the checkbox, the status badge, and the edit buttons).</p>
          <HelpCallout kind="see" label="What you'll see">
            The company's page opens: figures, requisites and the tabs{" "}
            <HelpKey>Overview</HelpKey>, <HelpKey>Contacts</HelpKey>, <HelpKey>Deals</HelpKey>,{" "}
            <HelpKey>Timeline</HelpKey>, <HelpKey>Calls</HelpKey> and others.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            On the <HelpKey>Contacts</HelpKey> tab press <HelpKey>Add contact</HelpKey> to create a
            new person in this company, or <HelpKey>Link an existing contact</HelpKey> to find someone
            already in the CRM.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The contact appears in the company's list. <HelpKey>Remove from company</HelpKey> unlinks
            the contact — the contact itself stays in the CRM.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            On the <HelpKey>Deals</HelpKey> tab, <HelpKey>New deal</HelpKey> creates a deal for this
            company; on the <HelpKey>Timeline</HelpKey> tab, <HelpKey>Record</HelpKey> saves a note,
            a call, an email or a meeting.
          </p>
        </HelpStep>
        <HelpCallout kind="tip">
          <p>The company's page has its own help article — the help button next to the company name.</p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: quick edit or delete from the card">
        <HelpStep n={1}>
          <p>
            For a quick edit or delete without opening the company's page, use the pencil
            (<HelpKey>Edit</HelpKey>) or trash (<HelpKey>Delete</HelpKey>) icons in the card's
            bottom-right corner. These buttons are usually semi-transparent and become fully visible on
            hover.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The pencil opens the company form in edit mode; the trash opens a confirmation dialog for
            that single company.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          The saved-view chips above the list let you remember the current filter + search + sort
          combination — restore the same view with one click instead of rebuilding it each time.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          This page shows only your organization's companies — other tenants'
          data is never visible. Status, category, edit, and delete operations are scoped to your
          organization on the server.
        </p>
      </HelpCallout>
    </div>
  )
}
