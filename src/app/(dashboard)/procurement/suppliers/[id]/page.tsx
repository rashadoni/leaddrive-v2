"use client"

import { useParams } from "next/navigation"
import { SupplierCardPage } from "@/components/procurement/supplier-card/card"

export default function SupplierPage() { return <SupplierCardPage id={useParams<{ id: string }>().id} /> }
