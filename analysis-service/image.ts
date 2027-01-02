import sharp from "sharp";

// The decoder is confined to the standalone service process. Do not cache
// native operations that may retain receipt pixels after request cleanup.
sharp.cache(false);

export const maxBytes = 5 * 1024 * 1024;
// Simulation limits, not a token bound. Requalify against the selected model.
const maxPixels = 8_000_000;
const maxEdge = 8192;

// Inspect chunk boundaries, not arbitrary compressed bytes. For the prepared
// PNG profile discard text/EXIF, colour profiles and animation at the source.
function stillPng(bytes: Buffer) {
  if (!bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return false;
  const allowed = new Set(["IHDR", "PLTE", "IDAT", "tRNS", "sRGB", "gAMA", "cHRM", "pHYs"]);
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const size = bytes.readUInt32BE(offset);
    const name = bytes.toString("latin1", offset + 4, offset + 8);
    offset += size + 12;
    if (name === "IEND") return size === 0 && offset === bytes.length;
    if (!allowed.has(name)) return false;
  }
  return false;
}

// Prepared JPEG profile (ITU-T T.81, Annex B). A decoder can stop at the
// first EOI even though the signed upload contains more bytes. Walk segment
// boundaries without changing the image that was previewed and signed.
function stillJpeg(bytes: Buffer) {
  if (bytes.readUInt16BE(0) !== 0xffd8) return false;
  let offset = 2;
  let frame = false;
  let scanning = false;
  while (offset < bytes.length) {
    if (scanning) {
      offset = bytes.indexOf(0xff, offset);
      if (offset < 0) return false;
    }
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++; // Marker fill bytes.
    const marker = bytes[offset++];
    // Escaped FF and restart markers belong to the compressed scan.
    if (scanning && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
    if (marker === 0xd9) return scanning && offset === bytes.length;
    scanning = false;

    if (offset + 2 > bytes.length) return false;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    switch (marker) {
      case 0xe0: // Optional leading JFIF header without thumbnail.
        if (offset !== 4 || length !== 16 || bytes.toString("latin1", offset + 2, offset + 7) !== "JFIF\0" ||
            bytes.readUInt16BE(offset + 14) !== 0) return false;
        break;
      case 0xc0: // Baseline or progressive Huffman frame.
      case 0xc2:
        if (frame || length < 11 || length !== 8 + 3 * bytes[offset + 7]) return false;
        frame = true;
        break;
      case 0xda: // A progressive image has multiple scans in one frame.
        if (!frame || length < 8 || length !== 6 + 2 * bytes[offset + 2]) return false;
        scanning = true;
        break;
      case 0xdd: // Restart interval.
        if (length !== 4) return false;
        break;
      case 0xdb: // Quantization and Huffman tables are decoded by sharp.
      case 0xc4:
        break;
      default: // No comments, other application segments or nested images.
        return false;
    }
    offset += length;
  }
  return false;
}

export async function validateImage(bytes: Buffer, type: string) {
  const png = type === "image/png";
  if (bytes.length > maxBytes || bytes.length < 4) return false;
  // Reject other loaders before invoking native decoding.
  if (png ? !stillPng(bytes) : type !== "image/jpeg" || !stillJpeg(bytes)) return false;

  const decoder = sharp(bytes, { limitInputPixels: maxPixels, failOn: "warning" });
  try {
    const m = await decoder.metadata();
    if (m.format !== (png ? "png" : "jpeg") || (m.pages ?? 1) !== 1 ||
        m.width > maxEdge || m.height > maxEdge || m.width * m.height > maxPixels ||
        m.exif || m.xmp || m.iptc || m.icc || m.comments?.length) return false;
    // A plausible header alone does not prove that the image decodes.
    const pixels = await decoder.timeout({ seconds: 3 }).greyscale().raw().toBuffer();
    pixels.fill(0);
    return true;
  } catch {
    return false;
  } finally {
    decoder.destroy();
  }
}
