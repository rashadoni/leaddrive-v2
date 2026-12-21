"use client"

import { useParams } from "next/navigation"
import { CounterpartyCard } from "@/components/contracts/counterparty-card"

/** A private person in «Договоры → Контрагенты»: their contracts, identity document and deadlines. */
export default function CounterpartyPersonPage() {
  const { id } = useParams<{ id: string }>()
  return <CounterpartyCard kind="person" id={id} />
}
