"use client"

import { useParams } from "next/navigation"
import { TenderCardPage } from "@/components/procurement/tender/card"

export default function TenderPage() { return <TenderCardPage id={useParams<{ id: string }>().id} /> }
