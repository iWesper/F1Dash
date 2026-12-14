import { describe, expect, it } from "vitest";
import {
  decodeContainer,
  deltaDecode,
  deltaEncode,
  encodeContainer,
  FORMAT_VERSION,
  shuffleBytes,
  unshuffleBytes,
} from "./format.js";

const random = (Ctor, n, min, max) => {
  const out = new Ctor(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor(min + Math.random() * (max - min + 1));
  return out;
};

describe("delta coding", () => {
  it("round-trips across integer overflow", () => {
    const data = Int16Array.from([0, 32767, -32768, 32767, -1, 0, -32768]);
    expect([...deltaDecode(deltaEncode(data))]).toEqual([...data]);
  });

  it("round-trips unsigned extremes", () => {
    const data = Uint32Array.from([0, 4294967295, 1, 4294967294, 0]);
    expect([...deltaDecode(deltaEncode(data))]).toEqual([...data]);
  });
});

describe("byte shuffle", () => {
  it("round-trips multi-byte arrays", () => {
    const data = Int32Array.from([1, -2, 0x01020304, -0x7fffffff, 0]);
    expect([...unshuffleBytes(shuffleBytes(data), Int32Array, data.length)]).toEqual([...data]);
  });

  it("groups bytes by significance", () => {
    expect([...shuffleBytes(Uint16Array.from([0x0102, 0x0304]))]).toEqual([0x02, 0x04, 0x01, 0x03]);
  });
});

describe("container", () => {
  const arrays = () => ({
    x: { data: random(Int16Array, 1001, -32768, 32767), delta: true, shuffle: true },
    present: { data: random(Uint8Array, 13, 0, 1) },
    gap: { data: random(Uint16Array, 999, 0, 65535), delta: true },
    t: { data: random(Uint32Array, 7, 0, 4294967295), delta: true, shuffle: true },
    plain: { data: random(Int32Array, 5, -1e9, 1e9), shuffle: true },
    tiny: { data: random(Int8Array, 3, -128, 127) },
    f: { data: Float32Array.from([1.5, -2.25, 1e9]) },
  });

  it("round-trips every array exactly, with meta", () => {
    const input = arrays();
    const meta = { ticks: 1001, drivers: [1, 44], nested: { a: "b" } };
    const decoded = decodeContainer(encodeContainer(meta, input));
    expect(decoded.v).toBe(FORMAT_VERSION);
    expect(decoded.meta).toEqual(meta);
    for (const [name, { data }] of Object.entries(input)) {
      expect(decoded.arrays[name].constructor).toBe(data.constructor);
      expect([...decoded.arrays[name]]).toEqual([...data]);
    }
  });

  it("decodes from an unaligned view", () => {
    const input = arrays();
    const bytes = encodeContainer({}, input);
    const padded = new Uint8Array(bytes.length + 3);
    padded.set(bytes, 3);
    const decoded = decodeContainer(padded.subarray(3));
    expect([...decoded.arrays.x]).toEqual([...input.x.data]);
    expect([...decoded.arrays.t]).toEqual([...input.t.data]);
  });

  it("accepts an ArrayBuffer", () => {
    const bytes = encodeContainer({ ok: true }, { a: { data: Uint8Array.from([1, 2, 3]) } });
    const copy = bytes.slice().buffer;
    expect(decodeContainer(copy).meta).toEqual({ ok: true });
  });

  it("rejects other files and other versions", () => {
    expect(() => decodeContainer(new Uint8Array(16))).toThrow(/Not a replay file/);
    const bytes = encodeContainer({}, {});
    const view = new DataView(bytes.buffer);
    const headerLength = view.getUint32(4, true);
    const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)));
    const other = new TextEncoder().encode(JSON.stringify({ ...header, v: FORMAT_VERSION + 1 }).padEnd(headerLength));
    bytes.set(other.subarray(0, headerLength), 8);
    expect(() => decodeContainer(bytes)).toThrow(/Unsupported replay format/);
  });

  it("refuses delta on floats", () => {
    expect(() => encodeContainer({}, { f: { data: new Float32Array(2), delta: true } })).toThrow(/integer/);
  });
});
