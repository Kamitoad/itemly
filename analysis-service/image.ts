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

export async function validateImage(bytes: Buffer, type: string) {
  const png = type === "image/png";
  if (bytes.length > maxBytes || bytes.length < 4) return false;
  // Reject other loaders before invoking native decoding.
  if (png ? !stillPng(bytes)
          : type !== "image/jpeg" || bytes.readUInt16BE(0) !== 0xffd8 ||
            bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;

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
