#!/usr/bin/env python3
"""
Deterministic pure-vector brand asset & native icon generator for 歌匣 · Canto.

Design specification (Option B2 — 声匣出碟 · 纯黑纯白红 Obi 侧标版):
- Pure Black:  #000000
- Pure White:  #FFFFFF
- Signal Red:  #E62E26

Generates:
1. Pure-vector master SVGs in `brand/`:
   - canto-mark.svg              (512x512 dark-surface transparent mark)
   - canto-mark-light.svg        (512x512 light-surface transparent mark)
   - canto-mark-small.svg        (512x512 optical-small framed favicon / micro mark)
   - canto-mark-mono.svg         (512x512 single-color currentColor stamp)
   - canto-app-icon-dark.svg     (512x512 official #000000 squircle app icon)
   - canto-app-icon-light.svg    (512x512 alternate #FFFFFF squircle app icon)
   - canto-wordmark-dark.svg     (horizontal lockup for dark backgrounds / GitHub dark)
   - canto-wordmark-light.svg    (horizontal lockup for light backgrounds / GitHub light)
2. Native Tauri icons in `apps/desktop/src-tauri/icons/`:
   - icon.png (512x512), 128x128@2x.png (256x256), 128x128.png, 32x32.png
   - icon.ico (multi-resolution RGBA: 16, 24, 32, 48, 64, 128, 256 — with optical-small SVG for 16/24px!)
3. Pure-vector web/OBS favicon in `apps/desktop/public/canto-mark.svg`.
"""

from __future__ import annotations

import math
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
BRAND_DIR = ROOT / "brand"
TAURI_ICONS_DIR = ROOT / "apps" / "desktop" / "src-tauri" / "icons"
PUBLIC_DIR = ROOT / "apps" / "desktop" / "public"

RED = "#E62E26"
BLACK = "#000000"
WHITE = "#FFFFFF"


def arc_path(cx: float, cy: float, r: float, start_deg: float, end_deg: float, ccw: bool = True) -> str:
    a1 = math.radians(start_deg)
    a2 = math.radians(end_deg)
    x1, y1 = cx + r * math.cos(a1), cy + r * math.sin(a1)
    x2, y2 = cx + r * math.cos(a2), cy + r * math.sin(a2)
    if ccw:
        span = (start_deg - end_deg) % 360
        large = 1 if span > 180 else 0
        sweep = 0
    else:
        span = (end_deg - start_deg) % 360
        large = 1 if span > 180 else 0
        sweep = 1
    return f"M {x1:.2f} {y1:.2f} A {r:.2f} {r:.2f} 0 {large} {sweep} {x2:.2f} {y2:.2f}"


def ring_sector(cx: float, cy: float, r_out: float, r_in: float, start_deg: float, end_deg: float) -> str:
    a1 = math.radians(start_deg)
    a2 = math.radians(end_deg)
    ox1, oy1 = cx + r_out * math.cos(a1), cy + r_out * math.sin(a1)
    ox2, oy2 = cx + r_out * math.cos(a2), cy + r_out * math.sin(a2)
    ix2, iy2 = cx + r_in * math.cos(a2), cy + r_in * math.sin(a2)
    ix1, iy1 = cx + r_in * math.cos(a1), cy + r_in * math.sin(a1)
    span = (start_deg - end_deg) % 360
    large = 1 if span > 180 else 0
    return (
        f"M {ox1:.2f} {oy1:.2f} "
        f"A {r_out:.2f} {r_out:.2f} 0 {large} 0 {ox2:.2f} {oy2:.2f} "
        f"L {ix2:.2f} {iy2:.2f} "
        f"A {r_in:.2f} {r_in:.2f} 0 {large} 1 {ix1:.2f} {iy1:.2f} Z"
    )


