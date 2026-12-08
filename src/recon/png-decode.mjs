// Minimal native PNG decoder (RGBA output). Uses DecompressionStream (Node 22 / browsers).
// Supports 8-bit grayscale/RGB/gray+alpha/RGBA and palette PNGs (1/2/4/8-bit), Adam7 interlace.
const SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

async function inflateZlib(bytes) {
  // PNG IDAT is a zlib stream (RFC1950); DecompressionStream('deflate') expects that wrapper.
  const ds = new DecompressionStream('deflate');
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(a, b, c) {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function unfilter(raw, width, height, channels, bitsPerPixel) {
  const bpp = Math.max(1, Math.ceil(channels * bitsPerPixel / 8));
  const stride = Math.ceil(width * channels * bitsPerPixel / 8);
  const out = new Uint8Array(stride * height);
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const cur = raw[src++];
      const left = x >= bpp ? out[rowStart + x - bpp] : 0;
      const up = y > 0 ? out[rowStart - stride + x] : 0;
      const upLeft = y > 0 && x >= bpp ? out[rowStart - stride + x - bpp] : 0;
      let v;
      switch (filter) {
        case 0: v = cur; break;
        case 1: v = cur + left; break;
        case 2: v = cur + up; break;
        case 3: v = cur + ((left + up) >> 1); break;
        case 4: v = cur + paeth(left, up, upLeft); break;
        default: throw Error('Unsupported PNG filter.');
      }
      out[rowStart + x] = v & 255;
    }
  }
  return out;
}

function expandPixels(filtered, w, h, colorType, bitDepth, palette, trns) {
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  const rgba = new Uint8ClampedArray(w * h * 4);
  const set = (i, r, g, b, a) => { rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = a; };
  if (colorType === 3) {
    const samples = w * h;
    for (let i = 0; i < samples; i++) {
      let idx;
      if (bitDepth === 8) idx = filtered[i];
      else if (bitDepth === 4) idx = (filtered[i >> 1] >> (i & 1 ? 0 : 4)) & 15;
      else if (bitDepth === 2) idx = (filtered[i >> 2] >> (6 - (i & 3) * 2)) & 3;
      else idx = (filtered[i >> 3] >> (7 - (i & 7))) & 1;
      const [r, g, b] = palette[idx];
      const a = trns?.[idx] ?? 255;
      set(i, r, g, b, a);
    }
    return rgba;
  }
  if (bitDepth === 8) {
    for (let i = 0; i < w * h; i++) {
      const o = i * channels;
      if (colorType === 0) set(i, filtered[o], filtered[o], filtered[o], 255);
      else if (colorType === 2) set(i, filtered[o], filtered[o + 1], filtered[o + 2], 255);
      else if (colorType === 4) set(i, filtered[o], filtered[o], filtered[o], filtered[o + 1]);
      else set(i, filtered[o], filtered[o + 1], filtered[o + 2], filtered[o + 3]);
    }
    return rgba;
  }
  // Sub-byte grayscale (bitDepth 1/2/4), no alpha.
  const levels = [0, 255];
  const max = (1 << bitDepth) - 1;
  for (let i = 0; i < w * h; i++) {
    const shift = 8 - bitDepth * (i % Math.floor(8 / bitDepth) + 1);
    const v = (filtered[(i * bitDepth) >> 3] >> shift) & max;
    const g = Math.round(v * 255 / max);
    set(i, g, g, g, 255);
  }
  return rgba;
}

// Adam7 pass geometry: [startX, startY, deltaX, deltaY] per pass (8 passes? 7).
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

export async function decodePNG(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 8 || SIG.some((v, i) => bytes[i] !== v)) throw Error('Not a PNG file.');
  let p = 8, width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0;
  const idat = [];
  let palette = null, trns = null;
  while (p + 8 <= bytes.length) {
    const len = (bytes[p] << 24 | bytes[p + 1] << 16 | bytes[p + 2] << 8 | bytes[p + 3]) >>> 0;
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    const data = bytes.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = dv.getUint32(0); height = dv.getUint32(4);
      bitDepth = data[8]; colorType = data[9]; interlace = data[12];
      if (width === 0 || height === 0 || width > 4096 || height > 4096) throw Error('PNG dimensions out of range.');
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'PLTE') {
      palette = [];
      for (let i = 0; i + 2 < data.length; i += 3) palette.push([data[i], data[i + 1], data[i + 2]]);
    } else if (type === 'tRNS') trns = Array.from(data);
    p += 12 + len;
    if (type === 'IEND') break;
  }
  if (!idat.length) throw Error('PNG has no image data.');
  const compressed = concat(idat);
  const raw = await inflateZlib(compressed);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw Error(`Unsupported PNG color type ${colorType}.`);
  if (interlace === 0) {
    const filtered = unfilter(raw, width, height, channels, bitDepth);
    const data = expandPixels(filtered, width, height, colorType, bitDepth, palette, trns);
    return { width, height, data };
  }
  // Adam7: the inflated stream concatenates, per pass, rows prefixed by filter bytes.
  const out = new Uint8ClampedArray(width * height * 4);
  let rawOffset = 0;
  for (const [sx, sy, dx, dy] of ADAM7) {
    const pw = Math.max(0, Math.ceil((width - sx) / dx));
    const ph = Math.max(0, Math.ceil((height - sy) / dy));
    if (!pw || !ph) continue;
    const stride = Math.ceil(pw * channels * bitDepth / 8);
    const passLen = ph * (1 + stride);
    const passRaw = raw.subarray(rawOffset, rawOffset + passLen);
    rawOffset += passLen;
    const passPixels = expandPixels(unfilter(passRaw, pw, ph, channels, bitDepth), pw, ph, colorType, bitDepth, palette, trns);
    for (let py = 0; py < ph; py++) for (let px = 0; px < pw; px++) {
      const sxX = sx + px * dx, syY = sy + py * dy;
      out.set(passPixels.subarray((py * pw + px) * 4, (py * pw + px) * 4 + 4), (syY * width + sxX) * 4);
    }
  }
  return { width, height, data: out };
}

function concat(parts) {
  const n = parts.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
