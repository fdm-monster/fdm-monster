import { decodeQOI } from "@/utils/bgcode/qoi-decoder";

function qoiFile(width: number, height: number, body: number[]) {
  const header = Buffer.alloc(14);
  header.write("qoif", 0, "ascii");
  header.writeUInt32BE(width, 4);
  header.writeUInt32BE(height, 8);
  header.writeUInt8(4, 12);
  header.writeUInt8(0, 13);
  return Buffer.concat([header, Buffer.from(body), Buffer.from([0, 0, 0, 0, 0, 0, 0, 1])]);
}

describe("decodeQOI", () => {
  it("decodes a valid image", () => {
    // 1x2 image: one QOI_OP_RGBA pixel, then a QOI_OP_RUN of 1 (the same pixel again)
    const decoded = decodeQOI(qoiFile(1, 2, [0xff, 1, 2, 3, 255, 0xc0]));
    expect(decoded.width).toBe(1);
    expect(decoded.height).toBe(2);
    expect([...decoded.data]).toEqual([1, 2, 3, 255, 1, 2, 3, 255]);
  });

  it("rejects a header claiming far more pixels than the data can encode, before allocating", () => {
    const file = qoiFile(100, 100, [0xff, 1, 2, 3, 255]);
    const allocSpy = vi.spyOn(Buffer, "alloc");
    try {
      expect(() => decodeQOI(file)).toThrow(/Invalid QOI file/);
      expect(allocSpy).not.toHaveBeenCalledWith(100 * 100 * 4);
    } finally {
      allocSpy.mockRestore();
    }
  });

  it.each([
    [0, 1],
    [1, 0],
    [4097, 1],
    [2048, 2049],
    [30000, 30000],
  ])("rejects dimensions %ix%i beyond the thumbnail limits", (width, height) => {
    expect(() => decodeQOI(qoiFile(width, height, []))).toThrow(/dimensions exceed limits/);
  });

  it("accepts an image at the pixel limit", () => {
    const pixels = 2048 * 2048;
    const runs = Array(Math.floor(pixels / 62)).fill(0xfd);
    runs.push(0xc0 + (pixels % 62) - 1);
    expect(decodeQOI(qoiFile(2048, 2048, runs)).data.length).toBe(pixels * 4);
  });
});
