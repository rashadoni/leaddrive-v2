/**
 * A real old Word file (.doc, Word 97–2003), built byte by byte for src/lib/clm/word97-read.ts — no Word on the box.
 *
 * The two layers as [MS-CFB] and [MS-DOC] lay them out: a Compound File of 512-byte sectors (header, chain table,
 * directory, the mini stream for streams under 4096 bytes) holding a WordDocument stream (the FIB, then the text) and
 * a table stream («1Table», or «0Table») with the piece table (CLX). The text is laid out in pieces: one byte per
 * character (cp1252, «compressed») or two (UTF-16LE), as Word writes them after an edit.
 */

const SECTOR = 512
const MINI = 64
const END = 0xfffffffe
const FREE = 0xffffffff
const FAT_SECTOR = 0xfffffffd

export interface DocPiece {
  text: string
  /** One byte per character — only characters cp1252 has. */
  compressed?: boolean
}

export interface DocOptions {
  pieces: DocPiece[]
  /** The table stream's name follows the FIB flag: «1Table» (default) or «0Table». */
  table?: "0Table" | "1Table"
  /** Set the FIB's «encrypted» flag. */
  encrypted?: boolean
  /** The FIB's version: Word 97 and later write 0xC1 or more. */
  nFib?: number
  /** Property runs (Prc) before the piece table, as Word writes after formatting a run. */
  withPrc?: boolean
  /** Make the WordDocument stream small enough to live in the mini stream too. */
  smallWordStream?: boolean
}

const cp1252 = (text: string) => Buffer.from([...text].map((c) => {
  const code = c.charCodeAt(0)
  if (code > 0xff) throw new Error(`«${c}» is not a cp1252 character`)
  return code
}))

/** The WordDocument and table streams. */
function wordStreams(options: DocOptions): { word: Buffer; table: Buffer; tableName: string } {
  const textAt = 0x400
  const parts: Buffer[] = []
  const pieces: Array<{ cpStart: number; cpEnd: number; fc: number; compressed: boolean }> = []
  let fcAt = textAt
  let cp = 0
  for (const piece of options.pieces) {
    const bytes = piece.compressed ? cp1252(piece.text) : Buffer.from(piece.text, "utf16le")
    const length = [...piece.text].length
    pieces.push({ cpStart: cp, cpEnd: cp + length, fc: fcAt, compressed: Boolean(piece.compressed) })
    parts.push(bytes)
    fcAt += bytes.length
    cp += length
  }
  const text = Buffer.concat(parts)
  const size = options.smallWordStream ? Math.max(textAt + text.length, 0x400) : Math.max(textAt + text.length, 5000)
  const word = Buffer.alloc(size)
  text.copy(word, textAt)

  // The piece table: n + 1 character positions, then n descriptors of 8 bytes.
  const n = pieces.length
  const plc = Buffer.alloc((n + 1) * 4 + n * 8)
  pieces.forEach((p, i) => plc.writeUInt32LE(p.cpStart, i * 4))
  plc.writeUInt32LE(pieces.length ? pieces[n - 1].cpEnd : 0, n * 4)
  pieces.forEach((p, i) => {
    const at = (n + 1) * 4 + i * 8
    plc.writeUInt16LE(0, at)
    // a compressed piece names twice its byte offset, with bit 30 set
    plc.writeUInt32LE(p.compressed ? (p.fc * 2) | 0x40000000 : p.fc, at + 2)
    plc.writeUInt16LE(0, at + 6)
  })
  const pcdt = Buffer.alloc(5)
  pcdt[0] = 0x02
  pcdt.writeUInt32LE(plc.length, 1)
  const prc = options.withPrc ? Buffer.from([0x01, 0x03, 0x00, 0x08, 0x08, 0x00]) : Buffer.alloc(0)
  const tableHead = Buffer.alloc(16) // something before the CLX, as stylesheets are
  const table = Buffer.concat([tableHead, prc, pcdt, plc])
  const fcClx = tableHead.length

  // The FIB: base, 14 shorts, 22 longs, 93 (fc, lcb) pairs.
  word.writeUInt16LE(0xa5ec, 0) // wIdent
  word.writeUInt16LE(options.nFib ?? 0xc1, 2) // nFib
  const tableName = options.table ?? "1Table"
  let flags = 0
  if (tableName === "1Table") flags |= 0x0200
  if (options.encrypted) flags |= 0x0100
  word.writeUInt16LE(flags, 0x0a)
  word.writeUInt16LE(14, 0x20) // csw
  word.writeUInt16LE(22, 0x3e) // cslw
  word.writeUInt32LE(cp, 0x40 + 3 * 4) // ccpText
  word.writeUInt16LE(93, 0x98) // cbRgFcLcb
  word.writeUInt32LE(fcClx, 0x9a + 33 * 8) // fcClx
  word.writeUInt32LE(table.length - fcClx, 0x9a + 33 * 8 + 4) // lcbClx
  return { word, table, tableName }
}

