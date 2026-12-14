// Fetches, gunzips and decodes replay binaries off the main thread, then
// transfers the typed arrays back without copying.

import { decodeContainer } from "./format.js";

const gunzipIfNeeded = async (buffer) => {
  const bytes = new Uint8Array(buffer, 0, Math.min(2, buffer.byteLength));
  // GitHub Pages serves .gz as a file, not with Content-Encoding, so the
  // body usually still is gzip; a server that decoded it already is fine too.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return buffer;
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
};

self.onmessage = async ({ data: { id, url } }) => {
  try {
    const res = await fetch(url);
    if (!res.ok) {
      self.postMessage({ id, error: { status: res.status, message: `Request failed (${res.status})` } });
      return;
    }
    const { meta, arrays } = decodeContainer(await gunzipIfNeeded(await res.arrayBuffer()));
    const buffers = [...new Set(Object.values(arrays).map((a) => a.buffer))];
    self.postMessage({ id, meta, arrays }, buffers);
  } catch (error) {
    self.postMessage({ id, error: { status: 0, message: String(error?.message ?? error) } });
  }
};
