#!/usr/bin/env python3
"""Decode the supplied data-URL PNG and report pixel structure for reconstruction design."""
import base64, sys, json
from PIL import Image

dataurl_path = sys.argv[1]
out_png = sys.argv[2]
raw = open(dataurl_path, 'r', encoding='ascii').read().strip()
assert raw.startswith('data:image/png;base64,')
png = base64.b64decode(raw.split(',', 1)[1])
open(out_png, 'wb').write(png)
im = Image.open(__import__('io').BytesIO(png)).convert('RGBA')
W, H = im.size
px = im.load()
print('size', W, H, 'bytes', len(png))

seeds = {'warm-ring': (18, 8), 'leaf': (16, 51), 'blue-cross': (48, 18), 'hole-center': (18, 18)}
for name, (x, y) in seeds.items():
    print('seed', name, (x, y), 'pixel-index RGBA=', px[x, y], 'center-world=', (x + 0.5, y + 0.5))

# ASCII alpha map (pixel index coords), 2 chars per cell maybe
print('\nAlpha map (# alpha>200, + 80..200, . 10..80, space <10):')
for y in range(H):
    row = []
    for x in range(W):
        a = px[x, y][3]
        row.append('#' if a > 200 else '+' if a > 80 else '.' if a > 10 else ' ')
    print(f'{y:02d} ' + ''.join(row).rstrip())

# Color inventory among opaque-ish pixels: quantize
from collections import Counter
c = Counter()
for y in range(H):
    for x in range(W):
        r, g, b, a = px[x, y]
        if a > 128:
            c[(r // 16 * 16, g // 16 * 16, b // 16 * 16)] += 1
print('\nTop quantized colors (RGB16 bins, count):')
for col, n in c.most_common(24):
    print(col, n)

# Bounding boxes of strongly colored masks via simple hue rules
def mask_report(name, pred):
    xs = [x for y in range(H) for x in range(W) if pred(*px[x, y])]
    ys = [y for y in range(H) for x in range(W) if pred(*px[x, y])]
    if xs:
        print(name, 'bbox x', min(xs), max(xs), 'y', min(ys), max(ys), 'n', len(xs))
    else:
        print(name, 'none')

mask_report('warm (r high, g mid, b low)', lambda r, g, b, a: a > 128 and r > 180 and 60 < g < 190 and b < 110)
mask_report('green leaf (g high)', lambda r, g, b, a: a > 128 and g > 110 and g > r + 25 and g > b + 25)
mask_report('blue stroke (b high)', lambda r, g, b, a: a > 128 and b > 120 and b > r + 40 and b > g + 20)