/** A Compound File holding the given streams; a stream `under` a storage sits in that storage, not in the root. */
export function compoundFile(streams: Array<{ name: string; data: Buffer; under?: string }>): Buffer {
  const small = streams.filter((s) => s.data.length < 4096)
  const big = streams.filter((s) => s.data.length >= 4096)

  // The mini stream: each small stream in 64-byte sectors.
  const miniFat: number[] = []
  const miniParts: Buffer[] = []
  const miniStart = new Map<string, number>()
  for (const s of small) {
    const count = Math.max(1, Math.ceil(s.data.length / MINI))
    const first = miniFat.length
    miniStart.set(s.under ? `${s.under}/${s.name}` : s.name, first)
    for (let i = 0; i < count; i++) miniFat.push(i === count - 1 ? END : first + i + 1)
    const padded = Buffer.alloc(count * MINI)
    s.data.copy(padded)
    miniParts.push(padded)
  }
  const miniStream = Buffer.concat(miniParts)

  const sectors = (bytes: number) => Math.max(1, Math.ceil(bytes / SECTOR))
  const storages = [...new Set(streams.map((s) => s.under).filter((u): u is string => Boolean(u)))]
  const dirEntries = 1 + streams.length + storages.length
  const dirCount = sectors(dirEntries * 128)
  const miniFatCount = miniFat.length ? sectors(miniFat.length * 4) : 0
  const miniStreamCount = miniStream.length ? sectors(miniStream.length) : 0
  const bigCounts = big.map((s) => sectors(s.data.length))
  const dataSectors = dirCount + miniFatCount + miniStreamCount + bigCounts.reduce((a, b) => a + b, 0)
  let fatCount = 1
  while (fatCount * (SECTOR / 4) < dataSectors + fatCount) fatCount++

  const fat: number[] = []
  const chainOf = (count: number) => {
    const first = fat.length
    for (let i = 0; i < count; i++) fat.push(i === count - 1 ? END : first + i + 1)
    return first
  }
  for (let i = 0; i < fatCount; i++) fat.push(FAT_SECTOR)
  const dirStart = chainOf(dirCount)
  const miniFatStart = miniFatCount ? chainOf(miniFatCount) : END
  const miniStreamStart = miniStreamCount ? chainOf(miniStreamCount) : END
  const bigStart = new Map<string, number>()
  big.forEach((s, i) => bigStart.set(s.under ? `${s.under}/${s.name}` : s.name, chainOf(bigCounts[i])))
  while (fat.length < fatCount * (SECTOR / 4)) fat.push(FREE)

  const header = Buffer.alloc(SECTOR)
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(header, 0)
  header.writeUInt16LE(0x3e, 0x18)
  header.writeUInt16LE(3, 0x1a)
  header.writeUInt16LE(0xfffe, 0x1c)
  header.writeUInt16LE(9, 0x1e)
  header.writeUInt16LE(6, 0x20)
  header.writeUInt32LE(fatCount, 0x2c)
  header.writeUInt32LE(dirStart, 0x30)
  header.writeUInt32LE(4096, 0x38)
  header.writeUInt32LE(miniFatStart, 0x3c)
  header.writeUInt32LE(miniFatCount, 0x40)
  header.writeUInt32LE(END, 0x44)
  header.writeUInt32LE(0, 0x48)
  for (let i = 0; i < 109; i++) header.writeUInt32LE(i < fatCount ? i : FREE, 0x4c + i * 4)

  const entry = (name: string, type: number, start: number, size: number, child: number, right: number) => {
    const e = Buffer.alloc(128)
    const encoded = Buffer.from(`${name}\u0000`, "utf16le")
    encoded.copy(e, 0)
    e.writeUInt16LE(encoded.length, 0x40)
    e[0x42] = type
    e[0x43] = 1 // black
    e.writeUInt32LE(FREE, 0x44) // left sibling
    e.writeUInt32LE(right, 0x48)
    e.writeUInt32LE(child, 0x4c)
    e.writeUInt32LE(start, 0x74)
    e.writeUInt32LE(size, 0x78)
    return e
  }
  // Entry ids: 0 the root, then the streams in order, then the storages. Siblings are chained by «right».
  const dir = Buffer.alloc(dirCount * SECTOR)
  const idOfStream = (i: number) => i + 1
  const idOfStorage = (k: number) => streams.length + 1 + k
  const inside = (storage: string | undefined) => [
    ...streams.map((s, i) => ({ id: idOfStream(i), under: s.under })).filter((x) => x.under === storage).map((x) => x.id),
    ...(storage === undefined ? storages.map((_, k) => idOfStorage(k)) : []),
  ]
  const nextOf = new Map<number, number>()
  const firstOf = (storage: string | undefined) => {
    const ids = inside(storage)
    ids.forEach((id, i) => nextOf.set(id, ids[i + 1] ?? FREE))
    return ids[0] ?? FREE
  }
  const rootFirst = firstOf(undefined)
  const storageFirst = storages.map((name) => firstOf(name))
  entry("Root Entry", 5, miniStreamStart, miniStream.length, rootFirst, FREE).copy(dir, 0)
  streams.forEach((s, i) => {
    const key = s.under ? `${s.under}/${s.name}` : s.name
    const start = s.data.length < 4096 ? miniStart.get(key)! : bigStart.get(key)!
    entry(s.name, 2, start, s.data.length, FREE, nextOf.get(idOfStream(i)) ?? FREE).copy(dir, idOfStream(i) * 128)
  })
  storages.forEach((name, k) => entry(name, 1, 0, 0, storageFirst[k], nextOf.get(idOfStorage(k)) ?? FREE).copy(dir, idOfStorage(k) * 128))

  const fatBytes = Buffer.alloc(fatCount * SECTOR)
  fat.forEach((v, i) => fatBytes.writeUInt32LE(v, i * 4))
  const pad = (b: Buffer, count: number) => {
    const out = Buffer.alloc(count * SECTOR)
    b.copy(out)
    return out
  }
  const miniFatBytes = Buffer.alloc(miniFatCount * SECTOR, 0xff)
  miniFat.forEach((v, i) => miniFatBytes.writeUInt32LE(v, i * 4))
  return Buffer.concat([
    header,
    fatBytes,
    dir,
    miniFatBytes,
    miniStreamCount ? pad(miniStream, miniStreamCount) : Buffer.alloc(0),
    ...big.map((s, i) => pad(s.data, bigCounts[i])),
  ])
}

/** A .doc whose main text is the pieces, in order; `embedded` — another Word file's text in its «ObjectPool». */
export function doc97(options: DocOptions & { embedded?: DocPiece[] }): Buffer {
  const { word, table, tableName } = wordStreams(options)
  const inner = options.embedded ? wordStreams({ pieces: options.embedded }) : null
  return compoundFile([
    { name: "WordDocument", data: word },
    { name: tableName, data: table },
    { name: "\u0005SummaryInformation", data: Buffer.alloc(200) },
    // the embedded object's streams last: a reader that took every stream by name would end with theirs
    ...(inner
      ? [
          { name: "WordDocument", data: inner.word, under: "ObjectPool" },
          { name: inner.tableName, data: inner.table, under: "ObjectPool" },
        ]
      : []),
  ])
}
