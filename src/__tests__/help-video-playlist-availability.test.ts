/**
 * A screen's list plays only the films recorded in the viewer's language (2026-12-07). Since 2026-12-08 every contract
 * film exists in all three languages, so the real manifest no longer shows the rule: this file gives the list a
 * language where only some of its films exist and checks that the others drop out, never play a missing file.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("@/content/help/video-availability.generated", () => ({
  HELP_VIDEO_AVAILABILITY: {
    "contract-detail": ["az", "en", "ru"],
    "contract-signing": ["az", "ru"],
    "contract-documents": ["az"],
    "contract-changes": ["az", "ru"],
    "contract-ending": ["az"],
  },
}))

import { getHelpVideoAsset, getHelpVideoForSlug, getHelpVideoPlaylist } from "@/content/help/video-assets"

describe("a screen's list in a language where only some of its films exist", () => {
  it("keeps the recorded ones in their order and drops the rest", () => {
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-detail", "az")!, "az").map((film) => film.slug)).toEqual([
      "contract-detail", "contract-signing", "contract-documents", "contract-changes", "contract-ending",
    ])
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-detail", "ru")!, "ru").map((film) => film.slug)).toEqual([
      "contract-detail", "contract-signing", "contract-changes",
    ])
    expect(getHelpVideoPlaylist(getHelpVideoForSlug("contract-detail", "en")!, "en").map((film) => film.slug)).toEqual(["contract-detail"])
  })
  it("never names a file that was not recorded", () => {
    for (const film of getHelpVideoPlaylist(getHelpVideoForSlug("contract-detail", "ru")!, "ru")) {
      expect(() => getHelpVideoAsset(film, "ru")).not.toThrow()
    }
    expect(getHelpVideoForSlug("contract-documents", "ru")).toBeNull()
  })
})
