"use client"

/**
 * «Договоры → Контрагенты» (owner 2026-12-03, mock «Контрагенты в договорах», «Давай»): everyone the organization has a
 * contract with, without leaving the contracts module — src/components/contracts/counterparty-list.tsx.
 */
import { CounterpartyList } from "@/components/contracts/counterparty-list"

export default function CounterpartiesPage() {
  return <CounterpartyList />
}
