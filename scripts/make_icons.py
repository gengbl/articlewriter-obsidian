#!/usr/bin/env python3
"""把 res/ 下的品牌图规范化成「可直接当程序图标」的一套资产（确定性处理，不调模型）。

输入：res/logo.png（1536² 3D 图标稿，**背景是画上去的浅灰棋盘＝无 alpha**）、res/Sidebar.png（1536² 深色单色版、白底）
输出到 res/icons/：
  master-1024.png          透明背景主图（去背＋掐掉阴影光晕＋四周留安全边距）
  articlewriter-<n>.png    n＝16/24/32/48/64/128/256/512（Windows/Linux/网页通用位图图标）
  articlewriter.ico        含 16..256 的 Windows 图标      favicon.ico＝16/32/48
  articlewriter.icns       macOS 图标（有 ImageMagick 时生成）
  fullbleed-<n>.png        满幅无留白版（macOS/iOS 会自己套 squircle 遮罩，用这版）
  mono-<n>.png             单色深色版（来自 Sidebar.png，浅底 UI／侧栏）
  flat-<n>.png             扁平描线版（由 res/icons/articlewriter-glyph.svg 光栅化，16/24 小尺寸最清楚）

另外写一份 **docs/articlewriter-icon.png**（256px 成品）＝**唯一入库的图片**：esbuild `.png=dataurl` 内联进
release/main.js（设置页/《使用说明.md》用它）＋README `<img>` 也 src 它。res/ 与 res/icons/ 下的 png 均为
可重生产物（已在 .gitignore），改图标＝跑本脚本，然后只提交 docs/ 那一张。

用法：python3 scripts/make_icons.py [--src-dir res] [--out res/icons] [--docs-out docs/articlewriter-icon.png]
"""
import argparse
import os
import subprocess
from collections import deque

from PIL import Image, ImageChops, ImageDraw

MASTER = 1024
SIZES = [16, 24, 32, 48, 64, 128, 256, 512]
PADDING = 0.06  # 四周透明安全边距


def key_background(img, tol=16):
    """四边泛洪＝去掉「画上去的背景」（背景逐像素连续，泛洪能吃掉整片含柔和阴影）。"""
    w, h = img.size
    px = img.load()
    seen = bytearray(w * h)
    q = deque()
    for y in range(h):
        for x in range(w):
            if x == 0 or y == 0 or x == w - 1 or y == h - 1:
                seen[y * w + x] = 1
                q.append((x, y))
    while q:
        x, y = q.popleft()
        c = px[x, y]
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if not (0 <= nx < w and 0 <= ny < h) or seen[ny * w + nx]:
                continue
            n = px[nx, ny]
            if max(abs(n[0] - c[0]), abs(n[1] - c[1]), abs(n[2] - c[2])) <= tol:
                seen[ny * w + nx] = 1
                q.append((nx, ny))
    out = img.convert("RGBA")
    op = out.load()
    for y in range(h):
        for x in range(w):
            if seen[y * w + x]:
                r, g, b, _ = op[x, y]
                op[x, y] = (r, g, b, 0)
    return out


def alpha_mask(rgba, min_alpha=40):
    return rgba.split()[3].point(lambda v: 255 if v >= min_alpha else 0)


def bbox_of(mask):
    pts = mask.getbbox()
    return pts


