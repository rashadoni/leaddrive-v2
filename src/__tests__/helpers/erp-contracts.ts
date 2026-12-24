/**
 * For the tests of the books that are not about contracts (ERP card 024): every company has «Без договора» with every
 * organization of the books, as a supplier and as a customer, the moment either appears — the only open one, it stands in
 * a document by itself. Run after the migrations, by the owner of the database.
 */
export const CONTRACTS_STAND_BY_THEMSELVES = `
CREATE FUNCTION test_erp_contracts() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public."erp_contracts" ("organizationId", "id", "legalEntityId", "counterpartyId", "kind", "name", "without")
  SELECT e."organizationId", 'none:' || k.kind || ':' || e."id" || ':' || c."id", e."id", c."id", k.kind, 'Müqaviləsiz', true
    FROM public."erp_legal_entities" e JOIN public."companies" c ON c."organizationId" = e."organizationId" CROSS JOIN (VALUES ('supplier'), ('customer')) k(kind)
   WHERE e."organizationId" = NEW."organizationId"
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END;
$$;
CREATE TRIGGER test_erp_contracts AFTER INSERT ON "companies" FOR EACH ROW EXECUTE FUNCTION test_erp_contracts();
CREATE TRIGGER test_erp_contracts AFTER INSERT ON "erp_legal_entities" FOR EACH ROW EXECUTE FUNCTION test_erp_contracts();
`
