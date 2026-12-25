/** The news watch (src/lib/social/news-watch): what a feed and a channel's public page give, and which source may use it. */
import { afterEach, describe, expect, it, vi } from "vitest"
import { isAbroadOnly, ownNames } from "@/lib/social/news-watch/abroad"
import { isNewsWatchSettings, NEWS_PLACES } from "@/lib/social/news-watch/places"
import { forgetPlaces, readPlace, readSiteFeed, readTelegramPage } from "@/lib/social/news-watch/read"
import { mentionsPhrase } from "@/lib/social/subject-relevance"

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

  it("only the scenario's mark opens the route", () => {
    expect([isNewsWatchSettings({ newsWatch: true }), isNewsWatchSettings({ newsWatch: "true" }), isNewsWatchSettings({}), isNewsWatchSettings(null)]).toEqual([true, false, false, false])
    expect(new Set(NEWS_PLACES.map((place) => place.url)).size).toBe(NEWS_PLACES.length)
  })

  it("leaves out only what is about another country alone; any doubt keeps the piece", () => {
    const names = ownNames("ABC", ["Alma Bağ Cəmiyyəti", "yanğın hadisəsi", "alma"])
    expect(names).toEqual(["ABC", "Alma Bağ Cəmiyyəti"])
    const abroad = (text: string) => isAbroadOnly(text, (said) => names.some((name) => mentionsPhrase(said, name)))
    for (const text of ["İstanbulda dördmərtəbəli binada yanğın baş verib", "RUSİYADA dəhşətli yanğın", "Türkiyədə bir ailə dəm qazından zəhərlənib", "Səudiyyə Ərəbistanında tanker yandı", "Пожар в Стамбуле"]) expect([text, abroad(text)]).toEqual([text, true])
    for (const text of ["Cəlilabadda yanğın", "Yolda qəza olub", "Türkiyədə qəza: Bakı sakini xəsarət alıb", "Rusiyada yanğın: Azərbaycan vətəndaşları var", "Alma Bağ Cəmiyyəti Türkiyəyə kömək göndərib", "Tbilisi prospektində yanğın", "Moskva prospektində qəza", "Çinar ağacı yandı", "Qazaxda yanğın", "Пожар в Баку, помощь из Турции"]) expect([text, abroad(text)]).toEqual([text, false])
  })
})
