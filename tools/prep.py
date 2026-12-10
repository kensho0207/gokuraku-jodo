# 商品PNGからハンガーを除去し、WebGL用テクスチャ・奥行き格子・ハンガー位置を作る
import json, sys, os, base64, colorsys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
SRC = sys.argv[1]; OUT = sys.argv[2]
os.makedirs(OUT + '/tex', exist_ok=True)
P = json.load(open(SRC + '/products.json'))
T = 512   # テクスチャ一辺
G = 120   # 奥行き格子
geo = {}
def clean(path, hook):
    im = Image.open(path).convert('RGBA').resize((T, T), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    rgb, al = a[:, :, :3] / 255, a[:, :, 3]
    op = al > 40
    H = T
    # 上から見て幅が狭い行 = フック部分
    widths = op.sum(1)
    rows = np.where(widths > T * 0.10)[0]
    top_wide = rows.min()
    hanger = np.zeros_like(op)
    hanger[:top_wide] = op[:top_wide]
    # 木部：色相が茶、ある程度の彩度、上部の限られた帯、フックとつながる成分
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(-1); mn = rgb.min(-1)
    sat = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0)
    hue = np.zeros_like(mx)
    m = (mx == r) & (mx > mn)
    hue[m] = (((g - b)[m] / (mx - mn)[m]) % 6) * 60
    wood = op & (hue > 12) & (hue < 45) & (sat > 0.28) & (mx > 0.28) & (r > g) & (g > b)
    band = np.zeros_like(op); band[:min(H, top_wide + int(0.16 * H))] = True
    cand = (wood & band) | hanger
    lab, n = ndi.label(ndi.binary_dilation(cand, iterations=1))
    keep = set(np.unique(lab[hanger & (lab > 0)]))
    hang = np.isin(lab, list(keep)) & cand
    hang = ndi.binary_dilation(hang, iterations=2) & op
    woodpix = hang & wood
    garment = op & ~hang
    # 上部の細い突起（フックの残り）を開閉処理で除去
    top = np.zeros_like(op); top[:min(H, top_wide + int(0.10 * H))] = True
    yy, xx = np.mgrid[-5:6, -5:6]; disk = (xx**2 + yy**2) <= 25
    opened = ndi.binary_opening(garment, structure=disk)
    garment = np.where(top, opened, garment)
    # 小さな孤立片を除去し、最大成分だけ残す
    lab2, n2 = ndi.label(garment)
    if n2 > 1:
        sizes = ndi.sum(garment, lab2, range(1, n2 + 1))
        garment = lab2 == (np.argmax(sizes) + 1)
    out = a.copy()
    out[..., 3] = np.where(garment, al, 0)
    # 縁の色にじみを避けるため、透明部分のRGBを近傍の服の色で埋める
    idx = ndi.distance_transform_edt(~garment, return_distances=False, return_indices=True)
    for c in range(3):
        out[..., c] = out[..., c][idx[0], idx[1]]
    info = None
    if woodpix.sum() > 30:
        ys, xs = np.where(woodpix)
        x0, x1 = xs.min(), xs.max()
        yl = ys[xs < x0 + 6].mean(); yr = ys[xs > x1 - 6].mean()
        info = {'x0': float(x0 / T), 'x1': float(x1 / T), 'y0': float(yl / T), 'y1': float(yr / T), 'yTop': float(ys.min() / T)}
    return Image.fromarray(out.astype(np.uint8), 'RGBA'), garment, info

