"use client"

/** «Məhsul üzrə qazanc» (/reports/products): sales less the cost of goods, by product. */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey } from "@/components/help/help-content"

export default function ProductProfitHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You answer for the company's sales" goal="See which goods earn and which are sold at a loss">
        Open <HelpKey>Profit by product</HelpKey> in the menu. The product with the largest loss is named at the top; if there is none, it says so.
      </HelpScenario>

      <HelpSection title="How to read the report">
        <HelpStep n={1}>
          <p>Choose the period: this month, last month, this quarter or this year.</p>
          <HelpCallout kind="see" label="What you will see">Sales, cost and profit are counted from the documents posted in those days, without VAT. Returned goods are taken off.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press a product's row.</p>
          <HelpCallout kind="see" label="What you will see">Sales, cost, the average price and the profit on one piece open. For one sold at a loss the least price it needs is written.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>Press <HelpKey>At a loss</HelpKey> or <HelpKey>Best selling</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The order changes: those at a loss or the best selling come first.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Press <HelpKey>Excel</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The same figures are downloaded as a table.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="Good to know">
        <p>Rent, salaries and other expenses are not here: only the profit of the goods themselves is counted. A product with no cost stands apart below; its profit is not made up.</p>
      </HelpSection>
    </div>
  )
}
