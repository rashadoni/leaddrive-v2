"use client"

/**
 * Loyalty till — help article (English). Owner 2026-12-07, mockup «Касса делает всё»: the cashier finds the
 * customer, types only the amount, a promo code if named, and part of the bill in points; the program works out
 * the rest. Words follow the screen (messages slice2.loyaltyTill / loyaltyPos).
 */
import { HelpScenario, HelpSection, HelpStep, HelpCallout, HelpKey, HelpDef } from "@/components/help/help-content"

export default function LoyaltyPosHelpEn() {
  return (
    <div className="space-y-6">
      <HelpScenario persona="You are a cashier or the manager of a shop, salon or café" goal="Record a purchase on a loyalty card in half a minute: find the customer, type the amount — the program works out the rest">
        The till opens from the menu: <HelpKey>Loyalty Program</HelpKey> → <HelpKey>Loyalty POS</HelpKey>. You type only the purchase amount and, if needed, a promo code and how many points the customer spends. What to pay and how many points the purchase earns is worked out by the server from your program&apos;s rules — the cashier never types points.
      </HelpScenario>

      <HelpSection title="What is on the screen">
        <dl className="rounded-md border p-3">
          <HelpDef term="Customer">Search by phone, card number (the 8 characters on the card, a space is fine: 7Q4K D2XA) or the QR on the customer&apos;s card. <HelpKey>Scan QR</HelpKey> turns the camera on. With a USB or Bluetooth QR scanner just read the card: no need to click the field, and the keyboard language does not matter.</HelpDef>
          <HelpDef term="The customer's card">Name, points balance and what it is worth in money, tier and its multiplier, how far the next tier is and when the customer last came.</HelpDef>
          <HelpDef term="Purchase">The purchase amount, a promo code, the <HelpKey>Pay part with points</HelpKey> tick and the total on the right: what to pay and how many points it earns.</HelpDef>
          <HelpDef term="Hand over a reward">The program&apos;s rewards with their price in points, and rewards the customer claimed in the portal and has not collected yet.</HelpDef>
          <HelpDef term="Today at the till">Today&apos;s purchases and rewards handed over: which customer, the amount, the points and who recorded it. A cancelled purchase is struck through.</HelpDef>
        </dl>
      </HelpSection>

      <HelpSection title="Step by step: a purchase">
        <HelpStep n={1}>
          <p>Type the customer&apos;s phone or card number, or scan the QR, and press <HelpKey>Find</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The customer&apos;s card on the left and the purchase form on the right. A customer without a card who is in the CRM&apos;s contacts gets the card with this purchase — the screen says «New member».</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Fill in the <HelpKey>Purchase amount</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">On the right — <strong>To pay</strong> and <strong>Earns</strong>: how many points this purchase gives, by which rule and with which tier multiplier.</HelpCallout>
        </HelpStep>
        <HelpStep n={3}>
          <p>If the customer names a promo code, type it and press <HelpKey>Apply</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">A green line with the discount and the code&apos;s end date, and a minus line for the code in the total. A code that does not fit (expired, the minimum not reached, already used by this customer) is refused with the reason, and there is no discount.</HelpCallout>
        </HelpStep>
        <HelpStep n={4}>
          <p>If the customer pays part with points, tick <HelpKey>Pay part with points</HelpKey> and type how many points to spend.</p>
          <HelpCallout kind="see" label="What you will see">What these points are worth in money and the most that can be spent. Points that are not there are not taken at all, and the till says so — they are never quietly cut down. Points are earned only on the part paid in money.</HelpCallout>
        </HelpStep>
        <HelpStep n={5}>
          <p>Press <HelpKey>Record the purchase</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">Without points the purchase is recorded at once. With points, a six-digit code goes to the customer&apos;s WhatsApp: ask for it, type it and press <HelpKey>Confirm and record</HelpKey>. The code is valid for 5 minutes; after five wrong tries a new one is needed.</HelpCallout>
        </HelpStep>
        <HelpStep n={6}>
          <p>If the customer cannot get the code (no number, no WhatsApp), only an administrator records the payment with points — with <HelpKey>Record without a code</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">The link <HelpKey>The customer cannot get the code</HelpKey> under the code field opens this button. The purchase is recorded with the administrator&apos;s name and a note that no code was entered.</HelpCallout>
        </HelpStep>
        <HelpStep n={7}>
          <p>Done — press <HelpKey>Next customer</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">«Purchase recorded»: what was paid, how many points were spent and earned, the new balance and the new tier if the customer reached it. The purchase appears in «Today at the till».</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpSection title="A mistake — cancel it">
        <p>
          For 30 minutes after a purchase the button <HelpKey>Cancel the purchase</HelpKey> is shown. A cashier cancels their own purchase, an administrator any. The points that paid come back, the earned points are taken off, and the promo code is free again. If the customer has already spent the earned points, the till refuses — an administrator then corrects the balance on the member&apos;s page.
        </p>
      </HelpSection>

      <HelpSection title="Step by step: hand over a reward">
        <HelpStep n={1}>
          <p>Find the customer and open the <HelpKey>Hand over a reward</HelpKey> tab.</p>
          <HelpCallout kind="see" label="What you will see">The program&apos;s rewards with their price in points; for those the customer cannot afford yet — how many points are short. On top — rewards the customer claimed in the portal: their points are already spent, they only need handing over.</HelpCallout>
        </HelpStep>
        <HelpStep n={2}>
          <p>Press <HelpKey>Hand over</HelpKey> by the reward, type the code from the customer&apos;s WhatsApp and press <HelpKey>Confirm and hand over</HelpKey>.</p>
          <HelpCallout kind="see" label="What you will see">«Handed over» — how many points were spent and how many are left. A code for one reward does not work for another. Only an administrator hands over without a code.</HelpCallout>
        </HelpStep>
      </HelpSection>

      <HelpCallout kind="tip">
        <p>The rate «1 point = …» and the code protection are set by an administrator in the <HelpKey>Loyalty Builder</HelpKey>, on the cards «Paying with points at the till» and «Card protection». Until the rate is set, the till has no «Pay part with points» — points go to rewards only.</p>
      </HelpCallout>

      <HelpCallout kind="security">
        <p>Staff credit points to one card at most five times a day — after that only an administrator does. Every operation is recorded with the cashier&apos;s name. Searching by phone works only for people who may see customers&apos; phones; others search by card or QR. Purchases are recorded by the Sales and Manager roles and an administrator; Support only sees the till.</p>
      </HelpCallout>
    </div>
  )
}
