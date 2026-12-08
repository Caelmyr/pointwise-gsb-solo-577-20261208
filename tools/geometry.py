#!/usr/bin/env python3
"""Detailed geometry extraction for the sample PNG: masks, contours, gradient, skeleton."""
import base64, io, sys, math
from PIL import Image
from collections import deque

png = open(sys.argv[1], 'rb').read()
im = Image.open(io.BytesIO(png)).convert('RGBA')
W, H = im.size
px = im.load()
A = [[px[x, y][3] for x in range(W)] for y in range(H)]
RGB = [[px[x, y][:3] for x in range(W)] for y in range(H)]

def pc(x, y):  # pixel center world coords of pixel index
    return (x + 0.5, y + 0.5)

# ---- Blue cross: strict blue mask, find junction and bar geometry ----
blue = [[False]*W for _ in range(H)]
for y in range(H):
    for x in range(W):
        r, g, b, a = px[x, y]
        if a > 100 and b > 140 and b > r + 50 and b > g + 25:
            blue[y][x] = True
xs = [x for y in range(H) for x in range(W) if blue[y][x]]
ys = [y for y in range(H) for x in range(W) if blue[y][x]]
print('BLUE bbox index x', min(xs), max(xs), 'y', min(ys), max(ys))
# column/row runs
print('blue column counts (x:count):', {x: sum(blue[y][x] for y in range(H)) for x in range(min(xs), max(xs)+1) if sum(blue[y][x] for y in range(H))})
print('blue row counts (y:count):', {y: sum(blue[y][x] for x in range(W)) for y in range(min(ys), max(ys)+1) if sum(blue[y][x] for x in range(W))})
# junction: pixel (48,18) neighborhood alpha/color
for (x, y) in [(48,18),(47,18),(49,18),(48,17),(48,19),(46,18),(50,18),(48,16),(48,20),(36,17),(36,18),(36,19),(59,18),(60,18),(48,3),(48,4),(48,34),(48,35)]:
    print('  blue px', (x,y), px[x,y])

# distance from seed color tolerance region growing on blue-ish
seed = px[48,18][:3]
print('blue seed rgb', seed)

# ---- Ring mask via warm color distance from seed (18,8) ----
warm_seed = px[18,8][:3]
print('\nWARM seed rgb', warm_seed, 'alpha', px[18,8][3])
# sample interior ring pixels along vertical x=18
for y in range(6, 31):
    print('  ring col x=18 y=', y, px[18,y])
print('  ring row y=8 x=', [px[x,8] for x in range(6,31)])

# connected components of alpha>128 to find objects
seen = [[False]*W for _ in range(H)]
comps = []
for y in range(H):
    for x in range(W):
        if A[y][x] > 128 and not seen[y][x]:
            q = deque([(x,y)]); seen[y][x]=True; cells=[]
            while q:
                cx, cy = q.popleft(); cells.append((cx,cy))
                for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):
                    nx,ny=cx+dx,cy+dy
                    if 0<=nx<W and 0<=ny<H and A[ny][nx]>128 and not seen[ny][nx]:
                        seen[ny][nx]=True; q.append((nx,ny))
            comps.append(cells)
print('\nAlpha>128 components:', len(comps))
for c in sorted(comps, key=len, reverse=True):
    cx=[p[0] for p in c]; cy=[p[1] for p in c]
    print('  size', len(c), 'bbox x', min(cx), max(cx), 'y', min(cy), max(cy))

# ---- Leaf gradient: sample colors along likely gradient axis ----
print('\nLEAF samples:')
for y in range(41, 59, 2):
    row=[]
    for x in range(7, 30, 2):
        r,g,b,a = px[x,y]
        row.append(f'({r:3d},{g:3d},{b:3d},{a:3d})')
    print(' y',y, ' '.join(row))

# ---- Contour via marching squares at alpha=128? Instead extract boundary loops of mask A>128 with pixel-corner coordinates ----
def boundary_loops(mask):
    # edges between mask and non-mask on pixel grid corners; use contour at pixel-center? We'll trace cell edges.
    # Represent each selected pixel as square [x,x+1]x[y,y+1]; boundary segments lie on integer grid lines.
    edges = set()
    for y in range(H):
        for x in range(W):
            if not mask[y][x]: continue
            # four sides: top (x,y)-(x+1,y); bottom (x,y+1)-(x+1,y+1); left (x,y)-(x,y+1); right (x+1,y)-(x+1,y+1)
            if y==0 or not mask[y-1][x]: edges.add(((x,y),(x+1,y)))
            if y==H-1 or not mask[y+1][x]: edges.add(((x,y+1),(x+1,y+1)))
            if x==0 or not mask[y][x-1]: edges.add(((x,y),(x,y+1)))
            if x==W-1 or not mask[y][x+1]: edges.add(((x+1,y),(x+1,y+1)))
    # build adjacency
    adj = {}
    for a,b in edges:
        adj.setdefault(a,[]).append(b); adj.setdefault(b,[]).append(a)
    loops=[]
    used=set()
    for e in edges:
        if e in used: continue
        # trace
        start=e[0]; prev=None; cur=start; loop=[]
        while True:
            loop.append(cur)
            nxts=[n for n in adj[cur] if n!=prev]
            if not nxts: break
            nxt=nxts[0]
            edge=tuple(sorted((cur,nxt)))
            if edge in used and nxt==start:
                used.add(edge); break
            used.add(edge)
            prev,cur=cur,nxt
            if cur==start: break
        loops.append(loop)
    return loops

for name, mask in [('ring-warm', [[(px[x,y][0]>170 and px[x,y][3]>60 and px[x,y][2]<130) for x in range(W)] for y in range(H)])]:
    loops = boundary_loops(mask)
    print('\nBoundary loops for warm color mask:', [(len(l), l[0], l[-1]) for l in loops])