def build_b2_svg(
    *,
    fg: str,
    bg: str,
    red: str = RED,
    rim: str | None = None,
    framed: bool = True,
    small: bool = False,
    clip_id: str = "cantoSleeveClip",
) -> str:
    """Build Option B2 (声匣出碟 · 纯黑纯白红 Obi 侧标版) pure mathematical SVG."""
    cx, cy = 296.0, 256.0
    c_disc = ring_sector(cx, cy, 154, 82, -36, 36)
    g1 = arc_path(cx, cy, 132, -32, 32)
    g2 = arc_path(cx, cy, 108, -30, 30)

    parts: list[str] = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">',
        "  <defs>",
        f'    <clipPath id="{clip_id}">',
        '      <rect x="64" y="84" width="166" height="344" rx="20"/>',
        "    </clipPath>",
        "  </defs>",
    ]

    if framed:
        stroke_attr = f' stroke="{rim}" stroke-width="5"' if rim else ""
        parts.append(f'  <rect x="16" y="16" width="480" height="480" rx="108" fill="{bg}"{stroke_attr}/>')

    # 1. Grooved Vinyl C emerging from the right side of the LP sleeve
    parts.append(f'  <path d="{c_disc}" fill="{fg}"/>')
    if not small:
        parts.append(f'  <path d="{g1}" stroke="{bg}" stroke-width="7.5" stroke-linecap="butt"/>')
        parts.append(f'  <path d="{g2}" stroke="{bg}" stroke-width="6" stroke-linecap="butt"/>')

    # 2. Signal Red vinyl center label & spindle pinhole
    label_r = 50 if small else 46
    hole_r = 15 if small else 13
    parts.append(f'  <circle cx="{cx:.0f}" cy="{cy:.0f}" r="{label_r}" fill="{red}"/>')
    parts.append(f'  <circle cx="{cx:.0f}" cy="{cy:.0f}" r="{hole_r}" fill="{bg}"/>')

    # 3. Separation cut so the sleeve cleanly overlaps the emerging disc
    if framed:
        parts.append(f'  <rect x="64" y="76" width="186" height="360" rx="22" fill="{bg}"/>')
    else:
        # For transparent mark, use a subtle mask via clean clip geometry instead of opaque bg cut!
        # Rebuild using exact SVG <mask> so transparent marks have true alpha cutouts on ANY background.
        return build_b2_transparent_mark(fg=fg, red=red, small=small, clip_id=clip_id)

    # 4. Physical LP Sleeve with Japanese Vermilion Red Obi Spine Band
    obi_w = 56 if small else 48
    parts.append(f'  <g clip-path="url(#{clip_id})">')
    parts.append(f'    <rect x="64" y="84" width="166" height="344" fill="{fg}"/>')
    parts.append(f'    <rect x="64" y="84" width="{obi_w}" height="344" fill="{red}"/>')
    if not small:
        parts.append(f'    <line x1="112" y1="84" x2="112" y2="428" stroke="{bg}" stroke-width="6.5"/>')
        parts.append('    <rect x="83" y="122" width="10" height="42" rx="3" fill="#FFFFFF"/>')
        parts.append('    <circle cx="88" cy="388" r="6" fill="#FFFFFF"/>')
    parts.append("  </g>")
    if not small:
        parts.append(f'  <path d="M 230 222 A 34 34 0 0 0 230 290 Z" fill="{bg}"/>')

    parts.append("</svg>")
    return "\n".join(parts) + "\n"


