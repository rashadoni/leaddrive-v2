"use client"

import { createContext, useContext } from "react"
import type { Brand } from "@/lib/brand"

/** Under whose name this page stands, decided by the server while it drew the document (app/layout.tsx). */
export interface PageBrand { brand: Brand; /** A StaffDrive address of a company that is LeadDrive's client (lib/brand-menu.ts). */ personnelOnly: boolean }

const PLAIN: PageBrand = { brand: "leaddrive", personnelOnly: false }
const BrandContext = createContext<PageBrand>(PLAIN)

export const BrandProvider = BrandContext.Provider
export function usePageBrand(): PageBrand {
  return useContext(BrandContext)
}
