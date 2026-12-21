"use client"

import { useParams } from "next/navigation"
import { CounterpartyCard } from "@/components/contracts/counterparty-card"

/** A company in «Договоры → Контрагенты»: its contracts, requisites and deadlines (src/components/contracts/counterparty-card.tsx). */
export default function CounterpartyCompanyPage() {
  const { id } = useParams<{ id: string }>()
  return <CounterpartyCard kind="company" id={id} />
}