def build_b2_transparent_mark(
    *,
    fg: str,
    red: str = RED,
    small: bool = False,
    clip_id: str = "cantoMarkClip",
    mono: bool = False,
) -> str:
    """True-alpha transparent SVG mark using SVG <mask> so cutouts punch cleanly through ANY backdrop."""
    cx, cy = 296.0, 256.0
    c_disc = ring_sector(cx, cy, 154, 82, -36, 36)
    g1 = arc_path(cx, cy, 132, -32, 32)
    g2 = arc_path(cx, cy, 108, -30, 30)
    mask_disc = f"{clip_id}_discMask"
    mask_sleeve = f"{clip_id}_sleeveMask"
    obi_w = 56 if small else 48
    label_r = 50 if small else 46
    hole_r = 15 if small else 13
    obi_fill = fg if mono else red
    label_fill = fg if mono else red

    lines = [
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" fill="none">',
        "  <defs>",
        f'    <clipPath id="{clip_id}">',
        '      <rect x="64" y="84" width="166" height="344" rx="20"/>',
        "    </clipPath>",
        f'    <mask id="{mask_disc}">',
        '      <rect x="0" y="0" width="512" height="512" fill="#FFFFFF"/>',
        # Punch sleeve clearance gap out of the disc
        '      <rect x="64" y="76" width="186" height="360" rx="22" fill="#000000"/>',
    ]
    if not small:
        lines.append(f'      <path d="{g1}" stroke="#000000" stroke-width="7.5"/>')
        lines.append(f'      <path d="{g2}" stroke="#000000" stroke-width="6"/>')
    lines.append(f'      <circle cx="{cx:.0f}" cy="{cy:.0f}" r="{hole_r}" fill="#000000"/>')
    lines.extend([
        "    </mask>",
        f'    <mask id="{mask_sleeve}">',
        '      <rect x="0" y="0" width="512" height="512" fill="#FFFFFF"/>',
    ])
    if not small:
        lines.append('      <line x1="112" y1="84" x2="112" y2="428" stroke="#000000" stroke-width="6.5"/>')
        lines.append('      <path d="M 230 222 A 34 34 0 0 0 230 290 Z" fill="#000000"/>')
        if mono:
            lines.append('      <rect x="83" y="122" width="10" height="42" rx="3" fill="#000000"/>')
            lines.append('      <circle cx="88" cy="388" r="6" fill="#000000"/>')
    lines.extend([
        "    </mask>",
        "  </defs>",
        f'  <g mask="url(#{mask_disc})">',
        f'    <path d="{c_disc}" fill="{fg}"/>',
        f'    <circle cx="{cx:.0f}" cy="{cy:.0f}" r="{label_r}" fill="{label_fill}"/>',
        "  </g>",
        f'  <g clip-path="url(#{clip_id})" mask="url(#{mask_sleeve})">',
        f'    <rect x="64" y="84" width="166" height="344" fill="{fg}"/>',
        f'    <rect x="64" y="84" width="{obi_w}" height="344" fill="{obi_fill}"/>',
    ])
    if not small and not mono:
        lines.append('    <rect x="83" y="122" width="10" height="42" rx="3" fill="#FFFFFF"/>')
        lines.append('    <circle cx="88" cy="388" r="6" fill="#FFFFFF"/>')
    lines.extend([
        "  </g>",
        "</svg>",
    ])
    return "\n".join(lines) + "\n"


def build_wordmark_svg(*, dark: bool) -> str:
    """Horizontal flagship wordmark (`[B2 Emblem] 歌匣 · CANTO`) for README / Docs."""
    fg = WHITE if dark else BLACK
    sub = "rgba(255,255,255,0.68)" if dark else "rgba(0,0,0,0.64)"
    rule = "rgba(255,255,255,0.18)" if dark else "rgba(0,0,0,0.16)"
    icon_bg = BLACK if dark else BLACK  # Official black tile pops crisply on BOTH GitHub themes!
    icon_rim = "rgba(255,255,255,0.22)" if dark else "rgba(0,0,0,0.14)"
    cx, cy = 296.0, 256.0
    c_disc = ring_sector(cx, cy, 154, 82, -36, 36)
    g1 = arc_path(cx, cy, 132, -32, 32)
    g2 = arc_path(cx, cy, 108, -30, 30)
    clip_id = "wmSleeveDark" if dark else "wmSleeveLight"

    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 160" width="600" height="160" fill="none">
  <defs>
    <clipPath id="{clip_id}">
      <rect x="64" y="84" width="166" height="344" rx="20"/>
    </clipPath>
  </defs>
  <!-- Pure-Vector B2 Official App Tile (scaled cleanly to 120x120 at x=20, y=20) -->
  <g transform="translate(20 20) scale(0.234375)">
    <rect x="16" y="16" width="480" height="480" rx="108" fill="{icon_bg}" stroke="{icon_rim}" stroke-width="5"/>
    <path d="{c_disc}" fill="#FFFFFF"/>
    <path d="{g1}" stroke="#000000" stroke-width="7.5"/>
    <path d="{g2}" stroke="#000000" stroke-width="6"/>
    <circle cx="296" cy="256" r="46" fill="{RED}"/>
    <circle cx="296" cy="256" r="13" fill="#000000"/>
    <rect x="64" y="76" width="186" height="360" rx="22" fill="#000000"/>
    <g clip-path="url(#{clip_id})">
      <rect x="64" y="84" width="166" height="344" fill="#FFFFFF"/>
      <rect x="64" y="84" width="48" height="344" fill="{RED}"/>
      <line x1="112" y1="84" x2="112" y2="428" stroke="#000000" stroke-width="6.5"/>
      <rect x="83" y="122" width="10" height="42" rx="3" fill="#FFFFFF"/>
      <circle cx="88" cy="388" r="6" fill="#FFFFFF"/>
    </g>
    <path d="M 230 222 A 34 34 0 0 0 230 290 Z" fill="#000000"/>
  </g>

  <!-- Vertical architectural hairline divider -->
  <line x1="168" y1="36" x2="168" y2="124" stroke="{rule}" stroke-width="1.5"/>

  <!-- Wordmark typography -->
  <text x="196" y="82" fill="{fg}" font-family="'Noto Serif SC','Source Han Serif SC','Songti SC','Microsoft YaHei UI',serif" font-size="50" font-weight="700" letter-spacing="8">歌匣</text>
  <circle cx="326" cy="67" r="4.5" fill="{RED}"/>
  <text x="348" y="82" fill="{fg}" font-family="'Inter','Segoe UI','Helvetica Neue',sans-serif" font-size="44" font-weight="700" letter-spacing="6">CANTO</text>
  <text x="198" y="114" fill="{sub}" font-family="Consolas,'JetBrains Mono','Microsoft YaHei UI',monospace" font-size="13" letter-spacing="2.4">STAGEHOUSE MUSIC &amp; LYRICS ENGINE</text>
