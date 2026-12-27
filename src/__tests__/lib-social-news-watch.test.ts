/** The news watch (src/lib/social/news-watch): what a feed and a channel's public page give, and which source may use it. */
import { afterEach, describe, expect, it, vi } from "vitest"
import { isAbroadOnly, ownNames } from "@/lib/social/news-watch/abroad"
import { isNewsWatchSettings, NEWS_PLACES } from "@/lib/social/news-watch/places"
import { forgetPlaces, readPlace, readSiteFeed, readTelegramPage } from "@/lib/social/news-watch/read"
import { readReprints, sameStory, storyOf } from "@/lib/social/news-watch/story"
import { chosenPlaces, findNewsPlace, readChosen } from "@/lib/social/news-watch/list"
import { mentionsPhrase } from "@/lib/social/subject-relevance"

const net = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock("@/lib/prisma", () => ({ prisma: {}, logAudit: vi.fn() }))
vi.mock("@/lib/integrations/webhook-url-guard", () => ({ downloadOutboundResource: net.get }))

const channel = NEWS_PLACES.find((place) => place.host === "apa_az")!
const report = NEWS_PLACES.find((place) => place.name === "Report")!
const PAGE = `<section class="tgme_channel_history js-message_history">
<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message text_not_supported_wrap js-widget_message" data-post="apa_az/101" data-view="x">
<a class="tgme_widget_message_photo_wrap 1" href="https://t.me/apa_az/101" style="width:800px;background-image:url('https://cdn4.telesco.pe/file/a.jpg')"></a>
<div class="tgme_widget_message_text js-message_text" dir="auto"><b>Yolda qəza olub</b><br/><br/>Xəsarət alan &quot;var&quot; &#39;iki&#39; <a href="https://apa.az/x">ətraflı</a></div>
<time datetime="2026-12-25T17:40:11+00:00" class="time">21:40</time></div></div>
<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="apa_az/102"><time datetime="2026-12-25T17:50:11+00:00" class="time">21:50</time></div></div>
<div class="tgme_widget_message_wrap js-widget_message_wrap"><div class="tgme_widget_message" data-post="somebody/5"><div class="tgme_widget_message_text">Başqa kanal</div><time datetime="2026-12-25T17:50:11+00:00">x</time></div></div></section>`

afterEach(() => { vi.unstubAllGlobals(); forgetPlaces() })

