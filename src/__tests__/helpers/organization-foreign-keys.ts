import { readFileSync } from "node:fs"
import path from "node:path"

/**
 * The foreign keys to `organizations` that prisma/schema.prisma does not declare.
 *
 * `prisma db push` builds a test database from the schema, so it has none of
 * them, while production has every one — made by the migrations. A test that
 * deletes an organization runs this SQL right after the push; without it the
 * tenant's rows would silently stay, and the test would prove nothing about the
 * cascade. A key that is already there is left alone, so a test that takes its own
 * tables' keys from their migration runs this after them.
 * src/__tests__/organization-foreign-keys.test.ts holds every such test to it.
 */
export function organizationForeignKeys(): string {
  return readFileSync(path.join(process.cwd(), "scripts/ci/organization-foreign-keys.sql"), "utf8")
}
