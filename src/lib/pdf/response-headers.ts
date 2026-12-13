/** The headers of a PDF answered by a route. Apart from the code that draws PDFs: a route that only hands over a stored file does not need it. */
export function pdfResponseHeaders(filename: string, download: boolean): HeadersInit {
  // A header carries Latin-1 only: a document named «Təhvil-təslim aktı» (src/lib/sign-docs) goes in
  // the second, encoded name, and the first keeps what a header can hold.
  const ascii = filename.replace(/[^\x20-\x7e]+/g, "_").replace(/"/g, "")
  const encoded = ascii === filename ? "" : `; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
  return {
    "Content-Type": "application/pdf",
    "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${ascii}"${encoded}`,
    // Contracts are sensitive — do not let a CDN cache them.
    "Cache-Control": "private, no-store",
  }
}
