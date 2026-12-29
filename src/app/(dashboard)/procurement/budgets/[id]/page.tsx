"use client"

import { useParams } from "next/navigation"
import { BudgetCardPage } from "@/components/procurement/budget/card"

export default function BudgetPage() { return <BudgetCardPage id={useParams<{ id: string }>().id} /> }
