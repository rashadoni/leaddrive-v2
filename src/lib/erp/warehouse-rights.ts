import { checkPermission, type Role } from "@/lib/permissions"
import { orgRoleAccess } from "@/lib/role-access-server"
import { effectiveProfile, erpRights, type ErpRights } from "@/lib/erp/access"
import type { BookKind, DocumentKind, ReturnKind } from "@/lib/erp/documents"

/** Whoever asks, as a route has them: the profile of «Склад» and «Бухгалтерия» comes with the session. */
export interface ErpAsker { orgId: string; role: string; erpProfile?: string | null }

/** What the person's profile — or, without one, the role — lets them do (lib/erp/access.ts, ERP card 023). */
export const rightsOf = ({ orgId, role, erpProfile }: ErpAsker): ErpRights => erpRights({ role, erpProfile }, orgRoleAccess(orgId))

/** Which documents these rights write: «Реализация» — whoever sells, the others — whoever keeps the stock. */
export const mayWriteKind = (may: ErpRights, kind: DocumentKind): boolean => (kind === "sale" ? may.sell : may.stock)
/** A report of production (card 047a) is written by whoever keeps the stock. */
export const mayWriteProduction = (may: ErpRights): boolean => may.stock
/** What follows an invoice (card 040): goods a buyer brings back are taken by whoever sells, and a new price is written by whoever sees prices. */
export const mayWriteReturn = (may: ErpRights, kind: ReturnKind): boolean => (kind === "customer_return" ? may.sell : kind === "supplier_return" ? may.stock : may.stock && may.cost)
/** Whether the sums of a document are shown: what was sold for, or what was bought for. */
export const seesSums = (may: ErpRights, kind: BookKind): boolean => (kind === "sale" || kind === "customer_return" ? may.salePrices : may.cost)

/** Whether a new line of this kind may be offered the price of the item's card: the sale price, or what it is bought for. */
export const seesPrice = (asker: ErpAsker, kind: DocumentKind): boolean => (kind === "sale" ? rightsOf(asker).salePrices : rights(asker).seesCost)

/** «Номенклатура» and the directories: change them, see purchase prices, load files. */
export function rights(asker: ErpAsker) {
  const access = orgRoleAccess(asker.orgId)
  const may = rightsOf(asker)
  const profile = effectiveProfile(asker.role, asker.erpProfile)
  return {
    mayWrite: may.directories,
    // Without a profile the costs of the CRM are asked by the role; the viewer's wildcard would open them to anyone given that role.
    seesCost: profile ? may.cost : asker.role !== "viewer" && checkPermission(asker.role as Role, "procurement-costs", "read", access),
    /** The sale price on the item's card. */
    seesPrice: may.salePrices,
    mayLoad: profile ? may.settings : may.directories && checkPermission(asker.role as Role, "settings", "write", access),
  }
}

/**
 * «Контрагенты» are the CRM's companies (ERP card 013): seeing them asks the companies' right as well, changing them
 * the companies' write; a new contact person is a new contact of the CRM.
 */
export function counterpartyRights(asker: ErpAsker) {
  const access = orgRoleAccess(asker.orgId)
  return {
    mayRead: checkPermission(asker.role as Role, "companies", "read", access),
    mayWrite: rightsOf(asker).directories && checkPermission(asker.role as Role, "companies", "write", access),
    mayAddContacts: checkPermission(asker.role as Role, "contacts", "write", access),
  }
}
