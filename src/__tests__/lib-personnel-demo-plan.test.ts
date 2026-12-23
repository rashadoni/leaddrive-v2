import { describe, expect, it } from "vitest"
import { minutesOfDay } from "@/lib/mtm/attendance-rules"
import { dossierProblem, employeeDossierInput } from "@/lib/mtm/employee-dossier"
import {
  demoDossier, demoFirstDay, demoWaitingRequest, demoYear, isPersonnelDemoCode, personnelDemoCode, planDemoDay,
  PERSONNEL_DEMO_ANNOUNCEMENTS, PERSONNEL_DEMO_PEOPLE, PERSONNEL_DEMO_START,
} from "@/lib/mtm/personnel-demo-plan"

const RULE = { startTime: "09:00", endTime: "18:00", lunchMinutes: 60, lunchStart: "13:00", lateGraceMinutes: 10 }
const days = (from: string, count: number) => Array.from({ length: count }, (_, index) => new Date(Date.parse(`${from}T00:00:00Z`) + index * 86_400_000).toISOString().slice(0, 10))

describe("the invented staff of the demonstration company", () => {
  it("is a set of different people with files the card accepts, and numbers nobody has", () => {
    for (const field of ["key", "name", "legalName", "extension"] as const) expect(new Set(PERSONNEL_DEMO_PEOPLE.map((person) => person[field])).size, field).toBe(PERSONNEL_DEMO_PEOPLE.length)
    for (const person of PERSONNEL_DEMO_PEOPLE) {
      const parsed = employeeDossierInput.safeParse(demoDossier(person))
      expect(parsed.success, person.name).toBe(true)
      if (!parsed.success) continue
      expect(dossierProblem(parsed.data, "2026-12-22"), person.name).toBeNull()
      expect(parsed.data.person.fin ?? "7DEMO", person.name).toMatch(/^7DEMO/)
      expect(parsed.data.person.emergencyPhone).toMatch(/^\+994 50 000 00 \d\d$/)
      expect(person.legalName.split(" ")[1]).toBe(person.name.split(" ")[0])
      expect(person.born < person.hired && Number(person.hired.slice(0, 4)) - Number(person.born.slice(0, 4)) >= 18, person.name).toBe(true)
    }
    // Some files are unfinished, so the card has something to ask for; most are not.
    const unfinished = PERSONNEL_DEMO_PEOPLE.filter((person) => person.missing?.length)
    expect(unfinished.length).toBeGreaterThan(1)
    expect(unfinished.length).toBeLessThan(PERSONNEL_DEMO_PEOPLE.length / 2)
    expect(isPersonnelDemoCode(personnelDemoCode(PERSONNEL_DEMO_PEOPLE[0]))).toBe(true)
    for (const other of [null, undefined, "", "1C-0042", "xpersonnel-demo:p01"]) expect(isPersonnelDemoCode(other)).toBe(false)
    const departments = new Set(PERSONNEL_DEMO_PEOPLE.map((person) => person.department))
    for (const one of PERSONNEL_DEMO_ANNOUNCEMENTS) if (one.department) expect(departments.has(one.department)).toBe(true)
  })

  it("comes, eats and leaves in that order, by the company's own hours — and decides the same day the same way", () => {
    for (const rule of [RULE, { ...RULE, startTime: "08:00", endTime: "17:00", lunchStart: null }, { ...RULE, lunchMinutes: 0, lunchStart: null }]) {
      for (const person of PERSONNEL_DEMO_PEOPLE) for (const date of days("2026-09-01", 120)) {
        const day = planDemoDay(person, date, rule)
        expect(planDemoDay(person, date, rule)).toEqual(day)
        if (!day) continue
        const minutes = day.marks.map((mark) => mark.minute)
        expect([...minutes].sort((left, right) => left - right)).toEqual(minutes)
        expect(new Set(minutes).size).toBe(minutes.length)
        expect(day.marks.map((mark) => mark.type)).toEqual(rule.lunchMinutes ? ["START", "PAUSE", "RESUME", "FINISH"] : ["START", "FINISH"])
        expect(minutes[0]).toBeGreaterThan(minutesOfDay(rule.startTime) - 30)
        expect(minutes.at(-1)!).toBeLessThan(24 * 60)
      }
    }
  })

  it("is late now and then and almost never missing: a company one would believe", () => {
    const all = PERSONNEL_DEMO_PEOPLE.flatMap((person) => days(PERSONNEL_DEMO_START, 200).map((date) => planDemoDay(person, date, RULE)))
    const share = (count: number) => count / all.length
    expect(share(all.filter((day) => day && day.lateMinutes > RULE.lateGraceMinutes).length)).toBeGreaterThan(0.03)
    expect(share(all.filter((day) => day && day.lateMinutes > RULE.lateGraceMinutes).length)).toBeLessThan(0.15)
    expect(share(all.filter((day) => !day).length)).toBeLessThan(0.015)
    // Overtime is an evening somebody stayed, not three minutes every day: a report where everybody has it says nothing.
    const worked = all.flatMap((day) => (day ? [day.marks.at(-1)!.minute - day.marks[0].minute - day.pausedMinutes] : []))
    expect(share(worked.filter((minutes) => minutes > 8 * 60).length)).toBeGreaterThan(0.01)
    expect(share(worked.filter((minutes) => minutes > 8 * 60).length)).toBeLessThan(0.07)
    expect(Math.min(...worked)).toBeGreaterThan(6.5 * 60)
  })

  it("takes leave, falls ill and travels without being in two places at once", () => {
    for (const person of PERSONNEL_DEMO_PEOPLE) for (const year of [2026, 2027, 2028, 2032]) {
      const absences = demoYear(person, year)
      expect(demoYear(person, year)).toEqual(absences)
      expect(absences.filter((one) => one.kind === "ANNUAL_LEAVE")).toHaveLength(2)
      expect(absences.some((one) => one.kind === "BUSINESS_TRIP")).toBe(Boolean(person.travels))
      absences.forEach((one, index) => {
        expect(one.to >= one.from && one.from.startsWith(String(year)) && one.to.startsWith(String(year)), `${person.key} ${one.from}`).toBe(true)
        if (index) expect(one.from > absences[index - 1].to, `${person.key} ${year}`).toBe(true)
      })
    }
  })

  it("asks for days ahead, on working days, a new request every day", () => {
    for (const date of days("2026-12-21", 40)) for (const slot of [0, 1, 2]) {
      const request = demoWaitingRequest(date, slot, PERSONNEL_DEMO_PEOPLE)!
      expect(request.absence.from > date, `${date} ${slot}`).toBe(true)
      expect([1, 2, 3, 4, 5]).toContain(new Date(`${request.absence.from}T00:00:00Z`).getUTCDay())
      expect(request.absence.to >= request.absence.from).toBe(true)
    }
    expect(demoWaitingRequest("2026-12-21", 0, [])).toBeNull()
    expect(PERSONNEL_DEMO_PEOPLE.every((person) => demoFirstDay(person) >= PERSONNEL_DEMO_START)).toBe(true)
  })
})
