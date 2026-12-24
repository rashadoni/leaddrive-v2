/**
 * What the comments of a survey speak about: the words met in at least two people's answers, with how many of those
 * people were happy and how many were not. Counted, not guessed — no AI is asked, and pressing a word shows exactly the
 * answers it was counted in.
 */
export type AnswerMood = "good" | "mid" | "bad"
export interface SurveyTopic { word: string; good: number; bad: number; total: number; answers: string[] }

const SHOWN = 6
const MIN_LETTERS = 4

// What sentences are built of, and praise or blame without a subject: «very good» is a score, not a topic.
const EMPTY_WORDS = new Set((
  "this that with from have your been they their them what which would could should very just more than then these those into when where while about after before some such also only much many most good "
  + "great nice best thanks thank bad well really always never will were does dont cant "
  + "этот этого этой очень была были было если когда потому также тоже только чтобы более менее тогда сейчас сегодня вчера завтра пока меня вами нами себя всего всем всех есть быть будет хорошо хороший хорошая "
  + "отлично отличный плохо плохой спасибо большое нравится понравилось понравился можно нужно надо даже просто который которые которая каждый ваши ваша ваше наши наша наше "
  + "olan olur oldu olub idi imiş etmək edir etdi etdim üçün bunu bunun həmin burada orada indi sonra əvvəl amma lakin çünki kimi qədər daha hamı hamısı sizin sizə bizim bizə mənim mənə onun onlar deyil heç bütün "
  + "yaxşı yaxşıdır əla əladır gözəl gözəldir pis pisdir təşəkkür təşəkkürlər edirəm edirik razıyam razıyıq razı çoxdur yoxdur vardır bəyəndim xoşuma gəldi olsun olsa olar "
).trim().split(/\s+/))

/** «müəllim», «müəllimin», «müəllimlər» — and «учитель», «учителя» — are one word to a reader. */
function sameWord(base: string, word: string): boolean {
  if (word.startsWith(base)) return true
  let same = 0
  while (same < base.length && base[same] === word[same]) same += 1
  return same >= 5 && same >= base.length - 2
}

export function surveyTopics(rows: ReadonlyArray<{ id: string; comment: string | null; mood: AnswerMood | null }>): SurveyTopic[] {
  const met = new Map<string, Set<string>>()
  for (const row of rows) {
    // «İ» of Azerbaijani lowers to an «i» with a dot of its own above it.
    const words = (row.comment ?? "").toLocaleLowerCase("az").replace(/[^\p{L}\s]/gu, " ").split(/\s+/)
    for (const word of new Set(words)) {
      if (word.length < MIN_LETTERS || EMPTY_WORDS.has(word)) continue
      const answers = met.get(word) ?? new Set<string>()
      answers.add(row.id)
      met.set(word, answers)
    }
  }
  const groups: Array<{ word: string; answers: Set<string> }> = []
  for (const [word, answers] of [...met.entries()].sort((a, b) => a[0].length - b[0].length || a[0].localeCompare(b[0], "az"))) {
    const group = groups.find((one) => sameWord(one.word, word))
    if (group) for (const id of answers) group.answers.add(id)
    else groups.push({ word, answers: new Set(answers) })
  }
  const mood = new Map(rows.map((row) => [row.id, row.mood]))
  return groups
    .filter((group) => group.answers.size >= 2)
    .map((group) => {
      const answers = [...group.answers]
      return { word: group.word, answers, total: answers.length, good: answers.filter((id) => mood.get(id) === "good").length, bad: answers.filter((id) => mood.get(id) === "bad").length }
    })
    .sort((a, b) => b.total - a.total || b.bad - a.bad || a.word.localeCompare(b.word, "az"))
    .slice(0, SHOWN)
}
