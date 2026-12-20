/**
 * The text of an old Word file (.doc, Word 97–2003) — owner 2026-12-20, «сделай» on «.doc и PDF при загрузке из
 * Word». Until then the template page asked to open a .doc in Word and save it as .docx first.
 *
 * Only the text: a .doc keeps its highlights, underlines and list numbers in formatting tables this reader does not
 * open, so the template page says what was not read (src/lib/clm/plain-document.ts). No dependency: the two layers
 * are small and documented ([MS-CFB], [MS-DOC]):
 *   - the Compound File: a FAT file system in one file — sectors, a chain table, a directory of streams, small
 *     streams kept in a «mini stream» of 64-byte sectors;
 *   - the WordDocument stream: its FIB says which table stream holds the piece table (CLX), and the piece table
 *     says where each run of characters lies — one byte per character (cp1252) or two (UTF-16LE).
 *
 * The main document only (characters 0…ccpText): headers, footnotes and comments follow it in the same character
 * space and are not read. Field codes (\x13 code \x14 result \x15) keep their result. A table cell ends in \x07 and
 * a row in one more \x07: a row becomes one paragraph, its cells joined « — », as the .docx reader does.
 *
 * Throws on anything it cannot read — a password-protected file, Word 6/95, a broken file — and the route answers
 * «не читается».
 */

export class Word97Error extends Error {}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const END_OF_CHAIN = 0xfffffffe
const FREE = 0xffffffff
/** Far beyond any contract: a chain longer than this is a loop in a broken file. */
const MAX_SECTORS = 1 << 20

/** cp1252 bytes 0x80–0x9F, as Word writes «compressed» text. */
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
]

interface Entry {
  name: string
  type: number
  start: number
  size: number
  left: number
  right: number
  child: number
}

/** The Compound File's streams by name. */
function compoundFile(buf: Buffer): Map<string, Buffer> {
  if (buf.length < 512 || SIGNATURE.some((b, i) => buf[i] !== b)) throw new Word97Error("not a compound file")
  const sectorShift = buf.readUInt16LE(0x1e)
  const miniShift = buf.readUInt16LE(0x20)
  if ((sectorShift !== 9 && sectorShift !== 12) || miniShift !== 6) throw new Word97Error("unknown sector size")
  const sectorSize = 1 << sectorShift
  const miniSize = 1 << miniShift
  const fatSectors = buf.readUInt32LE(0x2c)
  const firstDir = buf.readUInt32LE(0x30)
  const miniCutoff = buf.readUInt32LE(0x38)
  const firstMiniFat = buf.readUInt32LE(0x3c)
  const firstDifat = buf.readUInt32LE(0x44)
  const difatSectors = buf.readUInt32LE(0x48)

  const sector = (n: number): Buffer => {
    const at = (n + 1) * sectorSize
    if (n >= MAX_SECTORS || at >= buf.length) throw new Word97Error("sector out of the file")
    return buf.subarray(at, Math.min(at + sectorSize, buf.length))
  }

  // The sectors of the chain table: 109 in the header, the rest in the DIFAT chain.
  const fatList: number[] = []
  for (let i = 0; i < 109 && fatList.length < fatSectors; i++) fatList.push(buf.readUInt32LE(0x4c + i * 4))
  let difat = firstDifat
  for (let n = 0; n < difatSectors && difat !== END_OF_CHAIN && difat !== FREE; n++) {
    const s = sector(difat)
    const per = sectorSize / 4 - 1
    for (let i = 0; i < per && fatList.length < fatSectors; i++) fatList.push(s.readUInt32LE(i * 4))
    difat = s.readUInt32LE(per * 4)
  }
  const fat: number[] = []
  for (const n of fatList) {
    const s = sector(n)
    for (let i = 0; i + 4 <= s.length; i += 4) fat.push(s.readUInt32LE(i))
  }

  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = []
    const seen = new Set<number>()
    for (let n = start; n !== END_OF_CHAIN && n !== FREE; n = table[n]) {
      if (n === undefined || seen.has(n) || out.length > MAX_SECTORS) throw new Word97Error("broken sector chain")
      seen.add(n)
      out.push(n)
    }
    return out
  }
  const read = (start: number): Buffer => Buffer.concat(chain(start, fat).map(sector))

  const dir = read(firstDir)
  const entries: Array<Entry | null> = []
  for (let at = 0; at + 128 <= dir.length; at += 128) {
    const nameLength = dir.readUInt16LE(at + 0x40)
    const type = dir[at + 0x42]
    if (type === 0 || nameLength < 2 || nameLength > 64) {
      entries.push(null)
      continue
    }
    entries.push({
      name: dir.subarray(at, at + nameLength - 2).toString("utf16le"),
      type,
      start: dir.readUInt32LE(at + 0x74),
      size: dir.readUInt32LE(at + 0x78),
      left: dir.readUInt32LE(at + 0x44),
      right: dir.readUInt32LE(at + 0x48),
      child: dir.readUInt32LE(at + 0x4c),
    })
  }
  const root = entries[0]
  if (!root || root.type !== 5) throw new Word97Error("no root entry")
  const miniStream = root.size > 0 ? read(root.start) : Buffer.alloc(0)
  const miniFat: number[] = []
  if (firstMiniFat !== END_OF_CHAIN && firstMiniFat !== FREE) {
    const table = read(firstMiniFat)
    for (let i = 0; i + 4 <= table.length; i += 4) miniFat.push(table.readUInt32LE(i))
  }

  // Only the root's own streams: an object embedded in the contract (another Word file in «ObjectPool») has a
  // «WordDocument» of its own, deeper in the tree.
  const children: Entry[] = []
  const walk = [root.child]
  const visited = new Set<number>()
  while (walk.length) {
    const id = walk.pop()!
    if (id === FREE || id === END_OF_CHAIN || visited.has(id)) continue
    visited.add(id)
    const entry = entries[id]
    if (!entry) continue
    children.push(entry)
    walk.push(entry.left, entry.right)
  }

  const streams = new Map<string, Buffer>()
  for (const entry of children) {
    if (entry.type !== 2) continue
    let data: Buffer
    if (entry.size < miniCutoff) {
      data = Buffer.concat(chain(entry.start, miniFat).map((n) => miniStream.subarray(n * miniSize, (n + 1) * miniSize)))
    } else {
      data = read(entry.start)
    }
    if (data.length < entry.size) throw new Word97Error(`stream ${entry.name} is cut short`)
    streams.set(entry.name, data.subarray(0, entry.size))
  }
  return streams
}

