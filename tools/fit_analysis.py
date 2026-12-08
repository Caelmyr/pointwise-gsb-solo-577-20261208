#!/usr/bin/env python3
"""Fit color planes per object, extract subpixel contours and stroke centerlines."""
import io, sys, math
import numpy as np
from PIL import Image

im = Image.open(io.BytesIO(open(sys.argv[1],'rb').read())).convert('RGBA')
a = np.asarray(im).astype(float)
H, W, _ = a.shape
R, G, B, A = a[...,0], a[...,1], a[...,2], a[...,3]
xs = np.arange(W)[None,:].repeat(H,0) + 0.5
ys = np.arange(H)[:,None].repeat(W,1) + 0.5

def fit_plane(mask, name):
    X = xs[mask]; Y = ys[mask]
    for ci, cn in enumerate('RGB'):
        C = a[...,ci][mask]
        M = np.stack([np.ones_like(X), X, Y], axis=1)
        coef, res, *_ = np.linalg.lstsq(M, C, rcond=None)
        pred = M @ coef
        rmse = math.sqrt(((C-pred)**2).mean())
        print(f'{name} {cn}: c={coef[0]:.3f} + {coef[1]:.4f}*x + {coef[2]:.4f}*y  rmse={rmse:.3f}')

# warm interior: alpha near 204 (full coverage at opacity .8)
warm_core = (A >= 198) & (A <= 210) & (R > 150)
print('warm core pixels', warm_core.sum())
fit_plane(warm_core, 'warm')
leaf_core = (A >= 224) & (A <= 236) & (G > 140)
print('leaf core pixels', leaf_core.sum())
fit_plane(leaf_core, 'leaf')
blue_core = (A >= 250) & (B > 150)
print('blue core pixels', blue_core.sum())
fit_plane(blue_core, 'blue')

# opacity estimates: mode of alpha inside tight color cores
from collections import Counter
print('warm alpha mode', Counter(A[warm_core].astype(int)).most_common(5))
print('leaf alpha mode', Counter(A[leaf_core].astype(int)).most_common(5))

# ---- Blue centerline via cross-section midpoints on strict mask ----
blue_mask = (A > 128) & (B > 140) & (B > R + 40) & (B > G + 20)
print('\nBlue arm cross sections:')
# vertical arm samples at rows y-index 5..14 (away from junction y 16..19)
for y in list(range(4,16)) + list(range(21,35)):
    row = blue_mask[y]
    idx = np.where(row)[0]
    if len(idx):
        print(f'  row py={y+0.5:.1f} x-index {idx.min()}..{idx.max()} center-world={ (idx.min()+idx.max()+1)/2:.2f} width={idx.max()-idx.min()+1}')
for x in list(range(36,46)) + list(range(51,61)):
    col = blue_mask[:,x]
    idx = np.where(col)[0]
    if len(idx):
        print(f'  col px={x+0.5:.1f} y-index {idx.min()}..{idx.max()} center-world={(idx.min()+idx.max()+1)/2:.2f} height={idx.max()-idx.min()+1}')

# Junction region cross sections
for y in range(15,21):
    idx = np.where(blue_mask[y])[0]
    print(f'  junction row y={y+0.5}: x {idx.min()}..{idx.max()}')
for x in range(45,51):
    idx = np.where(blue_mask[:,x])[0]
    print(f'  junction col x={x+0.5}: y {idx.min()}..{idx.max()}')

# ---- Marching squares contour at alpha threshold 128? Use coverage from alpha/object-opacity ----
# For fill objects with known opacity, coverage approx A/opacity on the object.
# Better: march on the selected-color membership score. Here just dump contour points via skimage if available.
try:
    from skimage import measure
    print('\nskimage available')
except ImportError:
    print('\nno skimage')
