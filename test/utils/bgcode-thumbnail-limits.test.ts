import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { BgCodeCompression } from "@/utils/bgcode/bgcode.types";
import { decompressBlock } from "@/utils/bgcode/bgcode.utils";
import { BGCodeParser } from "@/utils/parsers/bgcode.parser";

function heatshrinkLiterals(value: string): Buffer {
  const bits = [...Buffer.from(value)].map((byte) => `1${byte.toString(2).padStart(8, "0")}`).join("");
  return Buffer.from(
    bits
      .padEnd(Math.ceil(bits.length / 8) * 8, "0")
      .match(/.{8}/g)!
      .map((byte) => parseInt(byte, 2)),
  );
}

describe("BGCode thumbnail limits", () => {
  it("limits deflate output while allowing data at the limit", () => {
    const compressed = deflateSync(Buffer.from("abc"));
    expect(decompressBlock(BgCodeCompression.Deflate, compressed, 3).toString()).toBe("abc");
    expect(() => decompressBlock(BgCodeCompression.Deflate, compressed, 2)).toThrow();
    expect(decompressBlock(BgCodeCompression.Deflate, compressed).toString()).toBe("abc");
  });

  it.each([BgCodeCompression.Heatshrink_11_4, BgCodeCompression.Heatshrink_12_4])(
    "limits heatshrink output for compression %i",
    (compression) => {
      const data = "a".repeat(4097);
      const compressed = heatshrinkLiterals(data);
      expect(decompressBlock(compression, compressed, data.length).toString()).toBe(data);
      expect(() => decompressBlock(compression, compressed, data.length - 1)).toThrow(/size limit/);
      expect(decompressBlock(compression, compressed).toString()).toBe(data);
    },
  );

  it("limits uncompressed data", () => {
    expect(decompressBlock(BgCodeCompression.None, Buffer.from("abc"), 3).toString()).toBe("abc");
    expect(() => decompressBlock(BgCodeCompression.None, Buffer.from("abc"), 2)).toThrow(/size limit/);
  });

  it("rejects a zero limit instead of treating it as unlimited", () => {
    expect(() => decompressBlock(BgCodeCompression.Heatshrink_11_4, heatshrinkLiterals("a"), 0)).toThrow(/positive/);
  });

  it.each([
    [BgCodeCompression.None, 32 * 1024 * 1024 + 1, 0],
    [BgCodeCompression.Deflate, 1, 32 * 1024 * 1024 + 1],
  ])(
    "rejects oversized thumbnail blocks before reading their data",
    async (compression, uncompressedSize, compressedSize) => {
      const dir = await mkdtemp(path.join(tmpdir(), "fdmm-bgcode-"));
      try {
        const fileHeader = Buffer.alloc(10);
        fileHeader.write("GCDE");
        fileHeader.writeUInt32LE(1, 4);
        const metadata = Buffer.alloc(11);
        metadata.writeUInt16LE(3, 0);
        metadata.writeUInt32LE(1, 4);
        const thumbnail = Buffer.alloc(compression === BgCodeCompression.None ? 14 : 18);
        thumbnail.writeUInt16LE(5, 0);
        thumbnail.writeUInt16LE(compression, 2);
        thumbnail.writeUInt32LE(uncompressedSize, 4);
        if (compression !== BgCodeCompression.None) thumbnail.writeUInt32LE(compressedSize, 8);
        const file = path.join(dir, "oversized.bgcode");
        await writeFile(file, Buffer.concat([fileHeader, metadata, thumbnail]));

        await expect(new BGCodeParser().parse(file)).rejects.toThrow(/thumbnail exceeds size limit/);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
