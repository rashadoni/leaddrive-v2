import { redirect } from "next/navigation"

/** The amounts moved to LeadDrive's own administration (owner, 2027-01-02); an old link leads to the settings. */
export default function AiSpendMoved() {
  redirect("/settings")
}