/** The main document's characters, piece by piece, as Word lays them out (the piece table of the CLX). */
function documentText(word: Buffer, table: Buffer, ccpText: number, fcClx: number, lcbClx: number): string {
  if (fcClx + lcbClx > table.length || lcbClx < 5) throw new Word97Error("no piece table")
  let at = fcClx
  const end = fcClx + lcbClx
  // Skip the property runs (Prc) that come before the piece table (Pcdt).
  while (at < end && table[at] === 0x01) at += 3 + table.readUInt16LE(at + 1)
  if (table[at] !== 0x02) throw new Word97Error("no piece table")
  const lcb = table.readUInt32LE(at + 1)
  const plc = table.subarray(at + 5, at + 5 + lcb)
  // n + 1 character positions, then n descriptors of 8 bytes: (4n + 4) + 8n = lcb
  const n = (lcb - 4) / 12
  if (!Number.isInteger(n) || n < 1) throw new Word97Error("broken piece table")

  let out = ""
  for (let i = 0; i < n && out.length < ccpText; i++) {
    const cpStart = plc.readUInt32LE(i * 4)
    const cpEnd = plc.readUInt32LE((i + 1) * 4)
    if (cpEnd < cpStart) throw new Word97Error("broken piece table")
    const pcd = plc.subarray((n + 1) * 4 + i * 8, (n + 1) * 4 + i * 8 + 8)
    const fcRaw = pcd.readUInt32LE(2)
    const compressed = (fcRaw & 0x40000000) !== 0
    const fc = fcRaw & 0x3fffffff
    const count = Math.min(cpEnd - cpStart, ccpText - out.length)
    if (compressed) {
      const from = fc / 2
      if (from + count > word.length) throw new Word97Error("text outside its stream")
      let piece = ""
      for (let k = 0; k < count; k++) {
        const b = word[from + k]
        piece += String.fromCharCode(b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80] : b)
      }
      out += piece
    } else {
      if (fc + count * 2 > word.length) throw new Word97Error("text outside its stream")
      out += word.subarray(fc, fc + count * 2).toString("utf16le")
    }
  }
  return out
}

export interface Word97Paragraph {
  text: string
  /** A table row: which table of the document. */
  table: number | null
}

