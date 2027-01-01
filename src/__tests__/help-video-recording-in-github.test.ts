/**
 * Lessons recorded and published from GitHub (2026-12-23): the voice each language speaks with is made scene by scene,
 * and the master set a release pulls is the committed one with only the new films changed.
 */
import { execFileSync } from "node:child_process"
import { X509Certificate } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { checkBrought } from "../../scripts/help-videos/brought-films.mjs"
import { nextManifest } from "../../scripts/help-videos/next-manifest.mjs"
import { takeSpoken } from "../../scripts/help-video/already-spoken.mjs"
import { EVENING, filmPlan, MORNING, OWNER_MONEY, SEEDS, sectionOf, stageOf } from "../../scripts/help-video/film-plan.mjs"
import { lessonText, narratorStyle } from "../../scripts/help-video/gemini-voice.mjs"
import { lessonsOf, sceneTexts, stillSays } from "../../scripts/help-video/narrate.mjs"

const A = "a".repeat(64), B = "b".repeat(64), C = "c".repeat(64)
const line = (digest: string, name: string) => `${digest}  ${name}\n`
const film = (name: string, digest: string): [string, string][] => [[`${name}.VOICE.mp4`, digest], [`${name}.poster.jpg`, digest]]

describe("the next master set", () => {
  const current = readFileSync("video/player/masters.sha256", "utf8")

  it("changes the lines of the new films and nothing else", () => {
    const next = nextManifest(current, film("personnel-reports.az", A))
    const was = current.split("\n"), now = next.split("\n")
    expect(now).toHaveLength(was.length)
    expect(now.filter((text, i) => text !== was[i])).toEqual(film("personnel-reports.az", A).map(([name, digest]) => `${digest}  ${name}`))
  })

  it("puts a new film where `LC_ALL=C sort` would", () => {
    const next = nextManifest(line(A, "b-film.az.VOICE.mp4") + line(A, "b-film.az.poster.jpg"), [...film("b-film.ru", B), ...film("a.az", C)])
    const names = next.trim().split("\n").map((text) => text.slice(66))
    expect(names).toEqual(execFileSync("sort", { input: names.join("\n"), env: { ...process.env, LC_ALL: "C" }, encoding: "utf8" }).trim().split("\n"))
    expect(names[0]).toBe("a.az.VOICE.mp4")
  })

  it("refuses a film without its poster, a stray name, a broken manifest and a set that changes nothing", () => {
    expect(() => nextManifest(current, film("personnel-reports.az", A).slice(0, 1))).toThrow(/both the film and its poster/)
    expect(() => nextManifest(current, [["notes.jpg", A]])).toThrow(/not a film's name/)
    expect(() => nextManifest("oops\n", film("x.az", A))).toThrow(/cannot read/)
    expect(() => nextManifest(current, [])).toThrow(/no new films/)
    const same = nextManifest(current, film("personnel-reports.az", A))
    expect(() => nextManifest(same, film("personnel-reports.az", A))).toThrow(/already holds/)
  })
})

describe("films made outside the recording workflow", () => {
  const list = line(A, "x.az.VOICE.mp4") + line(B, "x.az.poster.jpg")

  it("publishes exactly the files main names, and nothing swapped, missing or added", () => {
    expect(() => checkBrought(list, [["x.az.VOICE.mp4", A], ["x.az.poster.jpg", B]])).not.toThrow()
    expect(() => checkBrought(list, [["x.az.VOICE.mp4", C], ["x.az.poster.jpg", B]])).toThrow(/not the file the list names/)
    expect(() => checkBrought(list, [["x.az.VOICE.mp4", A]])).toThrow("missing: x.az.poster.jpg")
    expect(() => checkBrought(list, [["x.az.VOICE.mp4", A], ["x.az.poster.jpg", B], ["notes.jpg", C]])).toThrow(/not in the list/)
    expect(() => checkBrought("", [])).toThrow(/no film is named/)
    expect(() => checkBrought("oops\n", [])).toThrow(/cannot read/)
  })

  it("comes sealed: only the run that made the key opens it, and the bytes are checked before anything is published", () => {
    const root = mkdtempSync(join(tmpdir(), "sealed-"))
    const tool = (...args: string[]) => execFileSync("bash", ["scripts/help-videos/sealed-films.sh", ...args], { stdio: "pipe", encoding: "utf8" })
    try {
      const at = (name: string) => join(root, name)
      mkdirSync(at("made"))
      writeFileSync(at("made/x.az.VOICE.mp4"), "the film nobody outside may see")
      const shown = tool("key", at("run")); tool("key", at("other"))
      // It is read from the name of a step: one line, short, and nothing but the public half.
      expect(shown).toMatch(/^[A-Za-z0-9+/]{300,700}=*$/)
      expect(Buffer.from(shown, "base64").equals(new X509Certificate(readFileSync(at("run/public.pem"))).raw)).toBe(true)
      tool("seal", shown, at("made"), at("films.cms"))
      expect(readFileSync(at("films.cms"), "latin1")).not.toMatch(/nobody outside|x\.az\.VOICE/)
      expect(() => tool("open", at("other"), at("films.cms"), at("stolen"))).toThrow()
      tool("open", at("run"), at("films.cms"), at("films"))
      expect(readdirSync(at("films"))).toEqual(["x.az.VOICE.mp4"])
      expect(readFileSync(at("films/x.az.VOICE.mp4"), "utf8")).toBe("the film nobody outside may see")
      expect(readdirSync(at("run"))).toEqual(["public.pem"])
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it("the run shows only the public half of its key", () => {
    const workflow = readFileSync(".github/workflows/publish-help-videos.yml", "utf8")
    const open = workflow.indexOf("sealed-films.sh open"), check = workflow.indexOf("brought-films.mjs films"), upload = workflow.indexOf("Upload as a new version")
    expect(open).toBeGreaterThan(0)
    expect(check).toBeGreaterThan(open)
    expect(upload).toBeGreaterThan(check)
    expect(workflow).toContain("- name: films-key ${{ steps.key.outputs.public }}")
    expect(workflow).not.toMatch(/upload-artifact|private\.pem/)
    expect(workflow).toContain("contents: read")
    expect(workflow).toContain("persist-credentials: false")
  })
})

describe("a film made again", () => {
  it("is taken from the run named later, and the log says so", () => {
    const workflow = readFileSync(".github/workflows/publish-help-videos.yml", "utf8")
    const loop = /for film in "films-\$run"\/\*; do .*; done/.exec(workflow)![0]
    const root = mkdtempSync(join(tmpdir(), "films-"))
    for (const [run, text] of [["1", "first take"], ["2", "second take"]] as const) {
      mkdirSync(join(root, `films-${run}`)); writeFileSync(join(root, `films-${run}`, "x.az.VOICE.mp4"), text)
    }
    mkdirSync(join(root, "films"))
    const said = execFileSync("bash", ["-euo", "pipefail", "-c", `for run in 1 2; do ${loop}; done`], { cwd: root, encoding: "utf8" })
    expect(readFileSync(join(root, "films", "x.az.VOICE.mp4"), "utf8")).toBe("second take")
    expect(said.trim()).toBe("AGAIN x.az.VOICE.mp4: the one of 2 is taken")
    rmSync(root, { recursive: true, force: true })
  })
})

describe("the films of a run", () => {
  // `gh` answers as GitHub does: what a run ended as, its machines, and a film for every artifact asked of it.
  const taken = (run: string, jobs: string) => {
    const root = mkdtempSync(join(tmpdir(), "run-"))
    try {
      writeFileSync(join(root, "gh"), `#!/bin/bash
case "$*" in
  *"/jobs?"*) printf '%s' "$JOBS" ;;
  "api "*) echo "$RUN" ;;
  "run download "*) mkdir -p "$7"; echo film > "$7/$5" ;;
esac
`, { mode: 0o755 })
      const env = { ...process.env, PATH: `${root}:${process.env.PATH}`, GITHUB_REPOSITORY: "a/b", RUN: run, JOBS: jobs }
      try {
        const said = execFileSync("bash", ["scripts/help-videos/films-of-run.sh", "7", join(root, "films")], { env, encoding: "utf8" })
        return { said: said.trim(), films: readdirSync(join(root, "films")).sort() }
      } catch (error) { return { said: String((error as { stdout: string }).stdout).trim(), films: null } }
    } finally { rmSync(root, { recursive: true, force: true }) }
  }
  const main = ".github/workflows/record-personnel-lessons.yml main completed"
  const jobs = "Voice az-x-1 success\nVoice en-x-1 success\nVoice ru-x-1 success\nFilm az-x-1 success\nFilm en-x-1 failure\nFilm ru-x-1 success\n"

  it("a green run gives its whole set, a partly failed one only what passed", () => {
    expect(taken(`${main} success`, "")).toEqual({ said: "", films: ["films"] })
    expect(taken(`${main} failure`, jobs)).toEqual({ said: "LEFT OUT 7 en-x-1: its films did not pass", films: ["part-az-x-1", "part-ru-x-1"] })
  })
  it("a silent rehearsal, a cancelled run, another branch and a run where nothing passed give nothing", () => {
    expect(taken(`${main} failure`, "Film az-x-1 success\nFilm en-x-1 failure\n").films).toBeNull()
    expect(taken(`${main} cancelled`, jobs).films).toBeNull()
    expect(taken(`${main.replace(" main ", " claude/x ")} success`, jobs).films).toBeNull()
    expect(taken(`${main} failure`, "Voice en-x-1 success\nFilm en-x-1 failure\n").said).toContain("no machine of 7 finished its films")
  })
  it("the publishing takes a run's films only this way", () => {
    const workflow = readFileSync(".github/workflows/publish-help-videos.yml", "utf8")
    expect(workflow).toContain('bash scripts/help-videos/films-of-run.sh "$run" "films-$run"')
    expect(workflow).not.toContain("gh run download")
  })
})

describe("the voice and the camera", () => {
  it("each machine is given the voice of the very lessons it films", () => {
    const workflow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")
    const job = (name: string, next: string) => workflow.slice(workflow.indexOf(`\n  ${name}:`), workflow.indexOf(`\n  ${next}:`))
    for (const text of [job("narrate", "film"), job("film", "films")]) {
      expect(text).toContain("matrix: ${{ fromJSON(needs.plan.outputs.films) }}")
      expect(text).toContain("LESSONS: ${{ matrix.lessons }}")
      expect(text).toContain("name: narration-${{ matrix.name }}")
    }
  })
})

describe("the narration", () => {
  const made = "video/.tmp-guides/audio/personnel-reports.ru"
  let bin = ""
  const existed = existsSync(made)
  afterEach(() => {
    if (bin) rmSync(bin, { recursive: true, force: true })
    if (!existed) rmSync(made, { recursive: true, force: true })
  })

  it("has the words of every scene in every language, and calls a scene without them an error", async () => {
    const scenarios = (await import("../../video/scenarios/overrides.mjs")).default as Record<string, { scenes?: unknown[] }>
    for (const slug of Object.keys(scenarios).filter((name) => name.startsWith("personnel-") || sectionOf(name) !== "personnel")) {
      // The trailers (trailers.mjs) are handed over in Azerbaijani only and are not lessons of the site.
      for (const lang of slug.includes("-trailer") ? ["az"] : ["az", "ru", "en"]) expect(sceneTexts(scenarios[slug], slug, lang), `${slug}.${lang}`).toHaveLength(scenarios[slug].scenes!.length)
    }
    expect(() => sceneTexts({ scenes: [{ voice: { az: "Salam" } }] }, "x", "ru")).toThrow("x.ru: scene 1 has no text")
  })

  // The English voice says this Azerbaijani name as a slur (heard on 2026-12-26 in the pay lesson): «the next colleague», «the person in charge».
  it("leaves out of every English text the name its voice turns into an insult", async () => {
    const scenarios = (await import("../../video/scenarios/overrides.mjs")).default as Record<string, { scenes?: { voice?: { en?: string } }[] }>
    const said = Object.entries(scenarios).flatMap(([slug, one]) => (one.scenes ?? []).map((scene, i) => [`${slug} scene ${i + 1}`, String(scene.voice?.en ?? "")]))
    expect(said.length).toBeGreaterThan(500)
    expect(said.filter(([, text]) => /\bnigar/i.test(text)).map(([where]) => where)).toEqual([])
  })

  // The owner heard «CRM» in the lessons of a program that is StaffDrive for its own clients (2026-12-27).
  it("calls the program a program in every lesson of the section", async () => {
    const scenarios = (await import("../../video/scenarios/overrides.mjs")).default as Record<string, { scenes?: unknown[] }>
    const lessons = lessonsOf(scenarios, ["az", "ru", "en"], Object.keys(scenarios).filter((name) => name.startsWith("personnel-") && !name.includes("-trailer"))) as Record<string, string[]>
    expect(Object.keys(lessons).length).toBeGreaterThan(60)
    expect(Object.entries(lessons).flatMap(([name, texts]) => texts.filter((text) => /CRM/i.test(text)).map(() => name))).toEqual([])
  })

  // Asked for a phrase alone, the voice guessed the language and the manner from it: some came out Turkish, some flat (2026-12-27).
  it("tells the voice its language and one manner, and gives it the lesson whole", () => {
    expect(narratorStyle("az")).toMatch(/^always Azerbaijani as spoken in Baku, never Turkish/)
    const manner = (lang: string) => narratorStyle(lang).split("; ").slice(1).join("; ")
    expect(new Set(["az", "ru", "en"].map(manner)).size).toBe(1)
    expect(() => narratorStyle("de")).toThrow('no manner is written for "de"')
    expect(lessonText(["Salam.", "Sağ olun."], "<long pause>")).toBe("Salam.\n\n<long pause>\n\nSağ olun.")
    expect(lessonText("Salam.")).toBe("Salam.")
  })

  it("hands the lessons to the host whole and takes its key from nowhere else", () => {
    const scenario = { scenes: [{ voice: { az: "Salam", ru: "Привет" } }, { voice: { az: "Sağ olun", ru: "Спасибо" } }] }
    expect(lessonsOf({ "personnel-x": scenario }, ["az", "ru"], ["personnel-x"])).toEqual({ "personnel-x.az": ["Salam", "Sağ olun"], "personnel-x.ru": ["Привет", "Спасибо"] })
    bin = mkdtempSync(join(tmpdir(), "phrases-"))
    writeFileSync(join(bin, "phrases.json"), JSON.stringify({ "personnel-x.az": ["Salam"] }))
    let said = ""
    try {
      execFileSync(process.execPath, ["scripts/help-video/gemini-voice.mjs", join(bin, "phrases.json"), join(bin, "out")], { env: { NODE_ENV: "test", PATH: "/nowhere" }, encoding: "utf8", stdio: "pipe" })
    } catch (error) { said = (error as { stderr: string }).stderr }
    expect(said).toContain("GEMINI_API_KEY is required")
    // The recording itself holds no key at all, and the host's workflow never prints or carries one away.
    expect(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")).not.toMatch(/secrets\./)
    expect(readFileSync(".github/workflows/narrate-help-videos.yml", "utf8")).not.toMatch(/secrets\.GEMINI|echo[^\n]*\$\{?GEMINI_API_KEY/)
  })

  it.skipIf(existed)("never speaks Azerbaijani without the paid voice, and never replaces a voice that is missing", () => {
    bin = mkdtempSync(join(tmpdir(), "no-voice-"))
    const run = (lang: string, env: Record<string, string>) => {
      try {
        execFileSync(process.execPath, ["scripts/help-video/narrate.mjs", lang, "personnel-reports"], { env: { NODE_ENV: "test", ...env }, encoding: "utf8", stdio: "pipe" })
        return "spoke"
      } catch (error) {
        return (error as { stderr: string }).stderr
      }
    }
    expect(run("az", { PATH: bin })).toContain("GEMINI_API_KEY is required")
    expect(run("ru", { PATH: bin })).toContain("edge-tts is not installed")
    expect(run("de", { PATH: bin })).toContain('no voice is agreed for "de"')
  })

  it.skipIf(existed)("asks for the agreed Russian voice, scene by scene, with the words in a file and not in the command", () => {
    bin = mkdtempSync(join(tmpdir(), "voice-"))
    const asked = join(bin, "asked")
    const tool = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`)
      chmodSync(join(bin, name), 0o755)
    }
    tool("edge-tts", `echo "$@" >> "${asked}"; for last; do :; done; echo sound > "$last"`)
    tool("ffprobe", "echo 60")
    // The free voice leaves a second of silence after its last word: every phrase is cut to what is said.
    tool("ffmpeg", `for last; do :; done; echo "cut $*" > "$last"`)
    execFileSync(process.execPath, ["scripts/help-video/narrate.mjs", "ru", "personnel-reports"], { env: { NODE_ENV: "test", PATH: bin }, stdio: "pipe" })
    const calls = readFileSync(asked, "utf8").trim().split("\n")
    expect(calls).toHaveLength(7)
    for (const call of calls) expect(call).toMatch(/^--voice ru-RU-SvetlanaNeural --rate=\+25% --file \S+scene-0\d\.mp3\.txt --write-media \S+scene-0\d\.mp3\.part$/)
    expect(readdirSync(made).sort()).toEqual([1, 2, 3, 4, 5, 6, 7].map((n) => `scene-0${n}.mp3`))
    for (const file of readdirSync(made)) expect(readFileSync(join(made, file), "utf8")).toMatch(/^cut .*silenceremove=\S+,areverse,silenceremove=\S+,areverse /)
  })
})

describe("who films what", () => {
  it("waits for the run that is filming instead of stopping it: it is another session's work", () => {
    const flow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")
    expect(flow).toMatch(/\nconcurrency:\n {2}group: record-personnel-lessons-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false\n/)
  })

  const every = async () => Object.keys((await import("../../video/scenarios/overrides.mjs")).default).filter((name) => name.startsWith("personnel-"))

  it("gives every lesson of every language to one machine, and no machine more than it can film in an hour", async () => {
    const lessons = await every(), { include } = filmPlan(lessons.join(" "), "az,ru,en")
    for (const lang of ["az", "ru", "en"]) expect(include.filter((one) => one.lang === lang).flatMap((one) => one.lessons.split(" ")).sort()).toEqual([...lessons].sort())
    expect(new Set(include.map((one) => one.name)).size).toBe(include.length)
    for (const one of include) expect(one.lessons.split(" ").length).toBeLessThanOrEqual(5)
    expect(() => filmPlan("personnel-today personnel-today", "az")).toThrow("twice")
  })

  // The recorder opens an address only when it differs from the last one it opened itself: a scene that clicked its way
  // elsewhere and names that address again stays where it is (2026-12-28: «raise the prices» was told over another page).
  it("never asks a finance film to open the address it opened last", async () => {
    const films = (await import("../../video/scenarios/finance.mjs")).default as Record<string, { route: string; scenes: { route?: unknown }[] }>
    for (const [name, film] of Object.entries(films)) {
      let open: unknown = film.scenes[0]?.route ?? film.route
      film.scenes.slice(1).forEach((scene, index) => {
        if (scene.route === undefined) return
        expect(scene.route, `${name}, scene ${index + 2}`).not.toBe(open)
        open = scene.route
      })
    }
  })

  // «Maliyyə» (2026-12-27): its company lives by the day the films are set on, so its machines are given the hour too.
  it("films the lessons of the finances with their own company, in the middle of the day, and never beside another section", async () => {
    const all = Object.keys((await import("../../video/scenarios/overrides.mjs")).default)
    const lessons = all.filter((name) => sectionOf(name) === "finance" && !OWNER_MONEY.includes(name))
    expect([...lessons].sort()).toEqual(["finance", "finance-bank", "finance-bank-many", "finance-bills", "finance-cycle-client", "finance-cycle-supplier", "finance-e-qaime", "finance-e-qaime-auto", "finance-e-qaime-install", "finance-e-qaime-send", "finance-funds", "finance-payment-orders", "finance-presentation", "finance-receivables", "finance-reconcile", "finance-recurring", "finance-settings", "finance-trailer", "finance-trailer-analytics", "finance-whatsapp", "invoices"])
    const { include } = filmPlan(lessons.join(" "), "az,ru,en")
    expect(include.map((one) => one.lessons.split(" ").length)).toEqual(["az", "ru", "en"].flatMap(() => [5, 5, 1, 1, 1, 1, 2, 3, 1, 1]))
    // Those that need more than the common example stand on machines of their own.
    expect(include.filter((one) => one.lang === "az").slice(3).map((one) => one.lessons).sort()).toEqual(["finance-e-qaime finance-e-qaime-auto", "finance-e-qaime-send finance-presentation finance-trailer", "finance-funds", "finance-reconcile", "finance-recurring", "finance-trailer-analytics", "finance-whatsapp"])
    expect(new Set(include.map((one) => one.clock))).toEqual(new Set(["14:20"]))
    expect(sectionOf("invoice-shipment")).toBe("warehouse")
    expect(() => filmPlan("finance personnel-today", "az")).toThrow("two sections")
    // The workflow chooses the company, the person and the books by the same names.
    const workflow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")
    expect(workflow).toContain("node scripts/help-video/finance-film-seed.mjs")
    expect(workflow).toContain("env.SECTION == 'finance' && 'numune-reklam'")
  })

  // «Merçendayzinq» (2026-12-28): half of it is on the agent's phone, and that is the other application of the repository.
  it("films merchandising with its own company and Route Field on the phone", async () => {
    const { default: all } = await import("../../video/scenarios/merchandising.mjs")
    expect(Object.keys(all)).toEqual(["mtm-merchandising"])
    expect(filmPlan("mtm-merchandising", "az,ru").include).toEqual(["az", "ru"].map((lang) => ({ name: `${lang}-day-1`, lang, clock: "14:20", lessons: "mtm-merchandising" })))
    expect(() => filmPlan("mtm-merchandising personnel-today", "az")).toThrow("two sections")
    const workflow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")
    for (const words of ["node scripts/help-video/merch-film-seed.mjs", "env.SECTION == 'merch' && 'numune-techizat'", "FILM_PHONE=field", '"$packages" time-phone $which']) expect(workflow).toContain(words)
    // The film presses a button by the words on it: those of the office are read from its own dictionary.
    const film = readFileSync("video/scenarios/merchandising.mjs", "utf8")
    for (const lang of ["az", "ru", "en"]) {
      const { mtmMerch: t } = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8"))
      for (const words of [t.title, t.tabs.settings, t.set.add, t.stand.give, t.stand.BROKEN, t.stock.onlyOut]) expect(film, `${lang}: ${words}`).toContain(`"${words}"`)
    }
  })

  // «Modulun qurulması» (2026-12-29): the same company on its first day, made again before the lesson.
  it("films the setting up of Route & Field on a company that has nothing yet, by the names the screen gives its answers", async () => {
    const { default: all } = await import("../../video/scenarios/field-setup.mjs")
    expect(Object.keys(all)).toEqual(["mtm-setup"])
    expect([sectionOf("mtm-setup"), SEEDS["mtm-setup"], SEEDS["mtm-merchandising" as keyof typeof SEEDS]]).toEqual(["merch", "new", undefined])
    expect(filmPlan("mtm-merchandising mtm-setup", "az").include.map((one) => one.lessons)).toEqual(["mtm-merchandising mtm-setup"])
    const workflow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")
    for (const words of ["startsWith(inputs.lessons, 'mtm-') && 'merch'", "|mtm-merchandising|mtm-setup)$", 'merch-film-seed.mjs ${seed:+"$seed"}']) expect(workflow).toContain(words)
    // Every button the voice names is one the screen has.
    const spoken = all["mtm-setup"].scenes.map((scene) => scene.voice)
    for (const lang of ["az", "ru", "en"] as const) {
      const { mtmSetup: t, nav } = JSON.parse(readFileSync(`messages/${lang}.json`, "utf8"))
      const said = spoken.map((one) => one[lang]).join(" ")
      for (const words of [t.invite.start, t.profile.distributor, t.who.merch, t.watch.close, t.build, t.title, nav.mtmPlanograms, nav.mtmMerch, nav.mtmLeaderboard, nav.mtmSettings]) expect(said, `${lang}: ${words}`).toContain(`«${words}»`)
    }
  })

  // «Mühasibat uçotu» (2026-12-28): the first balances are entered on books that have nothing, every other film finds three months of them.
  it("films the lessons of the books with the warehouse's company, each from the state it begins from", async () => {
    const all = Object.keys((await import("../../video/scenarios/overrides.mjs")).default)
    const lessons = all.filter((name) => sectionOf(name) === "accounting")
    expect(lessons).toEqual(expect.arrayContaining(["accounting", "accounting-start", "accounting-bank", "accounting-vat"]))
    expect(lessons.filter((name) => stageOf(name) === "begin").sort()).toEqual(["accounting-assets", "accounting-no-vat", "accounting-opening-currency", "accounting-start"])
    expect([stageOf("accounting-bank"), stageOf("warehouse-sales"), stageOf("finance")]).toEqual(["books", "ready", "ready"])
    const { include } = filmPlan(lessons.join(" "), "az")
    expect(include.every((one) => one.clock === "14:20" && one.lessons.split(" ").length <= 5)).toBe(true)
    expect(() => filmPlan("accounting-bank warehouse-sales", "az")).toThrow("two sections")
    const workflow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")
    expect(workflow).toContain('node scripts/help-video/accounting-film-seed.mjs "$SITE" "$stage"')
    expect(workflow).toContain("env.SECTION == 'accounting' && 'muhasib@numune.example'")
  })

  // «Günü başlat» pressed at half past two is a lesson about being five hours late.
  // Read at half past two, a report says that everybody is hours short of today.
  // The forecast, the letter, the expenses, the discount and the profit (owner 2026-12-27) add to an example what its other films must not find there.
  it("films the owner's money in a run of its own, with what its films add to the example", async () => {
    const all = Object.keys((await import("../../video/scenarios/overrides.mjs")).default)
    for (const slug of OWNER_MONEY) expect(all).toContain(slug)
    const five = OWNER_MONEY.filter((slug) => sectionOf(slug) === "finance")
    expect(filmPlan(five.join(" "), "az,ru,en").include.map((one) => one.lessons)).toEqual(Array(3).fill(five.join(" ")))
    expect(filmPlan("warehouse-profit", "az").include).toHaveLength(1)
    expect(() => filmPlan("finance finance-forecast", "az")).toThrow("run of their own")
    const more = (lesson: string) => execFileSync(process.execPath, ["scripts/help-video/film-plan.mjs", "--more", lesson], { encoding: "utf8" }).trim()
    expect(["finance-letter", "warehouse-profit", "finance", "warehouse-sale", "finance-e-qaime", "finance-whatsapp"].map(more)).toEqual(["finance", "warehouse", "", "", "eqaime", "whatsapp"])
  })

  // The orders of the workshop, and its boxes already received (ERP cards 047a, 047b): each film has a state of its own.
  it("films the workshop on machines of its own, with its orders added to the warehouse's example", async () => {
    const all = Object.keys((await import("../../video/scenarios/overrides.mjs")).default)
    expect(all).toEqual(expect.arrayContaining(["warehouse-production", "warehouse-output-cost"]))
    expect(filmPlan("warehouse-sales warehouse-production warehouse-output-cost", "az").include.map((one) => one.lessons)).toEqual(["warehouse-sales", "warehouse-production", "warehouse-output-cost"])
    const more = (lesson: string) => execFileSync(process.execPath, ["scripts/help-video/film-plan.mjs", "--more", lesson], { encoding: "utf8" }).trim()
    expect(["warehouse-production", "warehouse-output-cost"].map(more)).toEqual(["workshop", "made"])
    expect(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")).toContain('workshop|made) node scripts/help-video/workshop-film-seed.mjs "$SITE" "$more"')
  })

  // What runs out, barcodes and goods kept for a customer (ERP cards 047c, 047e, 047f), and an approved month of pay in the books (047d).
  // Equipment, money at the staff, currency, customs, profit, a company without VAT, the deposit account (ERP cards 047h–047n).
  it("films the later parts of the books, each with what it needs beyond them", async () => {
    const lessons = Object.keys((await import("../../video/scenarios/accounting-more.mjs")).default)
    expect(lessons).toEqual(["accounting-assets", "accounting-accountable", "accounting-currency", "accounting-landed", "accounting-profit", "accounting-forms", "accounting-vat-deposit", "accounting-no-vat", "accounting-opening-currency"])
    expect(filmPlan(lessons.join(" "), "az").include.map((one) => one.lessons)).toEqual(["accounting-assets", "accounting-accountable", "accounting-currency accounting-landed", "accounting-profit accounting-vat-deposit", "accounting-forms", "accounting-no-vat", "accounting-opening-currency"])
    expect(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")).toContain('node scripts/help-video/accounting-more-film-seed.mjs "$SITE" "$more"')
  })

  it("films the shelves with a busy week of their own, and the wages of a company that keeps its books here", async () => {
    const all = Object.keys((await import("../../video/scenarios/overrides.mjs")).default)
    expect(all).toEqual(expect.arrayContaining(["warehouse-supply", "warehouse-labels", "warehouse-reserved", "warehouse-prices", "personnel-wages"]))
    expect(filmPlan("warehouse-supply warehouse-labels warehouse-reserved", "az").include.map((one) => one.lessons)).toEqual(["warehouse-supply warehouse-labels", "warehouse-reserved"])
    const said = (flag: string, lesson: string) => execFileSync(process.execPath, ["scripts/help-video/film-plan.mjs", flag, lesson], { encoding: "utf8" }).trim()
    expect([said("--more", "warehouse-supply"), said("--more", "warehouse-labels"), said("--more", "warehouse-reserved"), said("--more", "warehouse-prices"), said("--seed", "personnel-wages")]).toEqual(["shelf", "shelf", "kept", "dearer", "books"])
    // A supplier by its VÖEN (2026-12-29): the same company, with the two it buys from among its suppliers.
    expect([sectionOf("procurement-suppliers"), said("--more", "procurement-suppliers"), filmPlan("procurement-suppliers", "az,ru,en").include.length]).toEqual(["warehouse", "buying", 3])
    // «Təsdiq limitləri» (2026-12-29): the same two and three months of orders, no rule yet.
    expect([sectionOf("procurement-settings"), said("--more", "procurement-settings"), filmPlan("procurement-suppliers procurement-settings", "az").include.length]).toEqual(["warehouse", "limits", 2])
    expect(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")).toContain("|invoice-shipment|procurement(-[a-z-]+)?|accounting(")
    // «Təchizat hesabatları» (2026-12-31): the company of the section, with goods that came late and two sales to count the margin of.
    expect([sectionOf("procurement-reports"), said("--more", "procurement-reports"), filmPlan("procurement-panel procurement-reports", "az").include.length]).toEqual(["warehouse", "reported", 2])
    expect(all).toContain("procurement-reports")
    // Its company keeps books, and their functions come from the migrations, not from the schema: without them the first payment of the example fails (2026-12-29).
    expect(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")).toMatch(/" \$LESSONS " != \*" personnel-wages "\* \]\] \|\| DATABASE_URL="\$db" node scripts\/help-video\/warehouse-film-db\.mjs/)
    expect(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8")).toContain('shelf|kept|dearer|buying|limits) node scripts/help-video/shelf-film-seed.mjs "$SITE" "$more"')
  })

  // 2026-12-29: the run chose the company by the first letters of the lesson, did not know «procurement-» and filmed the page of
  // another company, where nothing the voice names is on the screen — and the run itself was green.
  it("the run opens the company the plan names, for every lesson it films", async () => {
    const rule = /^ {2}SECTION: \$\{\{ (.+) \}\}$/m.exec(readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8"))![1]
    const chosen = new Function("lesson", `return ${rule.replace(/startsWith\(inputs\.lessons, ('[^']+')\)/g, "lesson.startsWith($1)")}`) as (lesson: string) => string
    const lessons = Object.keys((await import("../../video/scenarios/overrides.mjs")).default).filter((name) => name.startsWith("personnel-") || sectionOf(name) !== "personnel")
    expect(lessons.length).toBeGreaterThan(50)
    expect(lessons.filter((name) => chosen(name) !== sectionOf(name))).toEqual([])
  })

  it("films the lessons that begin the day before nine, the reports after six, and the rest in the middle of the day", async () => {
    const lessons = await every()
    for (const slug of Object.keys(MORNING)) expect(lessons).toContain(slug)
    for (const one of filmPlan(lessons.join(" "), "az").include) {
      const part = (slug: string) => (slug in MORNING ? "morning" : EVENING.includes(slug) ? "evening" : "day")
      const parts = new Set(one.lessons.split(" ").map(part))
      expect(parts.size).toBe(1)
      expect([one.clock < "09:00" ? "morning" : one.clock > "18:00" ? "evening" : "day"]).toEqual([...parts])
    }
    // Only a morning sets the machine's clock back to a day of its own: the other companies are made at the hour it is.
    const workflow = readFileSync(".github/workflows/record-personnel-lessons.yml", "utf8"), turned = /if \[\[ (.+?) \]\]; then sudo date/.exec(workflow)![1]
    for (const [slug, seed] of Object.entries(SEEDS)) { expect([...lessons, "mtm-setup", "all-modules", "settings-roles"]).toContain(slug); expect(turned.includes(`"$seed" == ${seed}`), slug).toBe(slug in MORNING) }
  })
})

describe("a lesson that has been spoken", () => {
  let dir = ""
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }) })
  const run = (name: string, said: Record<string, unknown>, files: string[]) => {
    const at = join(dir, name)
    mkdirSync(at)
    writeFileSync(join(at, "said.json"), JSON.stringify(said))
    for (const file of files) writeFileSync(join(at, file), `${name} ${file}`)
    return at
  }

  it("is taken with the same words, voice and model, and anything else is left to say", () => {
    dir = mkdtempSync(join(tmpdir(), "spoken-"))
    const words = { "personnel-a.az": ["bir", "iki"], "personnel-b.az": ["üç"], "personnel-c.az": ["dörd"] }
    const old = run("old", { "personnel-a.az": { voice: "Kore", model: "m", texts: ["bir", "iki"] }, "personnel-b.az": { voice: "Kore", model: "m", texts: ["başqa"] }, "personnel-c.az": { voice: "Kore", model: "lite", texts: ["dörd"] } },
      ["personnel-a.az.scene-01.pcm", "personnel-a.az.scene-02.pcm", "personnel-b.az.scene-01.pcm", "personnel-c.az.scene-01.pcm"])
    const out = join(dir, "out")
    expect(takeSpoken(words, out, "Kore", "m", [old])).toEqual({ "personnel-b.az": ["üç"], "personnel-c.az": ["dörd"] })
    expect(readdirSync(out).sort()).toEqual(["personnel-a.az.scene-01.pcm", "personnel-a.az.scene-02.pcm", "said.json"])
    expect(Object.keys(takeSpoken(words, join(dir, "other"), "Sulafat", "m", [old]))).toEqual(Object.keys(words))
  })

  it("is not laid over a film with words the scenario no longer says", () => {
    dir = mkdtempSync(join(tmpdir(), "spoken-"))
    const old = run("old", { "personnel-reports.az": { voice: "Kore", model: "m", texts: ["köhnə söz"] } }, [])
    const take = (lang: string) => { try { execFileSync(process.execPath, ["scripts/help-video/narrate.mjs", "--take", old, lang, "personnel-reports"], { encoding: "utf8", stdio: "pipe" }); return "taken" } catch (error) { return (error as { stderr: string }).stderr } }
    expect(take("az")).toContain("personnel-reports.az was spoken with other words")
    expect(take("ru")).toContain("personnel-reports.ru is not in that run")
  })

  it("stays with a lesson that lost scenes at its end, and with no other change of words", () => {
    // Owner 2026-12-29: «убери эти две сцены из WhatsApp урока» — six scenes of eight stay, and their voice is paid for already.
    const spoken = ["bir", "iki", "üç"]
    expect([["bir", "iki", "üç"], ["bir", "iki"]].map((texts) => stillSays(spoken, texts))).toEqual([true, true])
    expect([["iki", "üç"], ["bir", "üç"], ["bir", "iki", "üç", "dörd"]].map((texts) => stillSays(spoken, texts))).toEqual([false, false, false])
  })
})

describe("the books on the stand's database", () => {
  let dir = ""
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it("are made by every migration of the books there is: a new one the script cannot read is red here, not on the filming machine", () => {
    dir = mkdtempSync(join(tmpdir(), "books-"))
    writeFileSync(join(dir, "psql"), `#!/bin/sh\ncat > "${join(dir, "sent.sql")}"\n`); chmodSync(join(dir, "psql"), 0o755)
    const said = execFileSync(process.execPath, ["scripts/help-video/warehouse-film-db.mjs"], { encoding: "utf8", env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DATABASE_URL: "postgresql://film@localhost:5432/film" } })
    const migrations = readdirSync("prisma/migrations").filter((one) => one >= "20270302090000" && /^\d{14}_erp_/.test(one))
    expect(said).toContain(`books: ${migrations.length} migrations`)
    const sent = readFileSync(join(dir, "sent.sql"), "utf8")
    expect(sent.slice(0, sent.indexOf("CREATE TABLE"))).toMatch(/DROP TABLE IF EXISTS .*"erp_change_bans".* CASCADE;/)
  })
})
