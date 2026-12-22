import type { Metadata } from "next"
import { DemoAccessShell } from "@/components/demo-center/demo-access-shell"
import { demoLinkBrand } from "@/lib/demo-center/link-brand"

export const dynamic = "force-dynamic"
export const revalidate = 0

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const brand = await demoLinkBrand((await params).token)
  return {
    title: `Şəxsi demo | ${brand?.company ?? "LeadDrive"}`,
    description: `${brand?.product ?? "LeadDrive"} üçün qorunan, birdəfəlik məhsul demosu.`,
    robots: { index: false, follow: false, nocache: true },
    referrer: "no-referrer",
    ...(brand
      ? {
          icons: { icon: brand.logo, apple: brand.logo },
          // The root layout's: LeadDrive's name on a phone's home screen.
          manifest: null,
          appleWebApp: { capable: false, title: brand.company },
        }
      : {}),
  }
}

/*
 * The locale is pinned by the proxy (`x-locale: az` for this path), not by a
 * provider here: the root provider then loads the one bundle the demo needs.
 * A nested provider would render the same screen but ship a second complete
 * message bundle on top of the first.
 */
export default async function DemoAccessPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return <DemoAccessShell token={token} brandId={(await demoLinkBrand(token))?.id ?? null} />
}
