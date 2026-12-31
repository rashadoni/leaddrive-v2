/**
 * The files of an organization that is deleted for good (`hardDeleteTenant`): every one of them leaves the disk, as the
 * privacy policy and the contract with the client promise.
 *
 * A file belongs to an organization in one of two ways, the same two its reader knows (tenant-file-locations.ts):
 *   • it stands in the organization's own directory, `<uploads>/<kind>/<organization>/…`. Those are found on the disk
 *     itself, not from a list, so a kind of file added tomorrow goes too;
 *   • it stands under a bare name that only a row knows. Those are in `NAMED_FILES`, and `tenant-files.test.ts` is red
 *     when a location of that sort is missing there.
 *
 * The names are read BEFORE the cascade takes the rows, the bytes go AFTER the deletion has been committed.
 */
import { readdir, rm, unlink } from "node:fs/promises"
import path from "node:path"
import { BOOKING_PHOTO_DIRECTORY } from "@/lib/booking/service-photo"
import { mobileDocumentStorageRoot } from "@/lib/mtm/mobile-document"
import { MTM_PHOTO_THUMBNAIL_DIR } from "@/lib/mtm/photo-thumbnail-server"
import { runtimePrivateUploadDirectory, runtimePrivateUploadsRoot, runtimePublicUploadDirectory, runtimePublicUploadsRoot } from "@/lib/runtime-paths"
import { isSafeOrganizationPathSegment } from "@/lib/upload-path-policy"

type Rows = { findMany(args: { where: Record<string, unknown>; select: Record<string, true> }): Promise<unknown[]> }
/** The transaction of the deletion. Its rows are typed where they are read. */
export type TenantFileClient = Record<string, Rows>

type NamedFiles = {
  directory: () => string
  names: (client: TenantFileClient, orgId: string) => Promise<Array<string | null>>
  /** Smaller copies of its pictures stand beside them, `.thumbs/<file>.w<width>.webp`. */
  thumbnails?: true
}

const column = (model: string, field: string) => async (client: TenantFileClient, organizationId: string) =>
  ((await client[model].findMany({ where: { organizationId }, select: { [field]: true } })) as Array<Record<string, string | null>>).map((row) => row[field])

/**
 * An address a person could have typed names a file only when it is one of ours and no other organization shows it:
 * the deletion of one client must not take a picture off another's page.
 */
async function ownPictures(client: TenantFileClient, model: string, field: string, addresses: Array<string | null>, prefix: string, others: Record<string, unknown>) {
  const own = [...new Set(addresses.filter((address): address is string => Boolean(address?.startsWith(prefix))))]
  if (own.length === 0) return []
  const shared = (await client[model].findMany({ where: { [field]: { in: own }, ...others }, select: { [field]: true } })) as Array<Record<string, string>>
  const taken = new Set(shared.map((row) => row[field]))
  return own.filter((address) => !taken.has(address)).map((address) => address.slice(prefix.length))
}