describe("news watch", () => {
  it("reads a channel's posts: words, link, picture and time; a post without words and a stranger's are left", () => {
    const items = readTelegramPage(PAGE, channel)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ url: "https://t.me/apa_az/101", title: "Yolda qəza olub", imageUrl: "https://cdn4.telesco.pe/file/a.jpg", publishedAt: new Date("2026-12-25T17:40:11Z") })
    expect(items[0].text).toBe("Yolda qəza olub\nXəsarət alan \"var\" 'iki' ətraflı")
  })

  it("takes a site's own articles only, at the hour the feed names", () => {
    const xml = `<rss><channel><item><title><![CDATA[Dəm qazından zəhərləndilər]]></title><link>https://report.az/hadise/dem-qazi</link><pubDate>Fri, 25 Dec 2026 21:40:14 +0400</pubDate></item><item><title>Kənar</title><link>https://example.com/a</link><pubDate>Fri, 25 Dec 2026 21:40:14 +0400</pubDate></item></channel></rss>`
    const items = readSiteFeed(xml, report)
    expect(items.map((item) => [item.url, item.publishedAt.toISOString()])).toEqual([["https://report.az/hadise/dem-qazi", "2026-12-25T17:40:14.000Z"]])
    expect(mentionsPhrase(items[0].text, "dəm qazı")).toBe(true)
    expect(mentionsPhrase(items[0].text, "torpaq sürüşməsi")).toBe(false)
  })

  it("asks a place once in ten minutes, and an answer with nothing in it is a failure", async () => {
    const answers = vi.fn(async () => new Response(PAGE))
    vi.stubGlobal("fetch", answers)
    await readPlace(channel, 1_000); await readPlace(channel, 60_000)
    expect(answers).toHaveBeenCalledTimes(1)
    await readPlace(channel, 11 * 60_000)
    expect(answers).toHaveBeenCalledTimes(2)
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>changed</html>")))
    await expect(readPlace(report)).rejects.toThrow("nothing to read")
  })

  it("reads Atom as it reads RSS, and an hour of Baku called Greenwich is not the future", () => {
    const now = Date.parse("2026-12-26T10:00:00Z")
    const atom = `<feed><entry><title>Atom xəbəri</title><link rel="alternate" href="https://report.az/b" /><updated>2026-12-26T09:00:00Z</updated></entry></feed>`
    expect(readSiteFeed(atom, report, now).map((item) => [item.url, item.title])).toEqual([["https://report.az/b", "Atom xəbəri"]])
    const ahead = `<rss><item><title>Saat</title><link>https://report.az/c</link><pubDate>Sat, 26 Dec 2026 13:50:00 GMT</pubDate></item></rss>`
    expect(readSiteFeed(ahead, report, now)[0].publishedAt.toISOString()).toBe("2026-12-26T09:50:00.000Z")
  })

  it("a place silent three times running rests for an hour", async () => {
    const answers = vi.fn(async () => new Response("no", { status: 500 }))
    vi.stubGlobal("fetch", answers)
    for (let i = 0; i < 5; i += 1) await expect(readPlace(report, i * 60_000)).rejects.toThrow("HTTP 500")
    expect(answers).toHaveBeenCalledTimes(3)
    await expect(readPlace(report, 3 * 60 * 60_000)).rejects.toThrow()
    expect(answers).toHaveBeenCalledTimes(4)
  })

  it("one story in the words of several sites is one; other figures, other places and a few words are not", () => {
    const same = (a: string, b: string) => sameStory(storyOf(a), storyOf(b))
    expect(same("Hikmət Hacıyev İranda Seyid Abbas Ərağçi ilə görüşüb", "Hikmət Hacıyev İranda Seyid Abbas Əraqçi ilə görüşdü - FOTO")).toBe(true)
    for (const other of ["Cəlilabadda güclü yanğın: Qonşu rayonlardan kömək çağırıldı", "FHN: Cəlilabadda baş verən yanğın söndürülüb - FOTO - YENİLƏNİB"]) expect(same("Cəlilabaddakı yanğın söndürülüb", other)).toBe(true)
    expect(same("Naxçıvanda hamilə qadın qazdan zəhərləndi", "Babək rayonunda hamilə qadın qazdan zəhərlənib")).toBe(true)
    expect(same("Göygöldə VAZ aşdı - 3 nəfər yaralandı", "Göygöldə VAZ aşdı - Üç nəfər yaralandı")).toBe(true)
    expect(same("Bərdədə yanğın yenidən baş verdi", "İsmayıllıda yaşayış evində yanğın baş verdi")).toBe(false)
    expect(same("Naxçıvanda ər-arvad dəm qazından zəhərləndilər", "Xırdalanda oğlan dəm qazından zəhərlənib")).toBe(false)
    expect(same("Naxçıvanda iki nəfər dəm qazından zəhərlənib", "Gəncədə ana və iki övladı dəm qazından zəhərləndi")).toBe(false)
    expect(same("Şəkidə qəzada 3 nəfər xəsarət alıb", "Şəkidə qəzada 5 nəfər xəsarət alıb")).toBe(false)
    expect(same("Bakıda yanğın", "Bakıda yanğın")).toBe(false)
    const brand = ["Fövqəladə Hallar Nazirliyi"], [plan, medal] = ["Fövqəladə Hallar Nazirliyi yeni plan açıqladı", "Fövqəladə Hallar Nazirliyi əməkdaşlarına medal verib"]
    expect([same(plan, medal), sameStory(storyOf(plan, brand), storyOf(medal, brand))]).toEqual([true, false])
    expect(readReprints({ reprints: [{ name: "APA", url: "https://apa.az/1" }, { name: "x", url: "javascript:1" }, 5] })).toEqual([{ name: "APA", url: "https://apa.az/1", title: "" }])
  })

  it("a company's list: ours less those switched off, and its own", () => {
    const mine = { kind: "site", name: "Mənim", host: "menim.az", url: "https://menim.az/rss" }
    const list = chosenPlaces(readChosen({ socialNewsPlaces: { off: [report.url], added: [mine, { ...mine, url: "http://menim.az" }, null] } }))
    expect([list.length, list.some((one) => one.url === report.url), list.at(-1)]).toEqual([NEWS_PLACES.length, false, { ...mine, added: true }])
    expect(chosenPlaces(readChosen(null))).toHaveLength(NEWS_PLACES.length)
  })

  it("finds the feed behind the address a person writes, and says why when there is none", async () => {
    const day = new Date().toUTCString()
    const feed = (link: string, when = day) => `<rss><channel><title>Yeni Sayt - xəbərlər</title><item><title>Xəbər</title><link>${link}</link><pubDate>${when}</pubDate></item></channel></rss>`
    const pages: Record<string, string> = {
      "https://yeni.az/": `<html><link rel="alternate" type="application/rss+xml" href="/lent.xml"></html>`, "https://yeni.az/lent.xml": feed("https://www.yeni.az/1"),
      "https://sakit.az/": "<html></html>", "https://kohne.az/": "<html></html>", "https://kohne.az/rss": feed("https://kohne.az/1", "Mon, 01 Jan 2024 10:00:00 GMT"),
      "https://t.me/s/apa_az": `<meta property="og:title" content="APA xəbər">${PAGE.replaceAll("2026-12-25T17:40:11+00:00", new Date().toISOString())}`,
    }
    net.get.mockImplementation(async (url: string) => { if (!pages[url]) return { ok: false, status: 404, bodyBytes: new Uint8Array() }; return { ok: true, status: 200, bodyBytes: Buffer.from(pages[url]) } })
    expect(await findNewsPlace(" yeni.az ")).toEqual({ kind: "site", name: "Yeni Sayt", host: "yeni.az", url: "https://yeni.az/lent.xml", added: true })
    for (const written of ["@apa_az", "t.me/apa_az", "https://t.me/s/apa_az?x=1"]) expect(await findNewsPlace(written)).toMatchObject({ kind: "telegram", name: "APA xəbər", host: "apa_az", url: "https://t.me/s/apa_az" })
    expect(await Promise.all(["sakit.az", "kohne.az", "yoxdur.az", "t.me/bagli_kanal", "söz", "https://127.0.0.1/", "https://facebook.com/x", "https://a:b@yeni.az/"].map(findNewsPlace)))
      .toEqual(["NO_FEED", "NO_FRESH", "NOT_OPEN", "NOT_OPEN", "BAD_ADDRESS", "BAD_ADDRESS", "BAD_ADDRESS", "BAD_ADDRESS"])
  })

  it("only the scenario's mark opens the route", () => {
    expect([isNewsWatchSettings({ newsWatch: true }), isNewsWatchSettings({ newsWatch: "true" }), isNewsWatchSettings({}), isNewsWatchSettings(null)]).toEqual([true, false, false, false])
    expect(new Set(NEWS_PLACES.map((place) => place.url)).size).toBe(NEWS_PLACES.length)
  })

  it("leaves out only what is about another country alone; any doubt keeps the piece", () => {
    const names = ownNames("ABC", ["Alma Bağ Cəmiyyəti", "yanğın hadisəsi", "alma"])
    expect(names).toEqual(["ABC", "Alma Bağ Cəmiyyəti"])
    const abroad = (text: string) => isAbroadOnly(text, (said) => names.some((name) => mentionsPhrase(said, name)))
    for (const text of ["İstanbulda dördmərtəbəli binada yanğın baş verib", "RUSİYADA dəhşətli yanğın", "Türkiyədə bir ailə dəm qazından zəhərlənib", "Səudiyyə Ərəbistanında tanker yandı", "Пожар в Стамбуле", "Ekvadorda torpaq sürüşməsi: 17 nəfər ölüb", "Peruda torpaq sürüşməsi", "Hörmüz boğazında iki tanker minaya düşüb", "Çadda hərbi patrula hücum", "Qanada yol qəzası", "Putin Yeni ili belə qeyd edəcək", "Ukraynada Starlink sürəti azalıb", "Оползень в ДР Конго"]) expect([text, abroad(text)]).toEqual([text, true])
    for (const text of ["Cəlilabadda yanğın", "Yolda qəza olub", "Türkiyədə qəza: Bakı sakini xəsarət alıb", "Rusiyada yanğın: Azərbaycan vətəndaşları var", "Alma Bağ Cəmiyyəti Türkiyəyə kömək göndərib", "Tbilisi prospektində yanğın", "Moskva prospektində qəza", "Çinar ağacı yandı", "Qazaxda yanğın", "Пожар в Баку, помощь из Турции", "Перу и Гёйчайский район", "Maliyyə naziri çıxış edib", "Çadır şəhərciyində yanğın", "Roman çap olunub", "Əliyevlə Pezeşkianın danışığından sonra 14 iranlı azad edilib", "Hikmət Hacıyev Çin səfiri ilə görüşdü", "Qazaxıstanda AZAL təyyarəsi"]) expect([text, abroad(text)]).toEqual([text, false])
  })
})
