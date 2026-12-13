/** The round badge of a client in the lists of «Müştərilər»: the same colour for one card wherever it is drawn. */
const AVATARS = [
  "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200",
  "bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-200",
  "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200",
  "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  "bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-200",
]

export function avatarStyle(id: string) {
  let sum = 0
  for (const char of id) sum = (sum + char.charCodeAt(0)) % 997
  return AVATARS[sum % AVATARS.length]
}
export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toLocaleUpperCase()).join("") || "?"
}
