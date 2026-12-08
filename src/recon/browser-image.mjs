// Native browser PNG decoding via Image + canvas (no libraries).
export function fileToDataURL(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(Error('Could not read the PNG file.'));
    r.readAsDataURL(file);
  });
}

export function decodeImageSource(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth, height = img.naturalHeight;
      if (!width || !height) return reject(Error('PNG has no dimensions.'));
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const image = ctx.getImageData(0, 0, width, height);
      resolve({ width, height, data: new Uint8ClampedArray(image.data) });
    };
    img.onerror = () => reject(Error('The file is not a decodable PNG.'));
    img.src = src;
  });
}

export async function decodeImageFile(file) {
  const url = URL.createObjectURL(file);
  try { return await decodeImageSource(url); } finally { URL.revokeObjectURL(url); }
}

export async function fetchBundledPNG(url) {
  const res = await fetch(url);
  if (!res.ok) throw Error('Bundled sample PNG unavailable.');
  const blob = await res.blob();
  const file = new File([blob], 'sample-64.png', { type: 'image/png' });
  const rgba = await decodeImageFile(file);
  const pngDataUrl = await fileToDataURL(file);
  return { width: rgba.width, height: rgba.height, rgba, pngDataUrl, name: file.name };
}
