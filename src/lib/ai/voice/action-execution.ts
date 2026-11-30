import { Prisma } from "@prisma/client"
import type { AuthResult } from "@/lib/api-auth"
import { prisma } from "@/lib/prisma"
import { createTaskCommand } from "@/lib/crm-commands/task/create-task"
import { createLeadCommand } from "@/lib/crm-commands/lead/create-lead"
import { updateLeadCommand } from "@/lib/crm-commands/lead/update-lead"
import { createDealCommand } from "@/lib/crm-commands/deal/create-deal"
import { convertLeadToDealCommand } from "@/lib/crm-commands/lead/convert-lead-to-deal"
import { updateTaskCommand } from "@/lib/crm-commands/task/update-task"
import { updateDealCommand } from "@/lib/crm-commands/deal/update-deal"
import { createCompanyCommand } from "@/lib/crm-commands/company/create-company"
import { runVoiceBookingCommand } from "./booking-write"
import { createContactCommand, updateContactCommand } from "@/lib/crm-commands/contact/contact"
import { createActivityCommand } from "@/lib/crm-commands/activity/create-activity"
import { createTicketCommand } from "@/lib/crm-commands/ticket/create-ticket"
import { addTicketCommentCommand } from "@/lib/crm-commands/ticket/ticket-comment"
import { updateTicketCommand } from "@/lib/crm-commands/ticket/update-ticket"
import { runVoicePhoneOrderCommand } from "@/lib/crm-commands/phone-order/phone-order-voice"
import {
  addTaskChecklistItemCommand,
  addTaskCommentCommand,
  logTaskTimeCommand,
  setTaskChecklistItemDoneCommand,
} from "@/lib/crm-commands/task/task-work"
import {
  assignFieldContactCommand,
  decideAttendanceRequestCommand,
  giveFieldTaskCommand,
  publishFieldRouteCommand,
  sendFieldMessageCommand,
} from "@/lib/crm-commands/mtm/manager-actions"
import {
  dispatchCollectedCommandEffects,
  type CrmCommandPostCommitEffect,
} from "@/lib/crm-commands/execution-context"
import { hashAiActionIntentPayload } from "./action-intent"
import { hashAiVoiceActionExecutionLeaseToken } from "./action-execution-lease"
import {
  AI_VOICE_ACTION_ENTITY_TYPES,
  getAiVoiceActionDefinition,
  isAiVoiceActionType,
  parseAiVoiceActionPayload,
  type AiVoiceActionEntityType,
  type AiVoiceActionType,
} from "./action-registry"

type JsonObject = Record<string, unknown>

type ExecutableIntent = Readonly<{
  id: string
  organizationId: string
  userId: string
  voiceSessionId: string
  actionType: string
  normalizedPayload: unknown
  state: string
  revision: number
  payloadHash: string
  providerToolCallId: string | null
  targetEntityId: string | null
  resultEntityType: string | null
  resultEntityId: string | null
  resultPayload: unknown
  executionLeaseToken: string | null
  executionLeaseExpiresAt: Date | null
}>

export type ExecuteClaimedAiVoiceActionInput = Readonly<{
  intentId: string
  executionLeaseToken: string
}>

export type AiVoiceActionExecutionResult = Readonly<{
  intentId: string
  state: "succeeded"
  actionType: AiVoiceActionType
  revision: number
  payloadHash: string
  result: Readonly<{
    entityType: AiVoiceActionEntityType
    entityId: string
  }>
  replayed: boolean
}>

type StoredResultPayload = Readonly<{
  contract: 1
  actionType: AiVoiceActionType
  entityType: AiVoiceActionEntityType
  entityId: string
}>

export class AiVoiceActionExecutionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 404 | 409,
  ) {
    super(message)
    this.name = "AiVoiceActionExecutionError"
  }
}

