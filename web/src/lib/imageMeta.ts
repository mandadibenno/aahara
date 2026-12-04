// Removes hidden metadata (EXIF with GPS location, XMP, IPTC, text comments) from JPEG, PNG and WebP
// files without re-encoding, so the picture itself is byte-for-byte unchanged. Used when a photo
// can't be re-encoded in the browser, and for medical report images, whose quality must not drop.
// The format is read from the file's bytes, never trusted from its name or MIME type.

export type ImageFormat = "jpeg" | "png" | "webp";

export function sniffImage(b: Uint8Array): ImageFormat | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length > 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP") return "webp";
  return null;
}

/** Returns the image without metadata, or null if the file isn't a well-formed JPEG, PNG or WebP. */
export function stripImageMetadata(b: Uint8Array): Uint8Array | null {
  switch (sniffImage(b)) {
    case "jpeg": return stripJpeg(b);
    case "png": return stripPng(b);
    case "webp": return stripWebp(b);
    default: return null;
  }
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// JPEG: drop APP1 (EXIF, XMP), APP13 (IPTC/Photoshop) and COM segments. Keep APP0 (JFIF), APP2 (colour
// profile), APP14 (Adobe colour transform) and everything the decoder needs. Image data after SOS is copied.
function stripJpeg(b: Uint8Array): Uint8Array | null {
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; } // fill byte
    if (marker === 0xd9) { keep.push(b.subarray(i, i + 2)); return join(keep); } // EOI
    if (marker >= 0xd0 && marker <= 0xd7) { keep.push(b.subarray(i, i + 2)); i += 2; continue; }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return null;
    if (marker === 0xda) { keep.push(b.subarray(i)); return join(keep); } // SOS: the rest is image data
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
    if (!drop) keep.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return null;
}

// PNG: drop text, EXIF and timestamp chunks; everything else (pixels, palette, colour space) is kept.
const PNG_DROP = new Set(["eXIf", "tEXt", "zTXt", "iTXt", "tIME"]);
function stripPng(b: Uint8Array): Uint8Array | null {
  const keep: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + len;
    if (end > b.length) return null;
    if (!PNG_DROP.has(type)) keep.push(b.subarray(i, end));
    i = end;
    if (type === "IEND") return join(keep);
  }
  return null;
}

// WebP: drop the EXIF and XMP chunks, clear their flags in VP8X, and fix the RIFF size.
function stripWebp(b: Uint8Array): Uint8Array | null {
  const keep: Uint8Array[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, 4);
    const len = b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | ((b[i + 7] << 24) >>> 0);
    const end = i + 8 + len + (len & 1);
    if (i + 8 + len > b.length) return null;
    if (type !== "EXIF" && type !== "XMP ") {
      const chunk = b.slice(i, Math.min(end, b.length));
      if (type === "VP8X") chunk[8] &= ~(0x08 | 0x04);
      keep.push(chunk);
    }
    i = end;
  }
  const body = join(keep);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12));
  out.set(body, 12);
  const size = out.length - 8;
  out[4] = size & 0xff; out[5] = (size >> 8) & 0xff; out[6] = (size >> 16) & 0xff; out[7] = (size >>> 24) & 0xff;
  return out;
}
