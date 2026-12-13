# pdf.js, served as files

`pdfjs-dist` 4.10.38, the **legacy** build (it carries the polyfills older phones need), copied
unchanged. It draws a PDF on «İmzalar» and on the signing page (`src/lib/client/pdf-view.ts`).

It is loaded with a native `import()` from `/vendor/pdfjs/`, not through the bundler: the worker
must be a file of its own, and pull requests do not build the app, so a bundling problem would
surface only in a release. `/vendor/` is served without the auth proxy (src/proxy.ts matcher).

To update: take the same files from a newer `pdfjs-dist`, change the version here and run
`npx vitest run src/__tests__/sign-docs-pdf-vendor.test.ts`.
