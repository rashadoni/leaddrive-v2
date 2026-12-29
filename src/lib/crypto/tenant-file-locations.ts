/**
 * Where customer files live and which tenant each belongs to — shared by the
 * sealing backfill (`/api/cron/tenant-file-encryption-backfill`) and the data
 * key sweep (`/api/cron/tenant-data-key-reencrypt`).
 *
 * The tenant of every file comes from the same place its reader takes it:
 * the `<orgId>` directory for path-encoded uploads, the owning row for bare
 * stored names. Thumbnails come after photos, so a re-sealed cache entry stays
 * newer than its re-sealed original. Callers run under `runWithRlsBypass`:
 * the owner lookups span every tenant.
 */
import path from "node:path"
import { prisma } from "@/lib/prisma"
import {
  ownedFileLocation,
  pathEncodedLocation,
  type TenantFileLocation,
} from "@/lib/crypto/tenant-file-backfill"
import { runtimePrivateUploadDirectory, runtimePublicUploadDirectory } from "@/lib/runtime-paths"
import { mobileDocumentStorageRoot } from "@/lib/mtm/mobile-document"
import { MTM_PHOTO_THUMBNAIL_DIR } from "@/lib/mtm/photo-thumbnail-server"

// Customer files only. Logos, email images and social logos are public by
// design and stay plain (see tenant-file-readers-guard.test.ts).
const PATH_ENCODED_SUBDIRS = ["inbox", "web-chat", "whatsapp", "telegram", "contract-images", "avatars", "mtm-invoices"] as const

// The exported prisma client is untyped here, so rows are typed at the call.
function ownersBy<T extends { organizationId: string }>(key: (row: T) => string) {
  return (rows: T[]) => new Map<string, string>(rows.map((row) => [key(row), row.organizationId]))
}

