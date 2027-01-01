-- How many times a page of the marketing site was opened and its button pressed (src/lib/site-steps).
-- A number per day, page, step and source — nothing of a person: no address, no cookie, no identifier.

CREATE TABLE "site_step_counts" (
    "day" DATE NOT NULL,
    "page" TEXT NOT NULL,
    "step" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "site_step_counts_pkey" PRIMARY KEY ("day", "page", "step", "source")
);

-- Only the words the code knows: whoever calls the public address cannot fill the table with their own.
ALTER TABLE "site_step_counts"
  ADD CONSTRAINT "site_step_counts_page_check" CHECK ("page" IN ('home', 'sales', 'solution', 'compare', 'blog', 'other')),
  ADD CONSTRAINT "site_step_counts_step_check" CHECK ("step" IN ('open', 'press')),
  ADD CONSTRAINT "site_step_counts_source_check" CHECK ("source" IN ('instagram', 'facebook', 'google', 'whatsapp', 'tiktok', 'direct', 'other'));

-- Belongs to no company: seen only under the bypass, like trial_signups.
ALTER TABLE "site_step_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "site_step_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY "site_step_counts_system_bypass" ON "site_step_counts"
  USING (current_setting('app.rls_bypass', true) = 'on')
  WITH CHECK (current_setting('app.rls_bypass', true) = 'on');