function storedResultPayload(intent: ExecutableIntent): StoredResultPayload {
  const payload = intent.resultPayload
  if (
    !payload
    || typeof payload !== "object"
    || Array.isArray(payload)
    || (payload as JsonObject).contract !== 1
    || !isAiVoiceActionType((payload as JsonObject).actionType)
    || (payload as JsonObject).actionType !== intent.actionType
    // Все виды результата, а не только первые три: иначе повтор уже
    // выполненного действия с компанией или записью поля отвечал «результат
    // испорчен» вместо самого результата.
    || !(AI_VOICE_ACTION_ENTITY_TYPES as readonly string[]).includes(String((payload as JsonObject).entityType))
    || typeof (payload as JsonObject).entityId !== "string"
    || !(payload as JsonObject).entityId
    || intent.resultEntityType !== (payload as JsonObject).entityType
    || intent.resultEntityId !== (payload as JsonObject).entityId
  ) {
    throw new AiVoiceActionExecutionError(
      "INVALID_STORED_RESULT",
      "The stored action result is invalid",
      409,
    )
  }
  return payload as StoredResultPayload
}

function serializeSucceeded(
  intent: ExecutableIntent,
  result: StoredResultPayload,
  replayed: boolean,
): AiVoiceActionExecutionResult {
  return {
    intentId: intent.id,
    state: "succeeded",
    actionType: result.actionType,
    revision: intent.revision,
    payloadHash: intent.payloadHash,
    result: {
      entityType: result.entityType,
      entityId: result.entityId,
    },
    replayed,
  }
}

