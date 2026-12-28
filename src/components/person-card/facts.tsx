import type { ReactNode } from "react"

export interface Fact { label: string; value: ReactNode; sub?: string | null; /** There is a button for it when there is no value; without it an empty fact is not drawn. */ add?: string; /** Something to do about it, on the same line. */ action?: { label: string; run: () => void } }
