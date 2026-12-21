-- Whether the customer sees the sum over the term (owner 2026-12-11: «в КП нигде не указывай годовую сумму,
-- это пугает» — then «чтоб при желании можно указывать годовую сумму»). Off unless the seller ticks it.
ALTER TABLE "quotes" ADD COLUMN "showTermTotal" BOOLEAN NOT NULL DEFAULT false;
