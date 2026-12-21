import { describe, expect, it } from "vitest"

import { erpOrderAmount, erpOrderPayload, sendErpOrder, type ErpConnection } from "@/lib/pharmacy-orders/erp-order"

/**
 * Zeytun's 1C order method as its programmer gave it on 2026-12-01
 * (docs/zeytun-1c-create-order-request.md): the body key for key, `code` 0 for
 * a written order, and nothing else promised about the answer.
 */
const CONNECTION: ErpConnection = { createEndpoint: "http://1c.zeytun.test:6540/ztn_mobile/hs/zeytun_pharm/AcceptOrderPharmstore",
  authorization: "Basic eA==", warehouse: "319ab1ef-0bd9-11e7-b07b-74d435fc9d37", allowHttp: true,
  metroShops: new Set(["c296a4c4-b977-11f0-9926-000c293cab90"]) }
const ORDER = { pharmacyGuid: "67b70e82-e260-11f0-9955-000c293cab90",
  lines: [{ externalId: "328fcf02-207f-11df-b70f-002163864387", quantity: 1, unitPrice: "4.9000" }] }

type Sent = { url: string; allowHttp: unknown; body: unknown }
function answering(answer: { status: number; text?: string } | "no_answer") {
  const sent: Sent[] = []
  const post = (async (url: string, options: { allowHttp?: boolean; body: string }) => {
    sent.push({ url, allowHttp: options.allowHttp, body: JSON.parse(options.body) })
    if (answer === "no_answer") throw new Error("outbound_timeout")
    return { ok: answer.status < 300, status: answer.status, url, redirects: 0, bodyBytes: new TextEncoder().encode(answer.text ?? "") }
  }) as unknown as Parameters<typeof sendErpOrder>[2]
  return { sent, post }
}
const send = async (answer: Parameters<typeof answering>[0]) => {
  const { sent, post } = answering(answer)
  return { sent, outcome: await sendErpOrder(CONNECTION, erpOrderPayload(ORDER, CONNECTION), post) }
}

describe("Zeytun's 1C order", () => {
  it("is the programmer's own example, key for key, with METRO false for a pharmacy of 1C's list", async () => {
    const { sent } = await send({ status: 200, text: '{"code":0}' })
    expect(sent).toEqual([{ url: CONNECTION.createEndpoint, allowHttp: true, body: {
      GUID: "67b70e82-e260-11f0-9955-000c293cab90", METRO: false,
      Goods: [{ GUID: "328fcf02-207f-11df-b70f-002163864387", Количество: 1 }],
      Amount: 4.9, Warehouse: "319ab1ef-0bd9-11e7-b07b-74d435fc9d37" } }])
    expect(JSON.stringify(sent[0].body)).toBe('{"GUID":"67b70e82-e260-11f0-9955-000c293cab90","METRO":false,'
      + '"Goods":[{"GUID":"328fcf02-207f-11df-b70f-002163864387","Количество":1}],"Amount":4.9,"Warehouse":"319ab1ef-0bd9-11e7-b07b-74d435fc9d37"}')
  })

  it("says METRO true for an «Aptek Metro» shop, and only for one", () => {
    // Samir, 2026-12-02: «для аптек метро true а для других false». The shop is its own GUID, not 1C's «Metro».
    const shop = erpOrderPayload({ ...ORDER, pharmacyGuid: "C296A4C4-B977-11F0-9926-000C293CAB90" }, CONNECTION)
    expect(shop).toMatchObject({ GUID: "C296A4C4-B977-11F0-9926-000C293CAB90", METRO: true })
    expect(erpOrderPayload(ORDER, CONNECTION).METRO).toBe(false)
    expect(erpOrderPayload({ ...ORDER, pharmacyGuid: "c296a4c4-b977-11f0-9926-000c293cab90" }, { ...CONNECTION, metroShops: new Set() }).METRO).toBe(false)
  })

  it("sends the sum of exactly these lines, in whole qəpik", () => {
    // 1C tells a repeat by this number: binary fractions must not move it.
    expect(erpOrderAmount([{ externalId: "a", quantity: 3, unitPrice: "0.1000" }, { externalId: "b", quantity: 3, unitPrice: "0.2000" }])).toBe(0.9)
    expect(erpOrderAmount([{ externalId: "a", quantity: 7, unitPrice: "12.3300" }, { externalId: "b", quantity: 1, unitPrice: "0.9200" }])).toBe(87.23)
    expect(erpOrderAmount([{ externalId: "a", quantity: 3, unitPrice: "1.3333" }])).toBe(4)
  })

  it("takes code 0 for a written order, with or without a document number", async () => {
    expect((await send({ status: 200, text: '{"code":0}' })).outcome).toEqual({ kind: "created", goods: [],
      document: { guid: null, number: null, date: null, total: null, existing: false } })
    expect((await send({ status: 200, text: '{"code":"0","data":{"Документ":{"Номер":"ЗК-000123","Guid":"doc-1","Сумма":4.9}}}' })).outcome)
      .toMatchObject({ kind: "created", document: { guid: "doc-1", number: "ЗК-000123", total: "4.90" } })
    expect((await send({ status: 200, text: '{"code":0,"Номер":"000045"}' })).outcome).toMatchObject({ kind: "created", document: { number: "000045" } })
  })

  it("takes any other code for a refusal that wrote nothing, in 1C's own words", async () => {
    expect((await send({ status: 200, text: '{"code":1,"message":"Товар не найден"}' })).outcome)
      .toEqual({ kind: "refused", errors: [{ code: "1c_1", externalId: null, text: "Товар не найден" }] })
    expect((await send({ status: 200, text: '{"code":"5"}' })).outcome).toEqual({ kind: "refused", errors: [{ code: "1c_5", externalId: null, text: null }] })
    expect((await send({ status: 200, text: '{"code":1,"Ошибки":[{"Код":"нет_остатка","Номенклатура":"328FCF02-207F-11DF-B70F-002163864387","Текст":"Qalıq 0"}]}' })).outcome)
      .toEqual({ kind: "refused", errors: [{ code: "нет_остатка", externalId: "328fcf02-207f-11df-b70f-002163864387", text: "Qalıq 0" }] })
    // A wrong login never reached the method.
    expect((await send({ status: 401 })).outcome).toEqual({ kind: "refused", errors: [{ code: "http_401", externalId: null, text: null }] })
  })

  it("calls everything else «maybe written», and sends once", async () => {
    for (const answer of ["no_answer", { status: 500 }, { status: 200, text: "<html>" }, { status: 200, text: '{"ok":true}' }, { status: 200, text: "[]" }] as const) {
      const { sent, outcome } = await send(answer)
      expect(outcome.kind).toBe("unknown")
      expect(sent).toHaveLength(1)
    }
  })
})