def corner_radius(mask, box):
    """测主体圆角半径：从顶边往下扫，左边缘开始明显内缩的行号≈半径。"""
    x0, y0, x1, y1 = box
    gp = mask.load()
    half = (x1 - x0) // 2
    # 圆角：顶边起，左边缘内缩到 <=2px 的那一行＝半径（圆弧在最顶端内缩极大，逐行收敛）
    for dy in range(1, (y1 - y0) // 2):
        row = [x for x in range(x0, x0 + half) if gp[x, y0 + dy]]
        if not row:
            continue
        if row[0] - x0 <= 2:
            return dy
    return max(1, (y1 - y0) // 8)


def rounded_rect_mask(size, radius):
    """圆角矩形 alpha 遮罩（4x 超采样再缩回＝边沿干净）。"""
    w, h = size
    ss = 4
    big = Image.new("L", (w * ss, h * ss), 0)
    ImageDraw.Draw(big).rounded_rectangle(
        [0, 0, w * ss - 1, h * ss - 1], radius=int(radius * ss), fill=255
    )
    return big.resize((w, h), Image.LANCZOS)


def square_from(rgba, size, pad=PADDING):
    """去背后：裁主体 → 用测得的圆角遮罩掐掉残余阴影光晕 → 居中留白。返回 (图, 半径)"""
    mask = alpha_mask(rgba)
    box = bbox_of(mask)
    crop = rgba.crop(box)
    cw, ch = crop.size
    side = max(cw, ch)
    rad = corner_radius(mask, box)
    if cw != ch:  # 源图瓷砖略呈长方形（实测 1188x1244）＝程序图标必须正方形，直接归一
        crop = crop.resize((side, side), Image.LANCZOS)
        cw = ch = side
    inner = max(1, int(round(size * (1 - 2 * pad))))
    scale = inner / side
    a, b = max(1, round(cw * scale)), max(1, round(ch * scale))
    resampled = crop.resize((a, b), Image.LANCZOS)
    m = rounded_rect_mask((a, b), rad * scale)
    r_, g_, b_, a_ = resampled.split()
    out = Image.merge("RGBA", (r_, g_, b_, ImageChops.multiply(a_, m)))
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    canvas.paste(out, ((size - a) // 2, (size - b) // 2), out)
    return canvas, rad


def fullbleed(rgba, size):
    """满幅版：主体铺满整张、无透明留白（macOS/iOS 自己遮圆角）。"""
    box = bbox_of(alpha_mask(rgba))
    return rgba.crop(box).resize((size, size), Image.LANCZOS)


def write_icns(img_master, path):
    """手写 ICNS 容器（Linux 上没有 iconutil）：PNG 条目按 Apple 的类型码打包。"""
    import struct

    types = {  # 类型码 → 像素边长
        "ic07": 1024, "ic14": 512, "ic13": 256, "ic09": 256, "ic12": 64,
        "ic08": 128, "ic10": 32, "ic05": 32, "ic06": 48, "ic11": 16, "ic04": 16,
    }
    body = b""
    for code, px in types.items():
        import io

        buf = io.BytesIO()
        img_master.resize((px, px), Image.LANCZOS).save(buf, "PNG")
        data = buf.getvalue()
        body += code.encode("mac_roman") + struct.pack(">I", len(data) + 8) + data
    with open(path, "wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body) + 8) + body)


def rasterize(svg, out_png, size):
    """SVG→PNG 用 ImageMagick（矢量直接按目标尺寸渲染，比位图缩放清楚得多）。"""
    subprocess.run(
        ["magick", "-background", "none", "-density", "1200", svg, "-resize", f"{size}x{size}", out_png],
        check=True,
    )


def write_set(img, outdir, stem, sizes):
    for s in sizes:
        img.resize((s, s), Image.LANCZOS).save(os.path.join(outdir, f"{stem}-{s}.png"))
    print(f"  {stem}-{'/'.join(str(s) for s in sizes)}.png")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src-dir", default="res")
    ap.add_argument("--out", default="res/icons")
    ap.add_argument(
        "--docs-out",
        default="docs/articlewriter-icon.png",
        help="插件真正要用的成品（esbuild .png=dataurl 内联进 main.js＋README 引用）＝入库的那一张",
    )
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)

    print("logo.png → 去背…")
    logo = key_background(Image.open(os.path.join(a.src_dir, "logo.png")).convert("RGB"), tol=16)
    master, rad = square_from(logo, MASTER)
    master.save(os.path.join(a.out, "master-1024.png"))
    print(f"  master-1024.png（主体圆角半径≈{rad}px）")
    write_set(master, a.out, "articlewriter", SIZES)

    # 唯一入库的图片成品＝docs/articlewriter-icon.png（256px）：esbuild `.png=dataurl` 内联进 main.js＋README `<img>`。
    # res/icons/ 下的 png 全是可重生产物（已 .gitignore），要改图标＝跑本脚本、只提交这一张。
    os.makedirs(os.path.dirname(a.docs_out), exist_ok=True)
    master.resize((256, 256), Image.LANCZOS).save(a.docs_out, optimize=True)
    print(f"  {a.docs_out}（256px＝入库的那一张，随包内联＋README 引用）")

    fb = fullbleed(logo, MASTER)
    for s in (1024, 512, 256):
        fb.resize((s, s), Image.LANCZOS).save(os.path.join(a.out, f"fullbleed-{s}.png"))
    print("  fullbleed-1024/512/256.png")

    # Sidebar.png 是「深色浮雕」品牌图（深图纹压在深瓷砖上）：只出 1024 参考资产，**不出小尺寸图标**
    # （实测 16–48px 下浮雕对比度不够＝糊成一块深色方块）；小尺寸单色请用下面的描线版。
    brand = Image.open(os.path.join(a.src_dir, "Sidebar.png"))
    if os.path.exists(os.path.join(a.src_dir, "Sidebar.png")):
        try:
            b = key_background(brand.convert("RGB"), tol=10)
            b_master, _ = square_from(b, MASTER)
            b_master.save(os.path.join(a.out, "brand-tile-1024.png"))
            print("  brand-tile-1024.png（Sidebar.png 去背＝About/壁纸用，别当小图标）")
        except Exception as e:  # noqa: BLE001
            print(f"  Sidebar.png 跳过：{e}")

    mono_svg = os.path.join(a.out, "articlewriter-glyph-mono.svg")
    if os.path.exists(mono_svg):
        raw = open(mono_svg, encoding="utf-8").read()
        for name, color in [("mono-dark", "#23262F"), ("mono-light", "#FFFFFF"), ("mono-brand", "#7C5CF7")]:
            tmp = os.path.join(a.out, f".tmp-{name}.svg")
            open(tmp, "w", encoding="utf-8").write(raw.replace('stroke="currentColor"', f'stroke="{color}"'))
            for sz in [16, 24, 32, 48, 64, 128, 256]:
                rasterize(tmp, os.path.join(a.out, f"{name}-{sz}.png"), sz)
            os.remove(tmp)
            print(f"  {name}-16..256.png")

    flat_master = None
    svg = os.path.join(a.out, "articlewriter-glyph.svg")
    if os.path.exists(svg):
        rasterize(svg, os.path.join(a.out, "flat-master-1024.png"), 1024)
        flat_master = Image.open(os.path.join(a.out, "flat-master-1024.png"))
        write_set(flat_master, a.out, "flat", [16, 24, 32, 48, 64, 128, 256, 512])
        print("  flat-*.png（由 articlewriter-glyph.svg 矢量光栅化＝16/24 小尺寸不糊，**任务栏/托盘/favicon 用这套**）")

    def save_ico(src, path, sizes):
        src.save(path, sizes=[(n, n) for n in sizes])
        print(f"  {os.path.basename(path)}（{', '.join(str(n) for n in sizes)}）")

    save_ico(master, os.path.join(a.out, "articlewriter.ico"), [16, 24, 32, 48, 64, 128, 256])
    if flat_master is not None:
        save_ico(flat_master, os.path.join(a.out, "articlewriter-flat.ico"), [16, 24, 32, 48, 64, 128, 256])
        flat_master.resize((48, 48), Image.LANCZOS).save(
            os.path.join(a.out, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)]
        )
        print("  favicon.ico（16/32/48＝flat）")

    write_icns(master, os.path.join(a.out, "articlewriter.icns"))
    print("  articlewriter.icns（16/32/48/128/256/512/1024 全尺寸）")


if __name__ == "__main__":
    main()
