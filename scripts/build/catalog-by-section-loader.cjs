/**
 * messages/<locale>.json for the browser, one section at a time.
 *
 * The catalog is 3 MB and 369 sections; a page reads five to ten of them. As one JSON module the browser built every
 * sentence of every section before the page could come alive — 0.2–0.3 s on a weak computer, on every full load. Here each
 * section stays text until somebody reads it: same file, same words, `messages.nav` simply parses `nav` the first time.
 *
 * Used by next.config.ts for the file that hands the catalog to next-intl (components/intl-catalog-provider.tsx), in the
 * browser's build only. `next dev` and the server read the plain JSON.
 */
module.exports = function catalogBySection(source) {
  const sections = Object.entries(JSON.parse(source))
    .map(([name, words]) => `${JSON.stringify(name)}: { enumerable: true, get: section(${JSON.stringify(JSON.stringify(words))}) }`)
  return [
    "const section = (text) => { let words; return () => words ??= JSON.parse(text) }",
    `export default Object.defineProperties({}, {\n${sections.join(",\n")}\n})`,
  ].join("\n")
}