</svg>
"""


def validate_pure_vector_svg(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    assert "<image" not in text.lower(), f"{path.name} must not contain raster <image> elements"
    assert "data:image/" not in text.lower(), f"{path.name} must not embed raster data URLs"
    ET.fromstring(text)


def find_edge() -> str:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ]
    for c in candidates:
        if Path(c).exists():
            return c
    raise FileNotFoundError("Microsoft Edge executable not found for headless SVG rasterization.")


def rasterize_svg_rgba(edge: str, svg_text: str, render_size: int = 1024) -> Image.Image:
    """Rasterize pure SVG at high resolution with guaranteed crisp anti-aliased transparent squircle corners."""
    with tempfile.TemporaryDirectory() as td:
        td_path = Path(td)
        html_path = td_path / "icon.html"
        raw_png = td_path / "icon.png"
        html_path.write_text(
            f"""<!doctype html>
<html><head><meta charset="utf-8"/><style>
html, body {{ margin: 0; padding: 0; width: {render_size}px; height: {render_size}px; background: transparent; overflow: hidden; }}
svg {{ width: {render_size}px; height: {render_size}px; display: block; }}
</style></head><body>{svg_text}</body></html>""",
            encoding="utf-8",
        )
        subprocess.run(
            [
                edge,
                "--headless=new",
                "--disable-gpu",
                "--hide-scrollbars",
                "--default-background-color=00000000",
                "--force-device-scale-factor=1",
                f"--window-size={render_size},{render_size}",
                f"--screenshot={raw_png}",
                html_path.as_uri(),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        img = Image.open(raw_png).convert("RGBA")

    # Verify/enforce exact anti-aliased transparent corners outside the (16..496, rx=108) squircle!
    if img.getpixel((0, 0))[3] != 0:
        ss = 4
        mask_big = Image.new("L", (render_size * ss, render_size * ss), 0)
        draw = ImageDraw.Draw(mask_big)
        scale = (render_size * ss) / 512.0
        pad = round(14.0 * scale)  # slightly outside 16px stroke outer edge (16 - 2.5 = 13.5)
        rx = round(110.0 * scale)
        draw.rounded_rectangle(
            [pad, pad, render_size * ss - pad, render_size * ss - pad],
            radius=rx,
            fill=255,
        )
        mask = mask_big.resize((render_size, render_size), Image.Resampling.LANCZOS)
        img.putalpha(mask)

    assert img.getpixel((0, 0))[3] == 0, "Expected transparent outer corner pixel (0,0)!"
    assert img.getpixel((render_size // 2, render_size // 2))[3] == 255, "Expected opaque center!"
    return img


def main() -> None:
    BRAND_DIR.mkdir(parents=True, exist_ok=True)
    TAURI_ICONS_DIR.mkdir(parents=True, exist_ok=True)
    PUBLIC_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Generate all pure-vector master SVGs
    svg_files = {
        "canto-mark.svg": build_b2_transparent_mark(fg=WHITE, red=RED, small=False, clip_id="cantoMarkDark"),
        "canto-mark-light.svg": build_b2_transparent_mark(fg=BLACK, red=RED, small=False, clip_id="cantoMarkLight"),
        "canto-mark-small.svg": build_b2_svg(
            fg=WHITE, bg=BLACK, red=RED, rim="rgba(255,255,255,0.24)", framed=True, small=True, clip_id="cantoSmallFavicon"
        ),
        "canto-mark-mono.svg": build_b2_transparent_mark(
            fg="currentColor", red="currentColor", small=False, clip_id="cantoMarkMono", mono=True
        ),
        "canto-app-icon-dark.svg": build_b2_svg(
            fg=WHITE, bg=BLACK, red=RED, rim="rgba(255,255,255,0.22)", framed=True, small=False, clip_id="cantoAppDark"
        ),
        "canto-app-icon-light.svg": build_b2_svg(
            fg=BLACK, bg=WHITE, red=RED, rim="rgba(0,0,0,0.16)", framed=True, small=False, clip_id="cantoAppLight"
        ),
        "canto-wordmark-dark.svg": build_wordmark_svg(dark=True),
        "canto-wordmark-light.svg": build_wordmark_svg(dark=False),
    }

    for name, content in svg_files.items():
        out = BRAND_DIR / name
        out.write_text(content, encoding="utf-8")
        validate_pure_vector_svg(out)
        print(f"[svg] OK {out.relative_to(ROOT)} ({len(content)} bytes)")

    # Copy pure-vector favicon into apps/desktop/public/
    favicon_dst = PUBLIC_DIR / "canto-mark.svg"
    shutil.copyfile(BRAND_DIR / "canto-mark-small.svg", favicon_dst)
    validate_pure_vector_svg(favicon_dst)
    print(f"[favicon] OK {favicon_dst.relative_to(ROOT)}")

    # 2. Rasterize official dark app icon (full detail + optical small) for native Windows/Tauri icons
    edge = find_edge()
    master_full = rasterize_svg_rgba(edge, svg_files["canto-app-icon-dark.svg"], render_size=1024)
    master_small = rasterize_svg_rgba(edge, svg_files["canto-mark-small.svg"], render_size=512)

    png_targets = [
        ("icon.png", 512, master_full),
        ("128x128@2x.png", 256, master_full),
        ("128x128.png", 128, master_full),
        ("32x32.png", 32, master_small),
    ]
    for fname, sz, src_img in png_targets:
        out = TAURI_ICONS_DIR / fname
        resized = src_img.resize((sz, sz), Image.Resampling.LANCZOS)
        resized.save(out, format="PNG", optimize=True)
        print(f"[png] OK {out.relative_to(ROOT)} ({sz}x{sz}, corner_alpha={resized.getpixel((0, 0))[3]})")

    # 3. Build crisp 7-layer multi-resolution RGBA icon.ico (16/24/32 use optical small, 48..256 use full detail!)
    ico_sizes = [256, 128, 64, 48, 32, 24, 16]
    ico_layers: list[Image.Image] = []
    for sz in ico_sizes:
        base = master_small if sz <= 32 else master_full
        ico_layers.append(base.resize((sz, sz), Image.Resampling.LANCZOS))

    ico_path = TAURI_ICONS_DIR / "icon.ico"
    ico_layers[0].save(
        ico_path,
        format="ICO",
        append_images=ico_layers[1:],
    )
    # Verify all 7 layers were written cleanly
    with Image.open(ico_path) as check_ico:
        found_sizes = sorted(check_ico.ico.sizes())
    print(f"[ico] OK {ico_path.relative_to(ROOT)} ({ico_path.stat().st_size} bytes, layers={found_sizes})")
    assert found_sizes == sorted((s, s) for s in ico_sizes), f"Unexpected ICO sizes: {found_sizes}"


if __name__ == "__main__":
    main()
