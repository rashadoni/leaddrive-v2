"use client"

/**
 * Contracts — help article (English), video-script format.
 * Mirrors az.tsx. REAL UI source: src/app/(dashboard)/contracts/page.tsx +
 * messages/en.json → "contracts". Covers the LIST page only: stat cards, status
 * filters, sort, tags, advanced filters, AI (semantic) search, new contract
 * (blank + from template), quick-view panel (invoices/history/files/PDF/approval),
 * XLSX export. The full contract detail page (/contracts/[id]) is a separate topic.
 */
import {
  HelpScenario,
  HelpSection,
  HelpStep,
  HelpCallout,
  HelpKey,
  HelpDef,
} from "@/components/help/help-content"

export default function ContractsHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario
        persona="You work in sales, legal, or operations"
        goal="Keep every client contract in one place, track them by status and expiry, create new contracts, and quickly review each one's invoices, files, and history"
      >
        You reach this page from the <HelpKey>Contracts</HelpKey> section. All contracts, tags, and
        files belong to your organization only. Everything you see — the stat cards, the status
        filters, the list — reads from the same data, so the counts at the top refresh the moment you
        add a contract or change its status.
      </HelpScenario>

      <HelpSection title="The simple view">
        <p>
          An organization has the <strong>simple view</strong> of contracts on until its administrator turns it off.
          In it the page has one button to make a contract — <HelpKey>New Contract</HelpKey>, which opens a
          four-step window. Above the list are four figures: <strong>In force</strong>, <strong>Awaiting signature</strong>,{" "}
          <strong>Expire within 90 days</strong> and <strong>Clients' debt</strong> (each currency on its own; shown
          to those who see invoices). Saved views, tags and advanced filters are hidden in the simple view.
        </p>
        <p>
          The section's menu keeps <strong>Contracts</strong>, <strong>Counterparties</strong>,{" "}
          <strong>Templates and clauses</strong>, <strong>Deadlines &amp; obligations</strong> and <strong>Analytics</strong>;
          an administrator also sees <strong>Our details</strong>. The other pages open in the full view.
        </p>
        <HelpCallout kind="tip" label="How to turn the full view on">
          An administrator clicks <HelpKey>View of the section</HelpKey> under the list and turns «Simple view» off.
          Every block of the card, the whole menu and the approval chain with stages come back. Nothing is
          deleted either way.
        </HelpCallout>
      </HelpSection>

      <HelpSection title="What's on the page">
        <p>
          The heading shows <HelpKey>Contracts</HelpKey> with the subtitle "Manage client contracts".
          Top-right holds four controls: <HelpKey>Export XLSX</HelpKey>,{" "}
          <HelpKey>New from template</HelpKey> and <HelpKey>New Contract</HelpKey> buttons, plus the
          help ("?") button. Below are six stat cards: <strong>Total</strong>, <strong>In force</strong>,{" "}
          <strong>Total Amount</strong>, <strong>Monthly revenue</strong>, <strong>Average amount</strong>, and{" "}
          <strong>Expiring soon</strong>.
        </p>
        <p>
          Under the cards sit the status filter buttons (only statuses that exist are shown, each with
          a count), a sort dropdown on the right, a "Saved views" bar, a tag filter bar, the{" "}
          <HelpKey>Advanced filters</HelpKey> and <HelpKey>Manage Tags</HelpKey> controls, and the{" "}
          <HelpKey>AI Search</HelpKey> toggle. The contract table is at the bottom.
        </p>
        <dl className="rounded-md border p-3">
          <HelpDef term="Total">Count of all contracts that match your filters.</HelpDef>
          <HelpDef term="In force">Count of contracts whose status is "In force" or "Signed".</HelpDef>
          <HelpDef term="Total Amount">The amounts of contracts that are in force or signed — each currency on its own: there are no exchange rates, currencies are never added.</HelpDef>
          <HelpDef term="Monthly revenue">Each contract in force has its amount divided by its duration in months; the total is given for each currency on its own.</HelpDef>
          <HelpDef term="Average amount">Average amount of the contracts in force — each currency on its own.</HelpDef>
          <HelpDef term="Expiring soon">Count of contracts ending within the next 90 days (not yet expired).</HelpDef>
          <HelpDef term="Status">The contract lifecycle: Draft → Pending Approval → Approved → In force once signed → Expired or Renewed. There are also Rejected, Cancelled and Terminated.</HelpDef>
          <HelpDef term="Tag">A named, colored label for grouping contracts (e.g. NDA, Priority, Renewal).</HelpDef>
          <HelpDef term="Deviation">A contract clause's departure from the standard — an open flag raised by AI risk scoring; shown in the list as a small colored badge.</HelpDef>
        </dl>
        <p>
          The table columns are: <strong>Contract #</strong>, <strong>Name</strong>,{" "}
          <strong>Company</strong>, <strong>Type</strong>, <strong>Amount</strong>,{" "}
          <strong>Status</strong>, a deviation badge, <strong>End Date</strong>, and action buttons on
          the right. Rows ending within 90 days are tinted orange, already-expired ones red. Click a
          row to open the full contract page; the eye icon on the right opens a quick-view side panel.
        </p>
        <p>
          For other columns use the <HelpKey>Columns</HelpKey> button above the table (in the full view of the section): add the start date, the date signed, the contact, the deal, tags and the creation date, remove what you do not need and change the order. The number and the name always come first. Save the choice as a view so it is not lost.
        </p>
      </HelpSection>

      <HelpSection title="Step by step: find and filter contracts">
        <HelpStep n={1}>
          <p>
            To see one status only, click one of the status filter buttons at the top (e.g.{" "}
            <HelpKey>In force</HelpKey> or <HelpKey>Signed</HelpKey>). Click <HelpKey>All</HelpKey> to go
            back to everything.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The selected button becomes filled (highlighted), and the table shows only contracts in
            that status. The number in parentheses next to each button is how many contracts have that
            status.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            To find the ones running out, click the orange <HelpKey>Expiring 90d</HelpKey> button.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The table narrows to contracts ending within the next 90 days (and not yet expired). Those
            rows show a triangle warning icon next to the end date plus the days remaining (like
            "(12d)").
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            To change the order, pick from the sort dropdown on the right:{" "}
            <HelpKey>Newest first</HelpKey>, <HelpKey>Oldest first</HelpKey>,{" "}
            <HelpKey>Amount ↓</HelpKey> / <HelpKey>Amount ↑</HelpKey>, <HelpKey>By expiry date</HelpKey>, or{" "}
            <HelpKey>By company</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The table re-sorts immediately by the chosen order.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            To search by contract name, number, body text, or company, use the search box above the
            table (<HelpKey>Search (title, number, body, company)</HelpKey>).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            As you type, the table keeps only the rows that match.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: tags and advanced filters">
        <HelpStep n={1}>
          <p>
            To create a tag, click <HelpKey>Manage Tags</HelpKey>, type the new tag name in the panel
            that opens, optionally pick a color, and click <HelpKey>Create tag</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The "Manage Tags" panel opens. After you create one, the tag appears in the existing-tags
            list with a colored dot and a "Tag created" toast shows. The × next to each tag deletes it.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            To filter contracts by tag, click one of the tag chips in the tag filter bar (the bar only
            appears once at least one tag exists).
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The selected tag gets highlighted and the table narrows to contracts carrying that tag. You
            can pick several tags; clear the selection with the <HelpKey>Clear filters</HelpKey> link at
            the end of the bar.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            For a finer filter, click <HelpKey>Advanced filters</HelpKey> and in the panel set a value
            range (<HelpKey>Min value</HelpKey>, <HelpKey>Max value</HelpKey>), start and end date
            ranges, a <HelpKey>Contract type</HelpKey>, optionally tick{" "}
            <HelpKey>Has open deviations</HelpKey>, then click <HelpKey>Apply</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The panel closes and the table filters to your conditions. When a filter is active, the{" "}
            <HelpKey>Advanced filters</HelpKey> button is highlighted with a small number badge showing
            how many filters are on. Click <HelpKey>Clear filters</HelpKey> to reset them all.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: AI search (search by meaning)">
        <HelpStep n={1}>
          <p>
            To search by meaning instead of keywords, click the sparkle-icon{" "}
            <HelpKey>AI Search</HelpKey> toggle.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A search panel opens. It contains an explanation ("find contracts by meaning, not just
            keywords"), a search box, and a <HelpKey>Search</HelpKey> button.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Type a plain-language query (e.g. "agreements with uncapped liability in Germany") and click{" "}
            <HelpKey>Search</HelpKey> or press Enter.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Results come back as a list; each row shows the contract title, number, status, and a
            similarity percentage. Clicking a row opens that contract's quick-view panel. If nothing
            matches you'll see "No contracts found above the similarity threshold".
          </HelpCallout>
        </HelpStep>
        <HelpCallout kind="warning">
          <p>
            An administrator turns AI search on: <HelpKey>Settings</HelpKey> → <HelpKey>AI Automation</HelpKey>{" "}
            → the <strong>Copilot</strong> group → «Contracts: search by meaning». While it is off, the
            panel says where to turn it on. A new or changed contract is searchable from the next search
            or within the hour. Without a Voyage key, or with the monthly AI limit spent, the search goes
            by words (in the title, number, company and text) — the results say so and show no
            similarity percentage.
          </p>
        </HelpCallout>
      </HelpSection>

      <HelpSection title="Step by step: a new contract by VÖEN">
        <HelpStep n={1}>
          <p>
            Click <HelpKey>New Contract</HelpKey> at the top-right, or <HelpKey>Prepare a contract</HelpKey> in a
            deal's «Sale → Contracts» section — then the company, amount and currency come from the deal.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The four-step «New contract» window opens: <strong>Template → Parties → Terms → Check</strong>. The first step picks one
            of your own templates, a <strong>ready-made template</strong> (service, sale, supply, lease, works, loan,
            non-disclosure) or a <strong>Blank contract</strong>. The ready-made templates are sample texts in
            Azerbaijani: you can change any clause in the editor once the contract is made, and should read the text
            before signing.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            On <strong>Parties</strong>, type the counterparty's VÖEN and click <HelpKey>Fill and check</HelpKey>. Our
            side comes from «Contracts → Our details»; if it is not filled in, «Fill in» opens it right inside that window. Pick the bank account from the list.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The tax registry gives the name, legal address and director, and the CRM checks the company with the tax service straight away: activity, VAT, the risky list, changes in 12 months, debt. It is a warning, not a ban — the contract can go on with any answer. If the CRM
            already has the company, its card's bank details fill in too. Type the bank once and tick «Save on the
            company card» — the next contract fills it by itself. The card's name is never changed.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            <strong>Terms</strong> opens with the block «About the contract»: the <strong>number</strong> (offered
            in order; you can type your own), the <strong>contract date</strong>, <strong>valid until</strong> and
            the <strong>amount with its currency</strong>. The amount comes from the deal and the term from the
            template; you can change all of them. Below are only the template's own fields (for example the subject
            or the delivery term). The parties' details fill themselves.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            «Fields filled: M of N» and a list of the empty ones. A contract is not made while a required field is
            empty. When the template names the amount in its text, the amount field carries an asterisk. The amount
            may stay empty when the price is set by a price protocol, and the end date when the contract has none.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>
            On <strong>Check</strong>, read the contract's text and click <HelpKey>Save as draft</HelpKey> or{" "}
            <HelpKey>Send for approval</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The text ends with «Details of the parties». The contract is made as a draft and its card opens; with
            «Send for approval» the card opens the window to choose the approval chain by itself.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: a contract with an individual by FİN">
        <HelpStep n={1}>
          <p>
            Open «New contract» as usual, or from the person&apos;s card: the <HelpKey>Contracts</HelpKey> tab →{" "}
            <HelpKey>New contract</HelpKey>. A deal with a contact and no company also opens it on the
            individual straight away.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Step <strong>Parties</strong> offers <strong>Company (VÖEN)</strong> or <strong>Private person (FİN)</strong>.
            The ready-made «Supply» template is marked «companies only»: it is a contract between companies. The other
            six ready-made templates fit a person too.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Pick <HelpKey>Private person</HelpKey>. In «Find in the CRM» type a name, a phone or the whole FİN — all seven
            characters — and press <HelpKey>Find</HelpKey>. Pick the person and the fields fill from their card. If they are
            not in the CRM, type them in from the document: full name, kind of document, FİN, series and number, when
            and by whom it was issued, registration address and mobile.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Below, the line «How the contract will name the person» — the text opens exactly so: «fiziki şəxs … (FİN: …,
            şəxsiyyət vəsiqəsi: …, … tarixində … tərəfindən verilib)». Without a full name and a FİN of seven Latin
            letters and digits «New contract» does not go on. A foreign passport may have no FİN — then its number and
            country.
          </HelpCallout>
          <HelpCallout kind="security" label="Where the document is kept">
            With «Save on the contact card» ticked, the document goes onto the person&apos;s card encrypted with your
            company&apos;s key, and the next contract fills it by itself. Lists and search show only the FİN&apos;s last
            three characters. The contract&apos;s own text names the FİN, as it names a company&apos;s VÖEN.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            On step <strong>Check</strong> read the text and save the draft or send it for approval.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Under the text — what happens to the contact card and how the person signs: by link, with the code sent to
            their mobile in WhatsApp, or on paper. If your own template names the other side&apos;s director and VÖEN,
            the CRM warns you: put the field <code>{"{{counterparty_intro}}"}</code> at the template&apos;s opening and{" "}
            <code>{"{{counterparty_fin}}"}</code> in the requisites.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: create a contract from a template">
        <HelpStep n={1}>
          <p>
            To create quickly with ready-made text, click <HelpKey>New from template</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The "New from template" dialog opens and the <HelpKey>Select template</HelpKey> dropdown
            loads. A brief "Loading…" may show until the templates arrive.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Pick a template from the dropdown. If the template has variables, fill them in; optionally
            add a contract number, name, company, deal, contact, dates, amount, and currency.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            Once a template is selected, the "Variables" and "Optional fields" sections appear. Each
            variable shows its {"{{name}}"} code below it so you know which one you're filling.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Click <HelpKey>Generate contract</HelpKey> at the bottom.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A "Contract created" toast appears, the dialog closes, and the new contract shows in the
            list. If a required variable is empty, a red error listing the missing variables appears at
            the bottom of the dialog.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: the quick-view panel (invoices, history, files, PDF)">
        <HelpStep n={1}>
          <p>
            In the table, click the eye-icon (<HelpKey>Quick view</HelpKey>) button on the right of a
            contract row. (Clicking the whole row instead opens the full contract page.)
          </p>
          <HelpCallout kind="see" label="What you'll see">
            A side panel slides in from the right. The top shows the contract name, company, any linked
            deal and contact, then status, type, amount, and date boxes, then notes if there are any.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>
            Scroll down to review the <strong>Invoices</strong>, <strong>History</strong>, and files
            sections.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The Invoices section lists invoices linked to this contract (number, amount, status); if
            there are none you'll see "No invoices linked". The History section shows each change — old
            value struck through, new value in green. The files section has an upload button; hover a
            file to reveal download and delete icons.
          </HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>
            Use the buttons at the bottom of the panel: if the status is draft,{" "}
            <HelpKey>Submit for Approval</HelpKey>, plus <HelpKey>Download PDF</HelpKey>,{" "}
            <HelpKey>Edit Contract</HelpKey>, or <HelpKey>Delete Contract</HelpKey>.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            <HelpKey>Submit for Approval</HelpKey> opens a separate dialog to build approval stages
            (each stage's label is required, the role is optional). <HelpKey>Download PDF</HelpKey>{" "}
            prepares the contract in a new tab. Edit opens the form, and delete opens a confirmation
            dialog.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Step by step: export contracts as XLSX">
        <HelpStep n={1}>
          <p>
            First apply the filters you want (status, tags, advanced filters), then click the{" "}
            <HelpKey>Export XLSX</HelpKey> button at the top-right.
          </p>
          <HelpCallout kind="see" label="What you'll see">
            The browser downloads an XLSX file containing the contracts that match your current filters
            — what you see is what you export. Headers, types and statuses in the file are in the language of
            your interface. An administrator and a manager can export the list.
          </HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>
          The small colored badge in the table (a number inside an amber or red circle) means the
          contract has open <strong>deviations</strong> — red is critical, amber is a regular warning.
          To see only those contracts, tick <HelpKey>Has open deviations</HelpKey> in the{" "}
          <HelpKey>Advanced filters</HelpKey> panel.
        </p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>
          All contracts, tags, and uploaded files are scoped to your organization — you never see
          another org's contracts, and search, export, and invoices all operate only on your organization's
          data.
        </p>
      </HelpCallout>
    </div>
  )
}
