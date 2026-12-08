#!/usr/bin/env python3
"""Render exported recon SVGs with real Chromium and compute the spec RMS vs the source PNG."""
import base64, sys, json, io
from pathlib import Path
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

svg_paths = sys.argv[1:-1]
png_path = sys.argv[-1]

im = Image.open(png_path).convert('RGBA')
W, H = im.size
src = np.asarray(im).astype(np.uint8).tobytes()
src_b64 = base64.b64encode(src).decode()

MEASURE_JS = r"""
async ({svgText, srcB64, W, H}) => {
  const src = new Uint8ClampedArray(Uint8Array.from(atob(srcB64), c => c.charCodeAt(0)));
  const blob = new Blob([svgText], {type:'image/svg+xml;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const img = new Image();
  await new Promise((res, rej) => { img.onload=res; img.onerror=()=>rej(new Error('svg img load fail')); img.src=url; });
  const canvas = document.createElement('canvas'); canvas.width=W; canvas.height=H;
  const ctx = canvas.getContext('2d', {willReadFrequently:true});
  ctx.clearRect(0,0,W,H); ctx.drawImage(img,0,0,W,H);
  const dst = new Uint8ClampedArray(ctx.getImageData(0,0,W,H).data);
  URL.revokeObjectURL(url);
  const lin = c => { const s=c/255; return s<=0.04045 ? s/12.92 : Math.pow((s+0.055)/1.055, 2.4); };
  let sum=0; const n=W*H;
  for(let i=0;i<n;i++){
    const sa=src[i*4+3]/255, da=dst[i*4+3]/255;
    sum += (sa-da)**2;
    for(let c=0;c<3;c++){ const sv=lin(src[i*4+c])*sa, dv=lin(dst[i*4+c])*da; sum+=(sv-dv)**2; }
  }
  const rms = Math.sqrt(sum/(4*n));
  // also raw RGBA diff stats
  let maxA=0, holeAlpha=dst[18*W+18*4+3];
  return {rms, holeAlpha, dstB64: btoa(String.fromCharCode(...dst))};
}
"""

with sync_playwright() as p:
    browser = p.chromium.launch(args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 500, 'height': 500})
    page.goto('about:blank')
    for sp in svg_paths:
        svg_text = Path(sp).read_text(encoding='utf-8')
        out = page.evaluate(MEASURE_JS, {'svgText': svg_text, 'srcB64': src_b64, 'W': W, 'H': H})
        dst = base64.b64decode(out.pop('dstB64'))
        Path(sp + '.chromium.rgba').write_bytes(dst)
        # save enlarged render for visual inspection
        rim = Image.frombytes('RGBA', (W, H), dst)
        rim.resize((W*8, H*8), Image.NEAREST).save(sp + '.chromium_x8.png')
        print(json.dumps({'svg': sp, 'rms_real_chromium': round(out['rms'], 6), 'pixel(18,18)_alpha': out['holeAlpha']}))
    browser.close()