/** Word's own characters into paragraphs: fields keep their result, cells join into their row. */
export function paragraphsOfWordText(text: string): Word97Paragraph[] {
  const out: Word97Paragraph[] = []
  let line = ""
  let cells: string[] = []
  let table = -1
  let inTable = false
  // A field: its code (between \x13 and \x14) is dropped, its result (between \x14 and \x15) kept. Fields nest.
  const fields: Array<"code" | "result"> = []
  const push = () => {
    const clean = line.replace(/\s+/gu, " ").trim()
    out.push({ text: clean, table: null })
    line = ""
  }
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code === 0x13) {
      fields.push("code")
      continue
    }
    if (code === 0x14) {
      if (fields.length) fields[fields.length - 1] = "result"
      continue
    }
    if (code === 0x15) {
      fields.pop()
      continue
    }
    if (fields.includes("code")) continue
    if (code === 0x07) {
      // the end of a cell; a mark with nothing before it ends the row
      const cell = line.replace(/\s+/gu, " ").trim()
      line = ""
      if (cell === "" && cells.length > 0 && inTable) {
        if (cells.some((c) => c !== "")) out.push({ text: cells.filter((c) => c !== "").join(" — "), table })
        cells = []
        inTable = false
        continue
      }
      if (!inTable) {
        inTable = true
        if (cells.length === 0 && (out.length === 0 || out[out.length - 1].table !== table)) table += 1
      }
      cells.push(cell)
      continue
    }
    if (code === 0x0d) {
      // inside a cell a paragraph mark is a line of the cell
      if (inTable) line += " "
      else push()
      continue
    }
    if (code === 0x0b || code === 0x0c || code === 0x0e) {
      // a line break inside the paragraph; a page or section break ends it
      if (code === 0x0b) line += " "
      else push()
      continue
    }
    if (code === 0x1e) {
      line += "-"
      continue
    }
    if (code === 0x09) {
      line += "\t"
      continue
    }
    if (code === 0xa0) {
      line += " "
      continue
    }
    // pictures, drawn objects, note and comment marks, the optional hyphen and other controls
    if (code < 0x20 || code === 0x1f) continue
    line += ch
  }
  if (line.trim()) push()
  if (cells.some((c) => c !== "")) out.push({ text: cells.filter((c) => c !== "").join(" — "), table: Math.max(table, 0) })
  return out.filter((p) => p.text !== "")
}

/** The paragraphs of a .doc. Throws Word97Error when it cannot be read. */
export function readWord97(buffer: Buffer): Word97Paragraph[] {
  const streams = compoundFile(buffer)
  const word = streams.get("WordDocument")
  if (!word || word.length < 0x1aa) throw new Word97Error("no WordDocument stream")
  if (word.readUInt16LE(0) !== 0xa5ec) throw new Word97Error("not a Word document")
  const nFib = word.readUInt16LE(2)
  // Word 6 and 95 keep the text differently; Word 97 and later write 193 (0xC1) or more.
  if (nFib < 0xc0) throw new Word97Error("Word 6/95 file")
  const flags = word.readUInt16LE(0x0a)
  if (flags & 0x0100) throw new Word97Error("password-protected")
  const table = streams.get(flags & 0x0200 ? "1Table" : "0Table")
  if (!table) throw new Word97Error("no table stream")
  const csw = word.readUInt16LE(0x20)
  const lwAt = 0x22 + csw * 2
  const cslw = word.readUInt16LE(lwAt)
  if (cslw < 4) throw new Word97Error("short FIB")
  const ccpText = word.readUInt32LE(lwAt + 2 + 3 * 4)
  const fcLcbAt = lwAt + 2 + cslw * 4
  const cbRgFcLcb = word.readUInt16LE(fcLcbAt)
  if (cbRgFcLcb < 34) throw new Word97Error("short FIB")
  const fcClx = word.readUInt32LE(fcLcbAt + 2 + 33 * 8)
  const lcbClx = word.readUInt32LE(fcLcbAt + 2 + 33 * 8 + 4)
  return paragraphsOfWordText(documentText(word, table, ccpText, fcClx, lcbClx))
}

/** A .doc is a Compound File: its first eight bytes say so. */
export function looksLikeWord97(buffer: Buffer): boolean {
  return buffer.length >= 8 && SIGNATURE.every((b, i) => buffer[i] === b)
}