async function runCanonicalCommand(
  tx: Prisma.TransactionClient,
  auth: AuthResult,
  intent: ExecutableIntent & { actionType: AiVoiceActionType },
  payload: JsonObject,
  postCommitEffects: CrmCommandPostCommitEffect[],
): Promise<StoredResultPayload> {
  const actor = {
    organizationId: auth.orgId,
    userId: auth.userId,
    role: auth.role,
    source: "voice" as const,
    voiceSessionId: intent.voiceSessionId,
    voiceAction: intent.actionType,
    actionIntentId: intent.id,
    ...(intent.providerToolCallId ? { providerToolCallId: intent.providerToolCallId } : {}),
  }
  const execution = { transaction: tx, postCommitEffects }

  let entityId: string
  if (intent.actionType === "create_task") {
    entityId = (await createTaskCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "create_lead") {
    entityId = (await createLeadCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "update_lead") {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    entityId = (await updateLeadCommand(actor, intent.targetEntityId, payload, execution)).entity.id
  } else if (intent.actionType === "create_deal") {
    entityId = (await createDealCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "create_company") {
    entityId = (await createCompanyCommand(actor, payload, execution)).entity.id
  } else if (
    intent.actionType === "add_task_comment"
    || intent.actionType === "add_task_checklist_item"
    || intent.actionType === "set_task_checklist_item_done"
    || intent.actionType === "log_task_time"
  ) {
    // Работа внутри задачи: результат — сама задача (на неё ведёт «готово»).
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    const taskWork = {
      add_task_comment: addTaskCommentCommand,
      add_task_checklist_item: addTaskChecklistItemCommand,
      set_task_checklist_item_done: setTaskChecklistItemDoneCommand,
      log_task_time: logTaskTimeCommand,
    }[intent.actionType]
    entityId = (await taskWork(actor, intent.targetEntityId, payload, execution)).task.id
  } else if (intent.actionType === "give_field_task") {
    entityId = (await giveFieldTaskCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "send_field_message") {
    entityId = (await sendFieldMessageCommand(actor, payload, execution)).entity.threadId
  } else if (intent.actionType === "decide_attendance_request") {
    entityId = (await decideAttendanceRequestCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "publish_field_route") {
    entityId = (await publishFieldRouteCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "assign_field_contact") {
    entityId = (await assignFieldContactCommand(actor, payload, execution)).entity.contactId
  } else if (intent.actionType === "create_contact") {
    entityId = (await createContactCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "update_contact") {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    entityId = (await updateContactCommand(actor, intent.targetEntityId, payload, execution)).entity.id
  } else if (
    intent.actionType === "log_contact_activity"
    || intent.actionType === "log_company_activity"
    || intent.actionType === "log_deal_activity"
    || intent.actionType === "log_lead_activity"
  ) {
    // Запись в ленту карточки. Карточка — цель черновика, проверенная при
    // подготовке квитанции; в полях её нет. Ссылки — те же, что ставит экран
    // этой карточки, иначе запись не появилась бы в её ленте.
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    const id = intent.targetEntityId
    const link = {
      log_contact_activity: { contactId: id, relatedType: "contact", relatedId: id },
      log_company_activity: { companyId: id },
      log_deal_activity: { relatedType: "deal", relatedId: id },
      log_lead_activity: { relatedType: "lead", relatedId: id },
    }[intent.actionType]
    await createActivityCommand(actor, { ...payload, ...link }, execution)
    entityId = id
  } else if (intent.actionType === "create_ticket") {
    entityId = (await createTicketCommand(actor, payload, execution)).entity.id
  } else if (intent.actionType === "add_ticket_note" || intent.actionType === "reply_to_ticket") {
    // Внутренняя заметка или ответ клиенту — решает действие квитанции, а не поле.
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    entityId = (await addTicketCommentCommand(actor, intent.targetEntityId, {
      comment: payload.comment,
      isInternal: intent.actionType === "add_ticket_note",
    }, execution)).ticket.id
  } else if (intent.actionType === "update_ticket") {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    entityId = (await updateTicketCommand(actor, intent.targetEntityId, payload, execution)).entity.id
  } else if (
    intent.actionType === "cancel_booking"
    || intent.actionType === "set_booking_outcome"
    || intent.actionType === "set_booking_deposit"
  ) {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    // Всё делает команда брони — та же, что за кнопками в панели: версия,
    // блокировки, событие, письмо клиенту и собственная память о повторе.
    entityId = (await runVoiceBookingCommand(
      actor,
      intent.actionType,
      intent.targetEntityId,
      payload,
      execution,
    )).bookingId
  } else if (
    intent.actionType === "update_phone_order_line"
    || intent.actionType === "add_phone_order_line"
    || intent.actionType === "remove_phone_order_line"
    || intent.actionType === "confirm_phone_order"
    || intent.actionType === "reject_phone_order"
  ) {
    // Заказ, строку и товар положил сервер; команда сверяет версию заказа.
    entityId = (await runVoicePhoneOrderCommand(actor, intent.actionType, payload, execution)).orderId
  } else if (intent.actionType === "update_task") {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    entityId = (await updateTaskCommand(actor, intent.targetEntityId, payload, execution)).entity.id
  } else if (intent.actionType === "update_deal" || intent.actionType === "move_deal_stage") {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    // Same command, different receipt: the actor carries which one, and the
    // command's field list follows it.
    entityId = (await updateDealCommand(actor, intent.targetEntityId, payload, execution)).entity.id
  } else {
    if (!intent.targetEntityId) {
      throw new AiVoiceActionExecutionError("TARGET_REQUIRED", "The action target is missing", 409)
    }
    entityId = (await convertLeadToDealCommand(
      actor,
      intent.targetEntityId,
      payload,
      execution,
    )).deal.id
  }

  const definition = getAiVoiceActionDefinition(intent.actionType)
  return {
    contract: 1,
    actionType: intent.actionType,
    entityType: definition.resultEntityType,
    entityId,
  }
}

/**
 * Execute an already-claimed voice action. This function is intentionally not
 * exposed by an API route: proof consumption and execution claiming belong to
 * the later commit slice. The CRM mutation, terminal receipt and immutable
 * `succeeded` event share one transaction, so a crash cannot leave a committed
 * entity without a replayable result.
 */
export async function executeClaimedAiVoiceAction(
  auth: AuthResult,
  input: ExecuteClaimedAiVoiceActionInput,
): Promise<AiVoiceActionExecutionResult> {
  // Привязка клиента поля держится на Serializable — так же, как у экрана
  // (contact-bulk-assignment-execute.ts): две одновременные привязки одного
  // клиента иначе дали бы ему двух главных сотрудников. Вид действия читается
  // до транзакции только чтобы выбрать её уровень; всё решающее перечитывается
  // внутри.
  const kind = await prisma.aiActionIntent.findFirst({
    where: { id: input.intentId, organizationId: auth.orgId, userId: auth.userId, parentIntentId: null },
    select: { actionType: true },
  })
  const serializable = kind?.actionType === "assign_field_contact"
  const completed = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const intent = await tx.aiActionIntent.findFirst({
      where: {
        id: input.intentId,
        organizationId: auth.orgId,
        userId: auth.userId,
        parentIntentId: null,
      },
    }) as ExecutableIntent | null
    if (!intent) {
      throw new AiVoiceActionExecutionError("INTENT_NOT_FOUND", "The action intent was not found", 404)
    }
    if (intent.executionLeaseToken !== input.executionLeaseToken) {
      throw new AiVoiceActionExecutionError("EXECUTION_LEASE_MISMATCH", "The execution lease is invalid", 409)
    }
    if (intent.state === "succeeded") {
      return {
        response: serializeSucceeded(intent, storedResultPayload(intent), true),
        postCommitEffects: [] as CrmCommandPostCommitEffect[],
      }
    }
    if (!isAiVoiceActionType(intent.actionType)) {
      throw new AiVoiceActionExecutionError("INVALID_STORED_ACTION", "The stored action is invalid", 409)
    }
    if (intent.state !== "executing") {
      throw new AiVoiceActionExecutionError(
        "INTENT_NOT_EXECUTING",
        "The action intent has not been claimed for execution",
        409,
      )
    }
    const executionStartedAt = new Date()
    if (!intent.executionLeaseExpiresAt || intent.executionLeaseExpiresAt <= executionStartedAt) {
      throw new AiVoiceActionExecutionError("EXECUTION_LEASE_EXPIRED", "The execution lease has expired", 409)
    }

    const calculatedHash = hashAiActionIntentPayload({
      actionType: intent.actionType,
      revision: intent.revision,
      normalizedPayload: intent.normalizedPayload,
    })
    if (calculatedHash !== intent.payloadHash) {
      throw new AiVoiceActionExecutionError("INTENT_INTEGRITY_FAILED", "The action intent is invalid", 409)
    }
    const parsed = parseAiVoiceActionPayload(intent.actionType, intent.normalizedPayload)
    if (!parsed.success) {
      throw new AiVoiceActionExecutionError("INVALID_STORED_PAYLOAD", "The stored action is invalid", 409)
    }

    const postCommitEffects: CrmCommandPostCommitEffect[] = []
    const result = await runCanonicalCommand(
      tx,
      auth,
      intent as ExecutableIntent & { actionType: AiVoiceActionType },
      parsed.data,
      postCommitEffects,
    )
    const completedAt = new Date()
    const changed = await tx.aiActionIntent.updateMany({
      where: {
        id: intent.id,
        organizationId: auth.orgId,
        userId: auth.userId,
        state: "executing",
        revision: intent.revision,
        payloadHash: intent.payloadHash,
        executionLeaseToken: input.executionLeaseToken,
        executionLeaseExpiresAt: { gt: completedAt },
      },
      data: {
        state: "succeeded",
        resultEntityType: result.entityType,
        resultEntityId: result.entityId,
        resultPayload: result as Prisma.InputJsonValue,
        completedAt,
      },
    })
    if (changed.count !== 1) {
      throw new AiVoiceActionExecutionError(
        "EXECUTION_CLAIM_LOST",
        "The execution claim changed before the result could be stored",
        409,
      )
    }
    await tx.aiActionIntentEvent.create({
      data: {
        organizationId: auth.orgId,
        intentId: intent.id,
        userId: auth.userId,
        eventType: "succeeded",
        intentRevision: intent.revision,
        payloadHash: intent.payloadHash,
        correlationId: hashAiVoiceActionExecutionLeaseToken(input.executionLeaseToken),
        eventData: {
          resultEntityType: result.entityType,
          resultEntityId: result.entityId,
        },
      },
    })

    return {
      response: serializeSucceeded({
        ...intent,
        state: "succeeded",
        resultEntityType: result.entityType,
        resultEntityId: result.entityId,
        resultPayload: result,
      }, result, false),
      postCommitEffects,
    }
  }, { maxWait: 5_000, timeout: 15_000, ...(serializable ? { isolationLevel: Prisma.TransactionIsolationLevel.Serializable } : {}) })

  // Квитанция отвечает «записано», когда запись в покое. Уведомления, вебхуки
  // и сценарии уходят сами и ответа не держат; ждём только то, что команда ещё
  // должна дописать в ту же запись (оценка лида двигает его `updatedAt`).
  // Иначе следующая квитанция по этому лиду считается от версии, которую
  // опоздавшая оценка вот-вот сменит, и нажатие на неё получает «запись
  // изменилась» (STALE_TARGET), хотя её никто не трогал. Сброс не бросает:
  // сбой оценки уходит в журнал, а уже записанное действие отвечает как записанное.
  await dispatchCollectedCommandEffects(completed.postCommitEffects)
  return completed.response
}
