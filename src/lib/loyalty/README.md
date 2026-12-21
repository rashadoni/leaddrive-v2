# Loyalty module

The D8 Loyalty domain: earn rules, tiers, promo codes, the points ledger, tier
progression, redeem rewards, and the auto-earn CRM-event hooks. It is a **clean
leaf module** — it depends only on infrastructure (`@/lib/prisma`,
`@/lib/prisma-decimal`, `@/lib/constants`, `@/lib/rls-context`) and never reaches
into another business domain (invoices / deals / contacts / etc.).

## Public interface — import from `@/lib/loyalty`

External (non-loyalty) **server** code should import the module's entry points
from the barrel `index.ts`, not from individual files:

```ts
import { applyAutoEarn } from "@/lib/loyalty"
```

Key entry points:

- **`applyAutoEarn(prisma, {...})`** — credit rule-driven points on a CRM event.
  Used by the earn hooks: `invoices/[id]/payments`, `contacts`, `deals/[id]`.
  Idempotent on `referenceId`; gated by `settings.loyaltyAutoEarn`. Always
  fire-and-forget at the caller (a loyalty failure must not fail the parent op).
- **`reverseAutoEarn(...)`** — claw back points (e.g. a payment was deleted).
- **`runLoyaltyExpiry` / `runLoyaltyBirthday`** — the cron entry points.
- **`validatePromoApplication` / `calculateDiscount` / `acquirePromoCodeLock`** —
  promo redemption (used by `promo-codes/[id]/redeem`).
- **`resolveTier*` / `loadActiveTiers`**, **`redeemPoints`**, **`LOYALTY_TEMPLATES`**.
- **The till and the card's protection** (`till-guard.ts` — pure rules, `till.ts` —
  reads and writes; not in the barrel, import the files). The till sends what the
  customer paid and `purchaseAward` works the points out; `claimReward` /
  `handOverWaiting` are the one transaction that spends points on a reward and
  records who handed it over and how (`code` / `admin` / `off`). A reward leaves
  the till only with the code sent to the customer's WhatsApp, unless the company
  turned `settings.loyaltyGuard.rewardCode` off. Any new way of giving a reward
  or crediting a purchase goes through these — see CLAUDE.md, «Касса лояльности
  и защита карты».
- **A purchase at the till** (`till-purchase.ts` — pure rules a browser may import,
  `till-purchase-store.ts` — reads and writes, `till-purchase-http.ts` — the request
  body). The bill less the promo code less the points at the company's rate
  (`settings.loyaltyTill.pointValue`); points earned on what was paid; points paid
  only with the customer's code (`points:<n>`); one purchase per request key; a
  cancel within 30 minutes. See CLAUDE.md, «Касса делает всё».
- **The customer's own card** (`self-join.ts` — pure rules, `self-join-store.ts` —
  reads and writes, `self-join-limits.ts` — numbers a browser may import). The
  company's join link `/k/join/<token>`: name and WhatsApp number, a code to that
  number, the member's card. One number — one card, the joining gift once. See
  CLAUDE.md, «Клиент получает карту сам».
- **The dashboard's numbers** (`program-summary.ts` — pure, `program-summary-store.ts`
  — loads). What a visit, a return, sales and a reward are for «Как идёт программа».
- **The card in the phone's wallet** (`wallet/`): `card-face.ts` — what both wallets
  show (pure), `google.ts` — Google Wallet class, card and save link, `apple-pass.ts`
  — the signed .pkpass, `apple-service.ts` — Apple's device web service, `apns.ts` —
  the update push, `sync.ts` — the minute sync, `config.ts` — the platform's keys.
  Setup — `docs/loyalty-wallet-setup.md`; rules — CLAUDE.md, «Карта в кошельке телефона».

## ⚠️ Client-safe boundary

The barrel is **SERVER-ONLY** (it re-exports `auto-earn`, which pulls in Prisma).
Importing it from a `"use client"` component breaks `next build`
(`node:async_hooks`). Client components must import the **pure leaf** files
directly — these have no Prisma and are client-safe:

```ts
import { tierColor } from "@/lib/loyalty/tier-colors"
import { earnPreview } from "@/lib/loyalty/preview"
// also pure: ./limits, ./types
```

## What's in the module

- **Lib:** `src/lib/loyalty/*` (this folder). `index.ts` = the public barrel.
- **Push:** `src/lib/push/expo-push.ts` (generic Expo sender) + `loyalty-push.ts`.
- **API routes:** `src/app/api/v1/loyalty-*`, `src/app/api/v1/promo-codes/*`,
  `src/app/api/v1/public/{portal-loyalty,portal-redeem,portal-push-register}`,
  `src/app/api/cron/loyalty-{expiry,birthday}`.
- **Dashboard UI:** `src/app/(dashboard)/loyalty/**` + `src/components/loyalty/**`.
- **Member UI:** `src/app/portal/loyalty/page.tsx` + the native app (separate repo
  `leaddrive-loyalty-app`, consumes the public `portal-*` APIs).
- **Models** (`prisma/schema.prisma`): `LoyaltyAccount`, `LoyaltyTransaction`,
  `LoyaltyTier`, `LoyaltyEarnRule`, `LoyaltyReward`, `LoyaltyRedemption`,
  `LoyaltyTillCode`, `LoyaltyTillPurchase`, `LoyaltyJoinCode`, `LoyaltyWhatsAppMessage`, `PromoCode`, `PromoCodeRedemption`.
- **Registration:** module `"loyalty"` in `src/lib/modules.ts`; route gate in
  `src/lib/permissions.ts` (`ROUTE_MODULE_MAP`); nav in `src/lib/nav-items.ts`;
  feature flags `loyalty` + `loyalty_portal` on `Organization.features`.
- **Tests:** `src/__tests__/*loyalty*`, `*portal-loyalty*`, `*portal-redeem*`,
  `*push*`, `api-portal-push-register`.

## Boundary rules

- **Inbound** (loyalty → others): only infrastructure. Do NOT import another
  business domain here.
- **Outbound** (others → loyalty): go through `@/lib/loyalty` (the barrel) for
  server code; the pure leaves for client code. New external call sites should
  use the barrel. The cron / portal-* routes are the module's own surface and may
  import internal files directly.
