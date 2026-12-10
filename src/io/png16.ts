const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_DECODE_EDGE = 4096;

/** Identify grayscale 16-bit PNG from its IHDR without decoding other images. */
export function isGrayscalePNG16(header: Uint8Array): boolean {
  return header.length >= 29 && SIGNATURE.every((v, i) => header[i] === v)
    && String.fromCharCode(...header.subarray(12, 16)) === 'IHDR'
    && header[24] === 16 && header[25] === 0;
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode non-interlaced grayscale PNG as linear scalar samples, without browser color conversion.
 * Bound the inflated stream before allocating or copying any decoded pixels.
 */
export async function decodePNG16(bytes: Uint8Array): Promise<{ width: number; height: number; data: Float32Array }> {
  if (!isGrayscalePNG16(bytes)) throw new Error('Expected a 16-bit grayscale PNG.');
  if (typeof DecompressionStream === 'undefined') throw new Error('16-bit PNG import requires DecompressionStream support.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width > MAX_DECODE_EDGE || height > MAX_DECODE_EDGE) throw new Error('16-bit PNG dimensions must be between 1 and 4096 pixels.');
  if (bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) throw new Error('Use a non-interlaced 16-bit grayscale PNG.');
  const idat: Uint8Array<ArrayBuffer>[] = [];
  let ended = false, closedData = false, sawHeader = false;
  for (let offset = 8; offset < bytes.length;) {
    if (bytes.length - offset < 12) throw new Error('Truncated PNG chunk.');
    const length = view.getUint32(offset);
    if (length > bytes.length - offset - 12) throw new Error('Truncated PNG chunk.');
    const kind = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const start = offset + 8, end = start + length;
    if (crc32(bytes.subarray(offset + 4, end)) !== view.getUint32(end)) throw new Error('PNG chunk checksum is invalid.');
    if (!sawHeader && kind !== 'IHDR') throw new Error('PNG is missing its header.');
    if (kind === 'IHDR') {
      if (sawHeader || length !== 13) throw new Error('Invalid PNG header.');
      sawHeader = true;
    } else if (kind === 'IDAT') {
      if (closedData) throw new Error('PNG data chunks must be consecutive.');
      idat.push(new Uint8Array(bytes.subarray(start, end)));
    } else if (kind === 'IEND') {
      if (length !== 0 || end + 4 !== bytes.length) throw new Error('Invalid PNG end chunk.');
      ended = true; break;
    } else {
      if (idat.length) closedData = true;
      // Ancillary chunks (including gamma and transparency) do not alter scalar samples.
      if ((bytes[offset + 4] & 32) === 0 && kind !== 'PLTE') throw new Error('Unsupported critical PNG chunk.');
    }
    offset = end + 4;
  }
  if (!ended || !idat.length) throw new Error('PNG is missing image data or its end chunk.');
  const stride = width * 2, raw = new Uint8Array((stride + 1) * height);
  const reader = new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > raw.length - size) throw new Error('PNG inflated data exceeds its declared dimensions.');
      raw.set(value, size); size += value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  if (size !== raw.length) throw new Error('PNG inflated data has the wrong length.');
  let previous = new Uint8Array(stride), current = new Uint8Array(stride);
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1), filter = raw[start];
    if (filter > 4) throw new Error('Unsupported PNG row filter.');
    for (let x = 0; x < stride; x++) {
      const a = x >= 2 ? current[x - 2] : 0, b = previous[x], c = x >= 2 ? previous[x - 2] : 0;
      const predictor = filter === 1 ? a : filter === 2 ? b : filter === 3 ? Math.floor((a + b) / 2) : filter === 4 ? paeth(a, b, c) : 0;
      current[x] = (raw[start + 1 + x] + predictor) & 255;
    }
    for (let x = 0; x < width; x++) data[y * width + x] = ((current[x * 2] << 8) | current[x * 2 + 1]) / 65535;
    [previous, current] = [current, previous];
  }
  return { width, height, data };
}
