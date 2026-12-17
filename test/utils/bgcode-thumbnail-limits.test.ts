import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { BgCodeCompression } from "@/utils/bgcode/bgcode.types";
import { decompressBlock, getBlockData, parseBlockHeader } from "@/utils/bgcode/bgcode.utils";
import { BGCodeParser } from "@/utils/parsers/bgcode.parser";
import { LoggerService } from "@/handlers/logger";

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

  it("skips a malformed thumbnail and continues with later thumbnails and metadata", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "fdmm-bgcode-"));
    const logger = new LoggerService("BGCodeParserTest");
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});

    try {
      const fileHeader = Buffer.alloc(10);
      fileHeader.write("GCDE");
      fileHeader.writeUInt32LE(1, 4);

      const metadataText = Buffer.from("producer = TestSlicer\n");
      const metadata = Buffer.alloc(10 + metadataText.length);
      metadata.writeUInt16LE(3, 0);
      metadata.writeUInt32LE(metadataText.length, 4);
      metadataText.copy(metadata, 10);

      const thumbnail = (format: number, data: Buffer) => {
        const block = Buffer.alloc(14 + data.length);
        block.writeUInt16LE(5, 0);
        block.writeUInt32LE(data.length, 4);
        block.writeUInt16LE(format, 8);
        block.writeUInt16LE(1, 10);
        block.writeUInt16LE(1, 12);
        data.copy(block, 14);
        return block;
      };
      const png = Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
        "base64",
      );
      const file = path.join(dir, "thumbnails.bgcode");
      await writeFile(
        file,
        Buffer.concat([fileHeader, metadata, thumbnail(2, Buffer.from("invalid")), thumbnail(0, png)]),
      );

      const result = await new BGCodeParser(logger).parse(file);

      expect(result.normalized.producer).toBe("TestSlicer");
      expect(result.raw._thumbnails).toHaveLength(1);
      expect(result.raw._thumbnails?.[0].format).toBe("png");
      expect(Buffer.from(result.raw._thumbnails![0].data!, "base64")).toEqual(png);
      expect(warn).toHaveBeenCalledOnce();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Invalid QOI"));
    } finally {
      warn.mockRestore();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it.each([BgCodeCompression.None, BgCodeCompression.Deflate])(
    "reads only the payload and locates the checksum for compression %i",
    async (compression) => {
      const dir = await mkdtemp(path.join(tmpdir(), "fdmm-bgcode-"));
      try {
        const plain = Buffer.from("thumbnail");
        const payload = compression === BgCodeCompression.None ? plain : deflateSync(plain);
        const header = Buffer.alloc(compression === BgCodeCompression.None ? 8 : 12);
        header.writeUInt16LE(5, 0);
        header.writeUInt16LE(compression, 2);
        header.writeUInt32LE(plain.length, 4);
        if (compression !== BgCodeCompression.None) header.writeUInt32LE(payload.length, 8);
        const parameters = Buffer.alloc(6);
        const checksum = Buffer.from([1, 2, 3, 4]);
        // [header][parameters][payload][checksum][next block]
        //                     ^         ^
        //                 dataOffset  checksumOffset
        // Previously the read included the header length, spilling past the payload.
        const fileData = Buffer.concat([header, parameters, payload, checksum, Buffer.from("next block")]);
        const file = path.join(dir, "block.bgcode");
        await writeFile(file, fileData);

        const handle = await open(file, "r");
        try {
          const block = await parseBlockHeader(handle, fileData.length, 0, 1);
          expect(block.dataSize).toBe(payload.length);
          expect(block.checksumOffset).toBe(header.length + parameters.length + payload.length);
          expect(await getBlockData(handle, block)).toEqual(payload);
        } finally {
          await handle.close();
        }
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it.each([
    [BgCodeCompression.None, 32 * 1024 * 1024 + 1, 0],
    [BgCodeCompression.Deflate, 1, 32 * 1024 * 1024 + 1],
  ])(
    "rejects oversized thumbnail blocks before reading their data",
    async (compression, uncompressedSize, compressedSize) => {
      const dir = await mkdtemp(path.join(tmpdir(), "fdmm-bgcode-"));
      const logger = new LoggerService("BGCodeParserTest");
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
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

        const result = await new BGCodeParser(logger).parse(file);
        expect(result.raw._thumbnails).toEqual([]);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("BGCode thumbnail exceeds size limit"));
      } finally {
        warn.mockRestore();
        await rm(dir, { recursive: true, force: true });
      }
    },
  );
});
