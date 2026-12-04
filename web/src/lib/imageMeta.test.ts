import { describe, expect, it } from "vitest";
import { sniffImage, stripImageMetadata } from "./imageMeta.ts";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const text = (b: Uint8Array) => String.fromCharCode(...b);
const seg = (marker: number, payload: string) => [0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 0xff, ...[...payload].map((c) => c.charCodeAt(0))];

describe("image metadata removal", () => {
  it("drops EXIF, XMP and comments from a JPEG but keeps the image segments", () => {
    const jpeg = bytes([0xff, 0xd8], seg(0xe0, "JFIF\0"), seg(0xe1, "Exif\0\0GPS 17.38N 78.48E"), seg(0xfe, "taken at home"),
      seg(0xdb, "QT"), seg(0xc0, "FRAME"), [0xff, 0xda, 0, 4, 1, 2], "PIXELS", [0xff, 0xd9]);
    const out = stripImageMetadata(jpeg)!;
    expect(text(out)).not.toMatch(/GPS|Exif|taken at home/);
    expect(text(out)).toMatch(/JFIF/);
    expect(text(out)).toMatch(/QT.*FRAME.*PIXELS/s);
    expect(sniffImage(out)).toBe("jpeg");
  });

  it("drops text and EXIF chunks from a PNG", () => {
    const chunk = (type: string, data: string) => [0, 0, 0, data.length, ...[...type + data].map((c) => c.charCodeAt(0)), 1, 2, 3, 4];
    const png = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], chunk("IHDR", "hdr"), chunk("tEXt", "GPS here"), chunk("eXIf", "loc"), chunk("IDAT", "px"), chunk("IEND", ""));
    const out = stripImageMetadata(png)!;
    expect(text(out)).not.toMatch(/GPS|eXIf|tEXt/);
    expect(text(out)).toMatch(/IHDR.*IDAT.*IEND/s);
  });

  it("drops EXIF and XMP from a WebP, clears their flags and fixes the size", () => {
    const chunk = (type: string, data: number[]) => [...[...type].map((c) => c.charCodeAt(0)), data.length, 0, 0, 0, ...data, ...(data.length & 1 ? [0] : [])];
    const body = [...chunk("VP8X", [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), ...chunk("VP8 ", [9, 9]), ...chunk("EXIF", [...bytes("GPS 1")]), ...chunk("XMP ", [1, 2])];
    const webp = bytes("RIFF", [0, 0, 0, 0], "WEBP", body);
    const out = stripImageMetadata(webp)!;
    expect(text(out)).not.toMatch(/GPS|EXIF|XMP/);
    expect(out[12 + 8] & 0x0c).toBe(0);
    expect(out[4] | (out[5] << 8)).toBe(out.length - 8);
  });

  it("refuses anything it can't parse", () => {
    expect(stripImageMetadata(bytes("....ftypheic"))).toBeNull();
    expect(stripImageMetadata(bytes([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff]))).toBeNull();
  });
});
