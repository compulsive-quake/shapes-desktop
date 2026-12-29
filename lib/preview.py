"""Render a binary STL to PNG (iso / top / front views) so Claude can eyeball the shape.
Usage: python lib/preview.py in.stl out.png
A small numpy z-buffer rasterizer: matplotlib's 3D axes have no depth buffer and draw big overlapping
triangles in the wrong order, which made the old previews look shredded."""
import sys, struct, numpy as np
from PIL import Image, ImageDraw

src, dst = sys.argv[1], sys.argv[2]
with open(src, 'rb') as f:
    head = f.read(80); n = struct.unpack('<I', f.read(4))[0]
    data = np.frombuffer(f.read(), dtype=np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), count=n)
tris = data['v'].astype(np.float64)                       # (n, 3, 3)
lo, hi = tris.reshape(-1, 3).min(0), tris.reshape(-1, 3).max(0)
size = hi - lo; centre = (lo + hi) / 2

def rot(ax, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a)
    if ax == 'x': return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])
    if ax == 'y': return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])

# View matrices map model space to camera space: x right, y up, z toward the viewer.
VIEWS = [
    ('iso',   rot('x', -60) @ rot('z', -30)),                 # from front-left, above
    ('top',   np.eye(3)),                                     # looking down -z: x right, y up
    ('front', rot('x', -90)),                                 # looking along +y: x right, z up
]
W = H = 420; PAD = 20
light = np.array([0.35, 0.3, 0.9]); light /= np.linalg.norm(light)

def render(M):
    v = (tris - centre) @ M.T                                 # camera space
    pmin, pmax = v.reshape(-1, 3)[:, :2].min(0), v.reshape(-1, 3)[:, :2].max(0)
    scale = (W - 2 * PAD) / max(pmax - pmin).clip(1e-9)
    xy = (v[:, :, :2] - (pmin + pmax) / 2) * scale + np.array([W / 2, H / 2])
    xy[:, :, 1] = H - xy[:, :, 1]                             # image y grows downward
    depth = v[:, :, 2]
    # flat shading from the face normal in camera space; back faces get the same treatment (double sided)
    nrm = np.cross(v[:, 1] - v[:, 0], v[:, 2] - v[:, 0]); nrm /= (np.linalg.norm(nrm, axis=1)[:, None] + 1e-12)
    shade = 0.3 + 0.7 * np.abs(nrm @ light)
    img = np.full((H, W, 3), 255, np.uint8); zbuf = np.full((H, W), -np.inf)
    order = np.argsort(depth.mean(1))                         # rough far-to-near; the z-buffer fixes the rest
    for i in order:
        p = xy[i]; z = depth[i]
        x0, y0 = np.floor(p.min(0)).astype(int).clip(0, [W - 1, H - 1]); x1, y1 = np.ceil(p.max(0)).astype(int).clip(0, [W - 1, H - 1])
        if x1 < x0 or y1 < y0: continue
        gx, gy = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        (ax, ay), (bx, by), (cx, cy) = p
        det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
        if abs(det) < 1e-9: continue
        l1 = ((bx - gx) * (cy - gy) - (cx - gx) * (by - gy)) / det
        l2 = ((cx - gx) * (ay - gy) - (ax - gx) * (cy - gy)) / det
        l3 = 1 - l1 - l2
        inside = (l1 >= -1e-6) & (l2 >= -1e-6) & (l3 >= -1e-6)
        if not inside.any(): continue
        zz = l1 * z[0] + l2 * z[1] + l3 * z[2]
        win = inside & (zz > zbuf[y0:y1 + 1, x0:x1 + 1])
        zbuf[y0:y1 + 1, x0:x1 + 1][win] = zz[win]
        col = (np.array([0.42, 0.63, 0.88]) * shade[i] * 255).astype(np.uint8)
        img[y0:y1 + 1, x0:x1 + 1][win] = col
    return img

panels = []
for name, M in VIEWS:
    im = Image.fromarray(render(M))
    ImageDraw.Draw(im).text((8, 6), f'{name}  ({size[0]:.1f} x {size[1]:.1f} x {size[2]:.1f} mm)', fill=(40, 40, 40))
    panels.append(im)
out = Image.new('RGB', (W * 3 + 20, H + 10), (255, 255, 255))
for i, im in enumerate(panels): out.paste(im, (5 + i * (W + 5), 5))
out.save(dst)
print('wrote', dst)