for p in P:
    rec = {}
    masks = {}
    for face in ('front', 'back'):
        img, mask, info = clean(SRC + '/' + p[face], p[face + 'Hook'])
        img.save(f"{OUT}/tex/{p['id']}-{face}.webp", 'WEBP', quality=88, method=6)
        masks[face] = mask
        rec[face + 'Hanger'] = info
        # 服の平均色（裏面の欠け補完用）
        arr = np.asarray(img).astype(float); mm = arr[..., 3] > 200
        rec[face + 'Color'] = [int(v) for v in np.median(arr[mm][:, :3], axis=0)] if mm.any() else [40, 40, 40]
        # 生地の地色：プリントの少ない下部両脇の中央値
        h_ = arr.shape[0]; ys_, xs_ = np.where(mm)
        if len(ys_):
            y3 = ys_.max(); x0_, x1_ = xs_.min(), xs_.max(); cx_ = (x0_ + x1_) / 2
            sel = mm.copy(); sel[:int(y3 - 0.16 * h_)] = False; sel[int(y3 - 0.05 * h_):] = False
            sel[:, int(cx_ - 0.12 * h_):int(cx_ + 0.12 * h_)] = False
            if sel.sum() > 50: rec[face + 'Fabric'] = [int(v) for v in np.median(arr[sel][:, :3], axis=0)]
        rec[face + 'Fabric'] = rec.get(face + 'Fabric', rec[face + 'Color'])
        # 胴の幅（袖より下、裾より上の高さで測る）と襟の高さ
        if len(ys_):
            y0b, y3b = ys_.min(), ys_.max()
            yy_ = int(y0b + 0.62 * (y3b - y0b))
            row = np.where(mm[yy_])[0]
            # 中央から連続する範囲だけ（袖を含めない）
            cxi = int(round((p[face + 'Hook'][0]) * arr.shape[1]))
            l_ = cxi; r_ = cxi
            while l_ > 0 and mm[yy_, l_ - 1]: l_ -= 1
            while r_ < arr.shape[1] - 1 and mm[yy_, r_ + 1]: r_ += 1
            rec[face + 'BodyW'] = float((r_ - l_) / arr.shape[1])
            # 襟：フック直下で最初に布がある高さ
            col = np.where(mm[:, cxi])[0]
            rec[face + 'CollarY'] = float(col.min() / arr.shape[0]) if len(col) else float(y0b / arr.shape[0])
    # 形状は「正面マスク」と「背面マスクを左右反転しフック位置で合わせたもの」の和
    fm = masks['front']
    fh, bh = p['frontHook'], p['backHook']
    shift = int(round((fh[0] - (1 - bh[0])) * T))
    bm = np.fliplr(masks['back'])
    bm = np.roll(bm, shift, axis=1)
    sil = fm | bm
    yy, xx = np.mgrid[-7:8, -7:8]; dk = (xx**2 + yy**2) <= 49
    sil = ndi.binary_closing(np.pad(sil, 10), structure=dk)[10:-10, 10:-10]   # 袖と胴の細い隙間を閉じる
    sil = ndi.binary_fill_holes(sil)
    Image.fromarray((sil * 255).astype(np.uint8)).save(f"{OUT}/tex/{p['id']}-mask.png", optimize=True)
    # 奥行き：境界からの距離（服の一辺に対する比）を G×G に縮小
    # 符号付き距離（内側＋、外側−）。格子点を輪郭へ吸着させるのに使う
    dt = ndi.distance_transform_edt(sil) / T
    do = ndi.distance_transform_edt(~sil) / T
    sd = np.where(sil, dt, -do)
    lo, hi = -0.04, 0.25
    enc = np.clip((sd - lo) / (hi - lo), 0, 1).astype(np.float32)
    small = Image.fromarray(enc, 'F').resize((G, G), Image.BILINEAR)
    d = np.clip(np.round(np.asarray(small) * 255), 0, 255).astype(np.uint8)
    ys, xs = np.where(sil)
    rec.update({
        'grid': G,
        'depth': base64.b64encode(d.tobytes()).decode(),
        'bbox': [float(xs.min() / T), float(ys.min() / T), float(xs.max() / T), float(ys.max() / T)],
        'maxDepth': float(dt.max()),
    })
    geo[p['id']] = rec
    print(p['id'], rec['frontHanger'], rec['bbox'], round(rec['maxDepth'], 3))
json.dump(geo, open(OUT + '/geo.json', 'w'))
print('geo.json', os.path.getsize(OUT + '/geo.json'))
