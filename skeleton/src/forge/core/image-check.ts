/**
 * Local sanity check for generated images. The open-source path has no vision
 * model, so this cannot judge style or clarity; it only catches broken output
 * (not an image, tiny, or blank). Style fit comes from the prompt and from the
 * human looking at the result.
 */
export const MIN_IMAGE_SIDE = 512;
/** Compressed bytes per pixel. A flat or near-blank PNG is far below this. */
export const MIN_BYTES_PER_PIXEL = 0.05;

export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: dv.getUint32(16), height: dv.getUint32(20) };
}

export function checkImageBytes(bytes: Uint8Array): { passed: boolean; reason: string } {
  const size = pngSize(bytes);
  if (!size) return { passed: false, reason: "not a PNG image" };
  if (Math.min(size.width, size.height) < MIN_IMAGE_SIDE) return { passed: false, reason: `image too small (${size.width}x${size.height})` };
  const bpp = bytes.length / (size.width * size.height);
  if (bpp < MIN_BYTES_PER_PIXEL) return { passed: false, reason: "image looks blank or flat" };
  return { passed: true, reason: "ok" };
}
