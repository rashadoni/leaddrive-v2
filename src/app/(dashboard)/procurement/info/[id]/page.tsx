"use client"

import { useParams } from "next/navigation"
import { InfoCardPage } from "@/components/procurement/info/card"

export default function InfoRequestPage() { return <InfoCardPage id={useParams<{ id: string }>().id} /> }
