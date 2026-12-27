// Demo data for the Complaints Register: an invented bakery, invented people and
// phone numbers, in the columns of the registry template. Run against a target org:
//   ORG_ID=<uuid> npx tsx prisma/seed/complaints-demo.ts
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()

type Row = {
  sira: number
  customer: string
  date: string // ISO
  source: string
  type: "complaint" | "suggestion"
  brand: string
  productionArea: string
  productCategory: string
  object: string
  objectDetail: string
  phone: string | null
  content: string
  department: string
  response: string
  status: "resolved" | "escalated"
  riskLevel: "low" | "medium" | "high"
}

const ROWS: Row[] = [
  {
    sira: 250,
    customer: "Nicat Misal",
    date: "2026-02-06",
    source: "hotline",
    type: "complaint",
    brand: "Nümunə Çörək",
    productionArea: "Nümunə Çörək",
    productCategory: "Kruassan",
    object: "Qiymət artımı",
    objectDetail: "Qiymət artımı",
    phone: "055 000 33 44",
    content: "Müştəri paketsiz kruassanın qiymətinin artmasından narazıdır.",
    department: "Marketinq departamenti",
    response: "Qiymət siyahısı yoxlanıldı, müştəriyə izah verildi.",
    status: "resolved",
    riskLevel: "medium",
  },
  {
    sira: 251,
    customer: "Lalə Misal",
    date: "2026-02-12",
    source: "hotline",
    type: "complaint",
    brand: "Nümunə Vafli",
    productionArea: "Nümunə Vafli",
    productCategory: "vafli",
    object: "keyfiyyət",
    objectDetail: "dad dəyişimi",
    phone: "055 000 55 66",
    content: "Müştəri südlü vaflinin dadının dəyişdiyini bildirir.",
    department: "Keyfiyyət nəzarət şöbəsi",
    response: "Nümunə yoxlanıldı, kənarlaşma aşkar edilmədi.",
    status: "resolved",
    riskLevel: "medium",
  },
  {
    sira: 252,
    customer: "Nigar Misal",
    date: "2026-02-19",
    source: "email",
    type: "complaint",
    brand: "Nümunə Çörək",
    productionArea: "Nümunə Çörək",
    productCategory: "kruassan",
    object: "keyfiyyət",
    objectDetail: "İçlik olmaması",
    phone: null,
    content: "Şokoladlı kruassanın içində şokolad olmayıb.",
    department: "Keyfiyyət nəzarət şöbəsi",
    response: "Dolum avadanlığı yoxlanıldı və tənzimləndi.",
    status: "resolved",
    riskLevel: "medium",
  },
  {
    sira: 253,
    customer: "Ramin Misal",
    date: "2026-02-25",
    source: "hotline",
    type: "complaint",
    brand: "Nümunə Çörək",
    productionArea: "Nümunə Çörək",
    productCategory: "Çatdırılma",
    object: "çatdırılma",
    objectDetail: "Gec çatdırılma",
    phone: "050 000 77 88",
    content: "Mağaza məhsulun gec çatdırılmasından narazıdır, rəf boş qalır.",
    department: "Satış departamenti",
    response: "Çatdırılma qrafiki dəyişdirildi, mağaza ilə razılaşdırıldı.",
    status: "resolved",
    riskLevel: "medium",
  },
  {
    sira: 254,
    customer: "Adı qeyd olunmayan",
    date: "2026-02-02",
    source: "sales_rep",
    type: "complaint",
    brand: "Nümunə Çörək",
    productionArea: "Nümunə Çörək",
    productCategory: "Baton ekstra",
    object: "Keyfiyyət",
    objectDetail: "yad cisim aşkarlanma",
    phone: "055-000-11-22",
    content: "Müştəri batonun içində yad cisim olduğunu iddia edir.",
    department: "Keyfiyyət nəzarət şöbəsi",
    response: "Müştəri ilə əlaqə saxlanıldı, araşdırma davam edir.",
    status: "escalated",
    riskLevel: "high",
  },
]

async function main() {
  const orgId = process.env.ORG_ID
  if (!orgId) {
    console.error("Set ORG_ID=<uuid> before running")
    process.exit(1)
  }

  console.log(`Seeding ${ROWS.length} demo complaints into org ${orgId}…`)

  // Start ticket numbering from the max registry number we're about to insert
  const existing = await prisma.ticket.findMany({
    where: { organizationId: orgId },
    select: { ticketNumber: true },
  })
  let counter = existing.reduce((m, t) => {
    const n = parseInt(t.ticketNumber.replace(/[^0-9]/g, ""), 10) || 0
    return n > m ? n : m
  }, 0)

  for (const r of ROWS) {
    counter++
    const ticketNumber = `TK-${String(counter).padStart(4, "0")}` // standalone seed: avoid @/lib alias dep

    let contactId: string | undefined
    if (r.phone || r.customer) {
      const found = r.phone
        ? await prisma.contact.findFirst({
            where: { organizationId: orgId, phone: r.phone },
            select: { id: true },
          })
        : null
      contactId =
        found?.id ??
        (await prisma.contact.create({
          data: {
            organizationId: orgId,
            fullName: r.customer,
            phone: r.phone,
            source: "complaints_register",
          },
          select: { id: true },
        })).id
    }

    const createdAt = new Date(r.date)
    await prisma.$transaction(async (tx) => {
      const ticket = await tx.ticket.create({
        data: {
          organizationId: orgId,
          ticketNumber,
          subject: `${r.brand} — ${r.object}: ${r.content.slice(0, 80)}`,
          description: r.content,
          priority: r.riskLevel === "high" ? "high" : r.riskLevel === "low" ? "low" : "medium",
          status: r.status === "resolved" ? "resolved" : "open",
          category: "complaint",
          source: r.source,
          contactId,
          createdAt,
          updatedAt: createdAt,
          resolvedAt: r.status === "resolved" ? createdAt : null,
        },
      })
      await tx.complaintMeta.create({
        data: {
          ticketId: ticket.id,
          organizationId: orgId,
          externalRegistryNumber: r.sira,
          complaintType: r.type,
          brand: r.brand,
          productionArea: r.productionArea,
          productCategory: r.productCategory,
          complaintObject: r.object,
          complaintObjectDetail: r.objectDetail,
          responsibleDepartment: r.department,
          riskLevel: r.riskLevel,
        },
      })
      await tx.ticketComment.create({
        data: {
          ticketId: ticket.id,
          comment: r.response,
          isInternal: false,
        },
      })
    })
    console.log(`  #${r.sira} — ${r.customer} — ${r.brand} — ${r.status}`)
  }

  console.log("✔ done")
  await prisma.$disconnect()
}

main().catch((e) => {
  console.error(e)
  prisma.$disconnect()
  process.exit(1)
})
