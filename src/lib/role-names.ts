import { baseRoleOf } from "./role-ids"

/** What the ready roles are called on screen: az, ru, en — the words of `settings.role_*` (a test keeps them equal). */
const READY: Record<string, readonly [string, string, string]> = {
  admin: ["Administrator", "Администратор", "Administrator"],
  manager: ["Rəhbər", "Руководитель", "Manager"],
  sales: ["Satıcı", "Продавец", "Salesperson"],
  support: ["Dəstək", "Поддержка", "Support"],
  ticketing: ["Müraciət operatoru", "Оператор обращений", "Ticket agent"],
  finance: ["Maliyyəçi", "Финансист", "Finance"],
  accountant: ["Mühasib", "Бухгалтер", "Accountant"],
  procurement: ["Təchizatçı", "Закупщик", "Buyer"],
  storekeeper: ["Anbardar", "Кладовщик", "Storekeeper"],
  hr: ["Kadr mütəxəssisi", "Кадровик", "HR"],
  marketing: ["Marketoloq", "Маркетолог", "Marketer"],
  viewer: ["Müşahidəçi", "Наблюдатель", "Viewer"],
}
export const appRoleName = (role: string): readonly string[] => READY[role] ?? []

/** The modules' picture a role is drawn with (`public/icons/modules`). */
const PICTURE: Record<string, string> = {
  admin: "settings", manager: "kpi", sales: "sales", support: "support", ticketing: "omni", finance: "finance", accountant: "accounting",
  procurement: "procurement", storekeeper: "warehouse", hr: "personnel", marketing: "marketing", viewer: "reports",
  star: "kpi", till: "pos", law: "contracts", truck: "field", chart: "reports", student: "boards", key: "approvals",
  tools: "manufacturing", heart: "loyalty", megaphone: "social",
}
export const rolePicture = (role: { id: string; icon?: string }): string => PICTURE[role.icon ?? baseRoleOf(role.id)] ?? "crm"
