"""Builds the round monster tokens (one per creature type) from game-icons.net.

Usage:
    git clone --depth 1 --filter=blob:none --sparse https://github.com/game-icons/icons.git /tmp/game-icons
    (cd /tmp/game-icons && git sparse-checkout set --no-cone /lorc /delapouite)
    python3 -I scripts/build-token-icons.py /tmp/game-icons public/tokens

The icons are by Lorc and Delapouite (https://game-icons.net), CC BY 3.0.
Needs Playwright with Chrome (as the browser tests do).
"""
import os
import re
import sys
from playwright.sync_api import sync_playwright

# Creature type, icon, colour
TYPES = [
    ("aberration", "lorc/tentacles-skull", "#7b3fa0"),
    ("beast", "lorc/wolf-head", "#8a5a2b"),
    ("celestial", "lorc/angel-wings", "#c9a227"),
    ("construct", "lorc/robot-golem", "#5f6b7a"),
    ("dragon", "lorc/dragon-head", "#b23a2e"),
    ("elemental", "lorc/fire-ring", "#d2691e"),
    ("fey", "lorc/fairy", "#2e9e6e"),
    ("fiend", "lorc/daemon-skull", "#8b1a1a"),
    ("giant", "delapouite/giant", "#6d5a3f"),
    ("humanoid", "delapouite/person", "#3b6ea5"),
    ("monstrosity", "lorc/monster-grasp", "#5a7d2a"),
    ("ooze", "lorc/gooey-daemon", "#3a9e9e"),
    ("plant", "lorc/vine-flower", "#3f7f3a"),
    ("undead", "lorc/skull-crossed-bones", "#4b4f63"),
    ("monster", "lorc/beast-eye", "#7a4b8c"),
]


def icon_paths(svg_text):
    # The files draw a black square first; keep only the white icon
    paths = re.findall(r'<path[^>]*fill="#fff"[^>]*/>', svg_text)
    return "".join(p.replace('fill="#fff"', 'fill="#ffffff"') for p in paths)


def darker(hex_color, f=0.6):
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (1, 3, 5))
    return "#%02x%02x%02x" % (int(r * f), int(g * f), int(b * f))


def token_svg(icon, color):
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<circle cx="128" cy="128" r="124" fill="{darker(color, 0.55)}"/>
<circle cx="128" cy="128" r="114" fill="{color}"/>
<g transform="translate(48 48) scale(0.3125)">{icon}</g>
</svg>"""


def main():
    src, dest = sys.argv[1], sys.argv[2]
    os.makedirs(dest, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        page = browser.new_page(viewport={"width": 256, "height": 256})
        for name, icon, color in TYPES:
            svg = token_svg(icon_paths(open(os.path.join(src, icon + ".svg")).read()), color)
            page.set_content(f"<html><body style='margin:0;background:transparent'>{svg}</body></html>")
            page.screenshot(path=os.path.join(dest, f"{name}.png"), omit_background=True, clip={"x": 0, "y": 0, "width": 256, "height": 256})
            print(name)
        browser.close()


if __name__ == "__main__":
    main()
