import type { OrderView } from "@/lib/manufacturing/orders"

/** The order as the API sends it: the same shape, dates as text. */
type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T

export type WorkshopOrder = Json<OrderView>
export type WorkshopStage = WorkshopOrder["stages"][number]
export type WorkshopMaterial = WorkshopOrder["materials"][number]
export interface WorkshopPerson { id: string; name: string; mayManage: boolean }
export interface SpecListItem { id: string; name: string; productId: string | null; unit: string | null; version: number; drawing: { url: string; image: boolean } | null; archived: boolean }
