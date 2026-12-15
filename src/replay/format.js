/**
 * Binary container for race replay data, shared by the bake script (Node)
 * and the browser decoder so both sides always agree on the layout.
 *
 * Layout (little-endian), before gzip:
 *
 *   bytes 0-3   magic "F1RP"
 *   bytes 4-7   uint32 header length in bytes
 *   header      UTF-8 JSON: { v, meta, arrays: [{ name, type, length, offset, delta, shuffle }] }
 *   blocks      one typed array per entry, each starting on an 8-byte boundary;
 *               `offset` is relative to the start of the first block
 *
 * Arrays marked `delta` store a[i] - a[i-1] in the array's own type. Integer
 * wrap-around is symmetric, so decoding by prefix sum restores the input
 * exactly. Arrays marked `shuffle` store their bytes in planes (every low
 * byte, then every high byte, ...), the HDF5/Blosc "shuffle" filter. Gzip
 * does the actual compression; these two steps just turn smooth signals
 * (positions, timestamps) into long runs it compresses well.
 */

export const FORMAT_VERSION = 1;

const MAGIC = [0x46, 0x31, 0x52, 0x50]; // "F1RP"
const ALIGN = 8;

const TYPES = {
  Int8: Int8Array,
  Uint8: Uint8Array,
  Int16: Int16Array,
  Uint16: Uint16Array,
  Int32: Int32Array,
  Uint32: Uint32Array,
  Float32: Float32Array,
};

const typeName = (array) => {
  for (const [name, Ctor] of Object.entries(TYPES)) {
    if (array instanceof Ctor) return name;
  }
  throw new TypeError("Unsupported array type");
};

const pad = (n) => (n + ALIGN - 1) & ~(ALIGN - 1);

/** In-place-safe delta encode; returns a new array of the same type. */
export const deltaEncode = (array) => {
  const out = new array.constructor(array.length);
  let prev = 0;
  for (let i = 0; i < array.length; i++) {
    out[i] = array[i] - prev;
    prev = array[i];
  }
  return out;
};

/** Inverse of deltaEncode, in place. */
export const deltaDecode = (array) => {
  for (let i = 1; i < array.length; i++) array[i] = array[i] + array[i - 1];
  return array;
};

/** Byte-plane shuffle: the bytes of a typed array, grouped by significance. */
export const shuffleBytes = (array) => {
  const width = array.BYTES_PER_ELEMENT;
  const src = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  const out = new Uint8Array(src.length);
  const n = array.length;
  for (let i = 0; i < n; i++) {
    for (let b = 0; b < width; b++) out[b * n + i] = src[i * width + b];
  }
  return out;
};

/** Inverse of shuffleBytes into a new typed array of type `Ctor`. */
export const unshuffleBytes = (bytes, Ctor, length) => {
  const out = new Ctor(length);
  const dst = new Uint8Array(out.buffer);
  const width = Ctor.BYTES_PER_ELEMENT;
  for (let i = 0; i < length; i++) {
    for (let b = 0; b < width; b++) dst[i * width + b] = bytes[b * length + i];
  }
  return out;
};

/**
 * Pack named typed arrays and a JSON-serialisable `meta` object.
 * @param {object} meta
 * @param {Record<string, {data: ArrayBufferView, delta?: boolean}>} arrays
 * @returns {Uint8Array}
 */
export const encodeContainer = (meta, arrays) => {
  const entries = [];
  let offset = 0;
  for (const [name, { data, delta = false, shuffle = false }] of Object.entries(arrays)) {
    const type = typeName(data);
    if (delta && type === "Float32") throw new TypeError(`${name}: delta needs an integer type`);
    entries.push({ name, type, length: data.length, offset, delta, shuffle, data });
    offset = pad(offset + data.byteLength);
  }

  const header = new TextEncoder().encode(
    JSON.stringify({
      v: FORMAT_VERSION,
      meta,
      arrays: entries.map(({ data, ...rest }) => rest),
    }),
  );
  const blocksStart = pad(8 + header.length);
  const out = new Uint8Array(blocksStart + offset);
  out.set(MAGIC, 0);
  new DataView(out.buffer).setUint32(4, header.length, true);
  out.set(header, 8);

  for (const entry of entries) {
    const src = entry.delta ? deltaEncode(entry.data) : entry.data;
    const bytes = entry.shuffle ? shuffleBytes(src) : new Uint8Array(src.buffer, src.byteOffset, src.byteLength);
    out.set(bytes, blocksStart + entry.offset);
  }
  return out;
};

/**
 * Unpack a container produced by encodeContainer. Arrays are views on a
 * single aligned buffer (no per-array copies besides that one).
 * @param {ArrayBuffer | Uint8Array} input
 * @returns {{ v: number, meta: object, arrays: Record<string, ArrayBufferView> }}
 */
export const decodeContainer = (input) => {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  for (let i = 0; i < MAGIC.length; i++) {
    if (bytes[i] !== MAGIC[i]) throw new Error("Not a replay file");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(4, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
  if (header.v !== FORMAT_VERSION) {
    throw new Error(`Unsupported replay format v${header.v} (expected v${FORMAT_VERSION})`);
  }

  // Typed array views need aligned offsets: copy the block region into a
  // fresh buffer unless it already starts on an aligned address.
  const blocksStart = pad(8 + headerLength);
  let blocks = bytes.subarray(blocksStart);
  if ((blocks.byteOffset & (ALIGN - 1)) !== 0) blocks = blocks.slice();

  const arrays = {};
  for (const { name, type, length, offset, delta, shuffle } of header.arrays) {
    const Ctor = TYPES[type];
    if (!Ctor) throw new Error(`Unknown array type ${type}`);
    const data = shuffle
      ? unshuffleBytes(blocks.subarray(offset, offset + length * Ctor.BYTES_PER_ELEMENT), Ctor, length)
      : new Ctor(blocks.buffer, blocks.byteOffset + offset, length);
    arrays[name] = delta ? deltaDecode(data) : data;
  }
  return { v: header.v, meta: header.meta, arrays };
};

/** Sentinel for "no value" in Uint16 gap streams. */
export const GAP_NONE = 0xffff;
/** Gap at or beyond the Uint16 range (≥ 655.34 s); shown as laps down. */
export const GAP_MAX = 0xfffe;
/** Gap stream resolution: one unit is 10 ms. */
export const GAP_UNIT_MS = 10;

/** Paths of a session's files inside the data root. */
export const sessionDir = ({ season, round, kind }) => `v${FORMAT_VERSION}/${season}/${round}/${kind}`;
export const INDEX_PATH = `v${FORMAT_VERSION}/index.json`;