export function tenantFileLocations(): TenantFileLocation[] {
  const photoUrl = (name: string) => `/uploads/mtm-photos/${name}`
  const photoOwners = async (names: string[]) => {
    const rows: Array<{ url: string; organizationId: string }> = await prisma.mtmPhoto.findMany({
      where: { url: { in: names.map(photoUrl) } },
      select: { url: true, organizationId: true },
    })
    return new Map<string, string>(rows.map((row) => [row.url.slice(photoUrl("").length), row.organizationId]))
  }
  const photosDirectory = runtimePublicUploadDirectory("mtm-photos")

  return [
    ...PATH_ENCODED_SUBDIRS.map((subdir) => pathEncodedLocation(subdir, runtimePublicUploadDirectory(subdir))),
    ownedFileLocation("mtm-photos", photosDirectory, photoOwners),
    // `.thumbs/<photo file>.w<width>.webp` belongs to its photo's tenant.
    ownedFileLocation(
      "mtm-photo-thumbnails",
      path.join(photosDirectory, MTM_PHOTO_THUMBNAIL_DIR),
      photoOwners,
      (fileName) => /^(.+)\.w\d+\.webp$/.exec(fileName)?.[1] ?? null,
    ),
    ownedFileLocation("contracts", runtimePublicUploadDirectory("contracts"), async (names) =>
      ownersBy<{ fileName: string; organizationId: string }>((row) => row.fileName)(
        await prisma.contractFile.findMany({ where: { fileName: { in: names } }, select: { fileName: true, organizationId: true } }),
      )),
    ownedFileLocation("tasks", runtimePublicUploadDirectory("tasks"), async (names) =>
      ownersBy<{ fileName: string; organizationId: string }>((row) => row.fileName)(
        await prisma.taskAttachment.findMany({ where: { fileName: { in: names } }, select: { fileName: true, organizationId: true } }),
      )),
    // `tasks/.thumbs/<file>.w<width>.webp` — thumbnails of pictures in task messages.
    ownedFileLocation(
      "task-photo-thumbnails",
      path.join(runtimePublicUploadDirectory("tasks"), MTM_PHOTO_THUMBNAIL_DIR),
      async (names) =>
        ownersBy<{ fileName: string; organizationId: string }>((row) => row.fileName)(
          await prisma.taskAttachment.findMany({ where: { fileName: { in: names } }, select: { fileName: true, organizationId: true } }),
        ),
      (fileName) => /^(.+)\.w\d+\.webp$/.exec(fileName)?.[1] ?? null,
    ),
    ownedFileLocation("deal-files", runtimePublicUploadDirectory("deal-files"), async (names) =>
      ownersBy<{ fileName: string; organizationId: string }>((row) => row.fileName)(
        await prisma.dealFile.findMany({ where: { fileName: { in: names } }, select: { fileName: true, organizationId: true } }),
      )),
    // A drawing is named by its recipe and by every order made while it was there.
    ownedFileLocation("production-drawings", runtimePublicUploadDirectory("production-drawings"), async (names) =>
      ownersBy<{ drawingFile: string | null; organizationId: string }>((row) => row.drawingFile ?? "")([
        ...(await prisma.productionSpec.findMany({ where: { drawingFile: { in: names } }, select: { drawingFile: true, organizationId: true } })),
        ...(await prisma.productionOrder.findMany({ where: { drawingFile: { in: names } }, select: { drawingFile: true, organizationId: true } })),
      ])),
    // Files of «Müzakirə», the staff's conversation in a record's card (src/lib/discussions/files.ts).
    ownedFileLocation("discussion-files", runtimePublicUploadDirectory("discussion-files"), async (names) =>
      ownersBy<{ fileName: string; organizationId: string }>((row) => row.fileName)(
        await prisma.teamMessageFile.findMany({ where: { fileName: { in: names } }, select: { fileName: true, organizationId: true } }),
      )),
    ownedFileLocation("tickets", runtimePublicUploadDirectory("tickets"), async (names) =>
      ownersBy<{ fileName: string; organizationId: string }>((row) => row.fileName)(
        await prisma.ticketAttachment.findMany({ where: { fileName: { in: names } }, select: { fileName: true, organizationId: true } }),
      )),
    ownedFileLocation("mtm-documents", mobileDocumentStorageRoot(), async (names) =>
      ownersBy<{ storageKey: string; organizationId: string }>((row) => row.storageKey)(
        await prisma.mtmDocument.findMany({ where: { storageKey: { in: names } }, select: { storageKey: true, organizationId: true } }),
      )),
    // The company's stamp and signatures (src/lib/company-marks.ts): `<orgId>/<kind>-<hex>.png`.
    pathEncodedLocation("company-marks", runtimePrivateUploadDirectory("company-marks")),
    // PDFs sent for signature and their finished copies (src/lib/sign-docs/files.ts): `<orgId>/<hex>.pdf`.
    pathEncodedLocation("sign-documents", runtimePrivateUploadDirectory("sign-documents")),
    // Receipts and offers attached to a request (src/lib/requests/files.ts): `<orgId>/<hex>.<ext>`.
    pathEncodedLocation("approval-files", runtimePrivateUploadDirectory("approval-files")),
    // Supplier bills as they were sent (src/lib/finance/bill-files.ts): `<orgId>/<hex>.<ext>`.
    pathEncodedLocation("bill-files", runtimePrivateUploadDirectory("bill-files")),
    // Payment orders customers attached on the page of an invoice (src/lib/invoices/answer-files.ts): `<orgId>/<hex>.<ext>`.
    pathEncodedLocation("invoice-answers", runtimePrivateUploadDirectory("invoice-answers")),
    // Drawings and price lists of purchasing (src/lib/procurement/files.ts): `<orgId>/<hex>.<ext>`.
    pathEncodedLocation("procurement-files", runtimePrivateUploadDirectory("procurement-files")),
    // Bank statements as the bank gave them (src/lib/finance/bank-statement/files.ts): `<orgId>/<hex>.<ext>`.
    pathEncodedLocation("bank-statements", runtimePrivateUploadDirectory("bank-statements")),
    // Photos of receipts sent to a loyalty campaign (src/lib/loyalty/campaign/photos.ts).
    pathEncodedLocation("loyalty-receipts", runtimePrivateUploadDirectory("loyalty-receipts")),
    ownedFileLocation("mtm-attendance", runtimePrivateUploadDirectory("mtm-attendance"), async (names) =>
      ownersBy<{ storageKey: string; organizationId: string }>((row) => row.storageKey)(
        await prisma.mtmAttendanceAttachment.findMany({ where: { storageKey: { in: names } }, select: { storageKey: true, organizationId: true } }),
      )),
  ]
}
