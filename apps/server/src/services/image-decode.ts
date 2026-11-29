import jpeg from 'jpeg-js';
import pngjs from 'pngjs';

export interface RgbaImage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

const MAX_PIXELS = 40_000_000;

/**
 * Decodes a PNG or JPEG file into RGBA pixels, scaled down (area average) so the longest side is
 * at most `maxSide`. Other formats are rejected; the caller reports a readable error.
 */
export function decodeImage(bytes: Uint8Array, maxSide = 1600): RgbaImage {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let image: RgbaImage;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const png = pngjs.PNG.sync.read(buffer);
    image = { width: png.width, height: png.height, rgba: new Uint8Array(png.data) };
  } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    const decoded = jpeg.decode(buffer, {
      useTArray: true,
      formatAsRGBA: true,
      maxResolutionInMP: MAX_PIXELS / 1_000_000,
      maxMemoryUsageInMB: 512,
    });
    image = { width: decoded.width, height: decoded.height, rgba: decoded.data };
  } else {
    throw new Error('Only PNG and JPEG images can be engraved. Export the logo as PNG.');
  }
  if (image.width * image.height > MAX_PIXELS) throw new Error('The image is too large');
  return downscale(image, maxSide);
}

function downscale(image: RgbaImage, maxSide: number): RgbaImage {
  const scale = maxSide / Math.max(image.width, image.height);
  if (scale >= 1) return image;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor((y * image.height) / height);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * image.height) / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor((x * image.width) / width);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * image.width) / width));
      const sum = [0, 0, 0, 0];
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const p = (sy * image.width + sx) * 4;
          for (let c = 0; c < 4; c++) sum[c]! += image.rgba[p + c]!;
        }
      }
      const n = (y1 - y0) * (x1 - x0);
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = Math.round(sum[c]! / n);
    }
  }
  return { width, height, rgba: out };
}