export const NAMED_FILES: Readonly<Record<string, NamedFiles>> = {
  "contracts": { directory: () => runtimePublicUploadDirectory("contracts"), names: column("contractFile", "fileName") },
  "tasks": { directory: () => runtimePublicUploadDirectory("tasks"), names: column("taskAttachment", "fileName"), thumbnails: true },
  "deal-files": { directory: () => runtimePublicUploadDirectory("deal-files"), names: column("dealFile", "fileName") },
  "discussion-files": { directory: () => runtimePublicUploadDirectory("discussion-files"), names: column("teamMessageFile", "fileName") },
  "tickets": { directory: () => runtimePublicUploadDirectory("tickets"), names: column("ticketAttachment", "fileName") },
  "e-qaime": { directory: () => runtimePublicUploadDirectory("e-qaime"), names: column("eQaimeInvoice", "pdfFile") },
  "production-drawings": {
    directory: () => runtimePublicUploadDirectory("production-drawings"),
    names: async (client, orgId) => [
      ...(await column("productionSpec", "drawingFile")(client, orgId)),
      ...(await column("productionOrder", "drawingFile")(client, orgId)),
    ],
  },
  "mtm-photos": {
    directory: () => runtimePublicUploadDirectory("mtm-photos"),
    names: async (client, orgId) => (await column("mtmPhoto", "url")(client, orgId)).map((url) => (url?.startsWith("/uploads/mtm-photos/") ? url.slice("/uploads/mtm-photos/".length) : null)),
    thumbnails: true,
  },
  "mtm-documents": { directory: mobileDocumentStorageRoot, names: column("mtmDocument", "storageKey") },
  "mtm-attendance": { directory: () => runtimePrivateUploadDirectory("mtm-attendance"), names: column("mtmAttendanceAttachment", "storageKey") },
  [BOOKING_PHOTO_DIRECTORY]: {
    directory: () => runtimePublicUploadDirectory(BOOKING_PHOTO_DIRECTORY),
    names: async (client, orgId) =>
      ownPictures(client, "bookingPage", "photoUrl", await column("bookingPage", "photoUrl")(client, orgId), `/uploads/${BOOKING_PHOTO_DIRECTORY}/`, { organizationId: { not: orgId } }),
  },
  "logos": {
    directory: () => runtimePublicUploadDirectory("logos"),
    names: async (client, orgId) => {
      const rows = (await client.organization.findMany({ where: { id: orgId }, select: { logo: true } })) as Array<{ logo: string | null }>
      return ownPictures(client, "organization", "logo", rows.map((row) => row.logo), "/uploads/logos/", { id: { not: orgId } })
    },
  },
}

export type TenantNamedFile = { directory: string; name: string; thumbnails: boolean }

/** What only the rows know. Fails when a table cannot be read: the rows must not go while their files are unknown. */
export async function collectTenantNamedFiles(orgId: string, client: TenantFileClient): Promise<TenantNamedFile[]> {
  const found: TenantNamedFile[] = []
  for (const location of Object.values(NAMED_FILES)) {
    const directory = location.directory()
    for (const name of new Set(await location.names(client, orgId))) {
      // A stored name is one file of this directory: anything with a path in it is not ours to follow.
      if (!name || name.startsWith(".") || name !== path.basename(name)) continue
      found.push({ directory, name, thumbnails: Boolean(location.thumbnails) })
    }
  }
  return found
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === "ENOENT"

/** Takes the files off the disk. One that cannot be taken is counted and named in the log, the rest still go. */
export async function removeTenantFiles(orgId: string, named: readonly TenantNamedFile[]): Promise<{ files: number; directories: number; failed: number }> {
  const result = { files: 0, directories: 0, failed: 0 }
  const failed = (what: string, error: unknown) => {
    result.failed += 1
    console.error(`[TENANT] ${what} of ${orgId} stayed on the disk:`, error)
  }

  const thumbnailsOf = new Map<string, Set<string>>()
  for (const { directory, name, thumbnails } of named) {
    if (thumbnails) thumbnailsOf.set(directory, (thumbnailsOf.get(directory) ?? new Set()).add(name))
    try {
      await unlink(path.join(directory, name))
      result.files += 1
    } catch (error) {
      if (!isMissing(error)) failed("a file", error)
    }
  }
  for (const [directory, names] of thumbnailsOf) {
    const cache = path.join(directory, MTM_PHOTO_THUMBNAIL_DIR)
    for (const entry of await readdir(cache).catch(() => [])) {
      const original = /^(.+)\.w\d+\.webp$/.exec(entry)?.[1]
      if (!original || !names.has(original)) continue
      await unlink(path.join(cache, entry)).then(() => { result.files += 1 }, (error) => { if (!isMissing(error)) failed("a thumbnail", error) })
    }
  }

  if (!isSafeOrganizationPathSegment(orgId)) {
    failed("the directories", new Error("organization id is not a directory name"))
    return result
  }
  for (const root of new Set([runtimePublicUploadsRoot(), runtimePrivateUploadsRoot()])) {
    const kinds = await readdir(root, { withFileTypes: true }).catch((error) => {
      if (!isMissing(error)) failed("the directories", error)
      return []
    })
    for (const kind of kinds) {
      if (!kind.isDirectory() && !kind.isSymbolicLink()) continue
      try {
        await rm(path.join(root, kind.name, orgId), { recursive: true })
        result.directories += 1
      } catch (error) {
        if (!isMissing(error)) failed(kind.name, error)
      }
    }
  }
  return result
}
