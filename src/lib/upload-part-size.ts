/**
 * One request of an upload carries at most this much: its body crosses Cloudflare (100 MB), nginx (20 MB) and the
 * Next proxy (10 MB — beyond it the route gets a cut body). The server side is src/lib/upload-parts, the browser's
 * is src/lib/client/send-in-parts; no Node imports here.
 */
export const UPLOAD_PART_SIZE = 8 * 1024 * 1024
