/** What the devices page and the journal show. */
import { prisma } from "@/lib/prisma"
import { runWithRlsBypass } from "@/lib/rls-context"
import { IDLE_MS } from "./session"
import { passwordOffNeeds, telegramChoices } from "./devices"

export async function platformSignInExists(): Promise<boolean> {
  return runWithRlsBypass(async () => await prisma.platformPasskey.count({ where: { revokedAt: null } }) > 0)
}

export async function readDevicesPage(userId: string) {
  const [needs, choices, rest] = await Promise.all([
    passwordOffNeeds(userId),
    telegramChoices(userId),
    runWithRlsBypass(async () => {
      const [admin, devices, open] = await Promise.all([
        prisma.platformAdmin.findUnique({ where: { userId }, select: { alertUserId: true, passwordSignInOffAt: true } }),
        prisma.platformPasskey.findMany({
          where: { userId, revokedAt: null },
          orderBy: { createdAt: "asc" },
          select: { id: true, label: true, createdAt: true, lastUsedAt: true },
        }),
        prisma.platformSession.groupBy({
          by: ["passkeyId"],
          where: { userId, endedAt: null, passkeyId: { not: null }, expiresAt: { gt: new Date() }, lastSeenAt: { gt: new Date(Date.now() - IDLE_MS) } },
          _count: { _all: true },
        }),
      ])
      return { admin, devices, open: new Set(open.map((row: { passkeyId: string | null }) => row.passkeyId)) }
    }),
  ])
  return {
    needs,
    choices,
    alertUserId: rest.admin?.alertUserId ?? null,
    passwordOff: !!rest.admin?.passwordSignInOffAt,
    devices: rest.devices.map((device: { id: string; label: string; createdAt: Date; lastUsedAt: Date | null }) => ({
      id: device.id,
      label: device.label,
      added: device.createdAt.toISOString(),
      used: device.lastUsedAt?.toISOString() ?? null,
      open: rest.open.has(device.id),
    })),
  }
}

const REASONS: Record<string, string> = { unknown_device: "устройства нет в списке", removed_device: "устройство отключено", refused: "отпечаток не подошёл", password: "пароль не подошёл" }

/** The journal in words. `company` — the customer a change was about, when it was about one. */
export function eventText(kind: string, detail: Record<string, unknown>, company: string | null): string {
  const about = company ? ` · ${company}` : ""
  switch (kind) {
    case "signed_in": return `Вход: ${detail.by ?? "устройство"}`
    case "sign_in_refused": return `Не пустили: ${REASONS[String(detail.reason)] ?? "отказ"}`
    case "signed_out": return "Выход"
    case "signed_out_everywhere": return "Выход на всех устройствах"
    case "device_code_sent": return "Отправлен код для нового устройства"
    case "device_code_wrong": return "Неверный код из письма"
    case "device_added": {
      const removed = Array.isArray(detail.removed) && detail.removed.length > 0 ? `, отключено: ${detail.removed.join(", ")}` : ""
      return `Добавлено устройство «${detail.label ?? ""}»${removed}`
    }
    case "device_removed": return `Отключено устройство «${detail.label ?? ""}»`
    case "paper_code_used": return `Вход по запасному коду, осталось ${detail.left ?? "?"}`
    case "paper_code_wrong": return "Неверный запасной код"
    case "paper_codes_made": return "Сделаны новые запасные коды"
    case "password_sign_in_off": return "Прежний вход по паролю выключен"
    case "password_sign_in_on": return "Прежний вход по паролю включён"
    case "alerts_changed": return detail.telegram ? "Сообщения о входах: Telegram" : "Сообщения о входах: почта"
    case "visit_opened": return `Открыта CRM «${detail.company ?? ""}»: ${detail.reason ?? ""}`
    case "visit_closed": return "Выход из CRM клиента"
    case "changed": {
      const path = String(detail.path ?? "")
      if (detail.method === "DELETE" && /\/tenants\/[^/]+$/.test(path)) return `Удаление клиента${about}`
      if (path.endsWith("/modules")) return `Изменены модули${about}`
      if (path.includes("/reset-password")) return `Сброшен пароль сотрудника${about}`
      if (path.endsWith("/export")) return `Выгрузка данных клиента${about}`
      if (path.endsWith("/clear-demo")) return `Очищены демо-данные${about}`
      if (path.endsWith("/admin/tenants")) return "Создан клиент"
      if (path.includes("/tenants/")) return `Изменён клиент${about}`
      if (path.includes("/plans")) return "Изменены тарифы"
      if (path.includes("/demo")) return "Изменения в Demo Center"
      return "Изменение в управлении"
    }
    default: return kind
  }
}

export async function readJournal(limit = 200) {
  return runWithRlsBypass(async () => {
    const rows: { id: string; at: Date; kind: string; detail: unknown; ip: string | null; device: string | null }[] =
      await prisma.platformEvent.findMany({ orderBy: { at: "desc" }, take: limit })
    const details = rows.map((row) => (row.detail && typeof row.detail === "object" ? row.detail : {}) as Record<string, unknown>)
    const tenantOf = (detail: Record<string, unknown>) => /\/tenants\/([^/]+)/.exec(String(detail.path ?? ""))?.[1] ?? null
    const ids = [...new Set(details.map(tenantOf).filter((id): id is string => !!id))]
    const companies = new Map<string, string>(
      (ids.length > 0 ? await prisma.organization.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [])
        .map((org: { id: string; name: string }) => [org.id, org.name]),
    )
    return rows.map((row, index) => ({
      id: row.id,
      at: row.at.toISOString(),
      text: eventText(row.kind, details[index], companies.get(tenantOf(details[index]) ?? "") ?? null),
      alarming: ["sign_in_refused", "device_code_wrong", "paper_code_wrong", "paper_code_used"].includes(row.kind),
      from: [row.device, row.ip].filter(Boolean).join(", "),
    }))
  })
}
