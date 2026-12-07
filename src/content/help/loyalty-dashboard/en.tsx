"use client"

/**
 * Loyalty dashboard — help article (English). Owner 2026-12-06, mockup
 * «Панель лояльности»: the first tab «How the program is going» (who came, who came back, sales
 * on cards, rewards, what to do now, what to check) and the second tab
 * «Points in detail» (the former dashboard: tiers, points, movements).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function LoyaltyDashboardHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You own or run a café, a shop or a salon" goal="See in a minute whether people come with the card, whether they come back, and what to do today">
        The page opens on the <HelpKey>How the program is going</HelpKey> tab. At the top is one sentence: how many people came with the card in the period, how many of them came again and how many rewards you gave. The period switches with <HelpKey>7 days</HelpKey>, <HelpKey>30 days</HelpKey>, <HelpKey>3 months</HelpKey>.
      </HelpScenario>

      <HelpSection title="What the numbers mean">
        <dl className="rounded-md border p-3">
          <HelpDef term="Visit">A day the cashier credited points to the card. Two purchases in a day are one visit. Points for a paid invoice or a won deal are not a visit, nor is a cancelled purchase.</HelpDef>
          <HelpDef term="Again">The customer came on a day and already had a visit on an earlier day.</HelpDef>
          <HelpDef term="Sales on cards">What customers paid at the till — after the promo code and the points. A cancelled purchase is not counted. The till keeps the amount since 6 December 2026; before that it kept only points. Currencies are not added together.</HelpDef>
          <HelpDef term="Average">Sales on cards divided by the number of purchases with an amount.</HelpDef>
          <HelpDef term="Rewards given">Rewards handed over at the till in the period — on the day they were handed over.</HelpDef>
          <HelpDef term="Check">A card credited five or more times in 24 hours, and rewards handed over without the customer's code. Not necessarily abuse — but worth a look.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step">
        <HelpStep n={1}>
          <p>Read the sentence at the top and the four tiles.</p>
          <HelpCallout kind="see" label="What you will see">Members (how many are new, how many got the card themselves via QR), came with the card (and how many in the previous period of the same length), sales on cards with the average, rewards given and the points they took.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Look at «What to do now».</p>
          <HelpCallout kind="see" label="What you will see">Rewards from the customer portal waiting at the till (the «Open the till» button), how many customers have enough for the cheapest reward and how many have not come for more than 30 days. If nothing waits — «Nothing is waiting right now».</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If a yellow «Check» frame appears — open the card.</p>
          <HelpCallout kind="see" label="What you will see">The customer's name, how many times the card was credited in 24 hours and by whom; «Open the card» leads to the member page with the full history.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>Below — the chart and the best customers.</p>
          <HelpCallout kind="see" label="What you will see">Bars by day (for a week) or by week: the green part came for the first time, the blue part came back. On the right — who came most often in the period and how much they spent.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>At the bottom — the latest events in words.</p>
          <HelpCallout kind="see" label="What you will see">A purchase and its points, a reward handed over and how it was confirmed (the customer's code, or without a code — an administrator), points by hand with the reason, a member who joined via QR — and who did it.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>Tiers and detailed point totals are on the «Points in detail» tab.</p>
          <HelpCallout kind="see" label="What you will see">Tier distribution, the top by lifetime points, points earned, redeemed and expired in 30 days, the stream of point movements.</HelpCallout>
        </HelpStep>
        <HelpStep n={7}>
          <p>What happened at the till is on the «Till operations» tab: today, 7 or 30 days.</p>
          <HelpCallout kind="see" label="What you will see">Every purchase — which customer, the sum, the promo code, the points spent and earned, who made it; rewards handed over. A cancelled purchase is struck through, with who cancelled it. A cashier cancels their own purchase within 30 minutes, an administrator any purchase within the same 30 minutes.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>The «Sales on cards» tile starts counting from the first purchase where the cashier entered an amount. Until then it says so — «starts counting with the first purchase at the till».</p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>The page only reads and shows only your company's data. Points cannot be changed from here: the till and the member page do that.</p>
      </HelpCallout>
    </div>
  )
}
