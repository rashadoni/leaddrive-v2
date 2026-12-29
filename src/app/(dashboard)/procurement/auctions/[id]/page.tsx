"use client"

import { useParams } from "next/navigation"
import { AuctionCardPage } from "@/components/procurement/auction/card"

export default function AuctionPage() { return <AuctionCardPage id={useParams<{ id: string }>().id} /> }
