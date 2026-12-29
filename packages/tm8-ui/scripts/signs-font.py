#!/usr/bin/env python3
"""Draw the signs the app types as characters and no font of ours has: public/fonts/Signs.woff2.

A label such as "＋ Attach" is one string. The plus in it is U+FF0B, which neither Hanken Grotesk nor JetBrains Mono
holds, so a browser takes it from another font of the machine, and where none has it a person sees an empty square.
`src/styles/fonts.css` hangs this file under the names of our own fonts, for these characters only: every place that
types one of them gets the drawn sign, in its own size and colour, without a change there.

In here is what a plain Linux machine (DejaVu, Noto Sans, Liberation) cannot draw. Arrows, ticks and small triangles are
on every machine and stay with it.

    python3 scripts/signs-font.py          # writes the file, prints the unicode-range for fonts.css

Needs fonttools and brotli (dev only).
"""
from __future__ import annotations

from math import cos, hypot, pi, sin
from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

OUT = Path(__file__).resolve().parent.parent / 'public' / 'fonts' / 'Signs.woff2'

# In thousandths of the letter size, up from the line. The heights of a line are those of Hanken Grotesk, so no line grows.
# To the right a sign keeps more room than to the left, because a word follows it, often without a space.
WIDE, UP, DOWN = 760, 1000, 303
X, Y, R, S = 300, 310, 235, 70  # as drawn below: the middle of a sign, how far it reaches from there, how thick a stroke is
MIDDLE, GROW = (350, 325), 1.13  # where that middle goes, beside a capital letter, and how much larger the sign gets


def shape(points, hole=False):
    """One outline. Outer ones all run one way and holes the other, so what overlaps is filled and a hole is not."""
    area = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1]))
    return [(p, True) for p in (points if (area < 0) != hole else points[::-1])]


def bar(x1, y1, x2, y2, w=S):
    dx, dy = (y1 - y2) / hypot(x2 - x1, y2 - y1) * w / 2, (x2 - x1) / hypot(x2 - x1, y2 - y1) * w / 2
    return shape([(x1 + dx, y1 + dy), (x2 + dx, y2 + dy), (x2 - dx, y2 - dy), (x1 - dx, y1 - dy)])


def disc(x, y, r, hole=False):
    """Eight curves: every other point lies outside the circle and only pulls."""
    turn = 1 if hole else -1
    at = [(r if i % 2 == 0 else r / cos(pi / 8), turn * i * pi / 8) for i in range(16)]
    return [((x + q * cos(a), y + q * sin(a)), i % 2 == 0) for i, (q, a) in enumerate(at)]


def ring(x, y, r, w=S):
    return [disc(x, y, r), disc(x, y, r - w, hole=True)]


def frame(points, inner):
    return [shape(points), shape(inner, hole=True)]


def box(x1, y1, x2, y2):
    return [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]


def round_about(n, r1, r2, w=S, start=0.0):
    turns = [start + i * 2 * pi / n for i in range(n)]
    return [bar(X + r1 * cos(a), Y + r1 * sin(a), X + r2 * cos(a), Y + r2 * sin(a), w) for a in turns]


def fork(up):
    flip = (lambda y: y) if up else (lambda y: 2 * Y - y)
    return [bar(X, flip(Y - R), X, flip(Y)), bar(X, flip(Y), X - 190, flip(Y + R)), bar(X, flip(Y), X + 190, flip(Y + R)), disc(X, Y, S / 2)]


h = S / 2
SHIELD = [(300, 575), (505, 500), (505, 300), (455, 165), (300, 45), (145, 165), (95, 300), (95, 500)]
SIGNS = {
    '＋': [shape([(X - h, Y - R), (X + h, Y - R), (X + h, Y - h), (X + R, Y - h), (X + R, Y + h), (X + h, Y + h),
                 (X + h, Y + R), (X - h, Y + R), (X - h, Y + h), (X - R, Y + h), (X - R, Y - h), (X - h, Y - h)])],
    '⚿': [*ring(185, Y, 125), bar(300, Y, 555, Y), bar(440, Y, 440, Y - 125), bar(520, Y, 520, Y - 125)],  # a key
    '⑂': fork(up=True),
    '⑃': fork(up=False),
    '⧉': [*frame(box(215, 75, 535, 395), box(215 + S, 75 + S, 535 - S, 395 - S)),  # two sheets, one behind the other
          bar(65 + h, 225, 65 + h, 545), bar(65, 545 - h, 385, 545 - h), bar(385 - h, 545, 385 - h, 455), bar(65, 225 + h, 155, 225 + h)],
    '⌗': [bar(210, Y - R, 210, Y + R, 56), bar(390, Y - R, 390, Y + R, 56), bar(X - R, 220, X + R, 220, 56), bar(X - R, 400, X + R, 400, 56)],
    '⛭': [*ring(X, Y, 175), *round_about(8, 150, 240, 78)],  # a wheel
    '⦸': [*ring(X, Y, R), bar(X - 145, Y + 145, X + 145, Y - 145)],
    '⌖': [*ring(X, Y, 160), *round_about(4, 90, 245)],  # a sight
    '⛨': [*frame(SHIELD, [(X + (x - X) * 0.68, 318 + (y - 318) * 0.72) for x, y in SHIELD]), bar(X, 210, X, 430, 60), bar(210, 330, 390, 330, 60)],
    '⫼': [bar(x, Y - R, x, Y + R) for x in (120, 300, 480)],
    'ⓘ': [*ring(X, Y, R, 56), bar(X, 185, X, 355, 62), disc(X, 432, 40)],
}


def draw(outlines):
    pen = TTGlyphPen(None)
    for outline in outlines:
        points = [((round(MIDDLE[0] + (x - X) * GROW), round(MIDDLE[1] + (y - Y) * GROW)), on) for (x, y), on in outline]
        pen.moveTo(points[0][0])
        pulls = []
        for point, on in points[1:] + points[:1]:
            pulls.append(point)
            if on:
                pen.lineTo(point) if len(pulls) == 1 else pen.qCurveTo(*pulls)
                pulls = []
        pen.closePath()
    return pen.glyph()


def main():
    names = {ord(sign): f'uni{ord(sign):04X}' for sign in SIGNS}
    order = ['.notdef', *names.values()]
    font = FontBuilder(1000, isTTF=True)
    font.setupGlyphOrder(order)
    font.setupCharacterMap(names)
    font.setupGlyf({'.notdef': TTGlyphPen(None).glyph(), **{names[ord(s)]: draw(o) for s, o in SIGNS.items()}})
    font.setupHorizontalMetrics({name: (WIDE, getattr(font.font['glyf'][name], 'xMin', 0)) for name in order})
    font.setupHorizontalHeader(ascent=UP, descent=-DOWN)
    font.setupOS2(sTypoAscender=UP, sTypoDescender=-DOWN, usWinAscent=UP, usWinDescent=DOWN)
    font.setupNameTable({'familyName': 'tm8 Signs', 'styleName': 'Regular'})
    font.setupPost()
    # The same signs give the same bytes, whenever this runs.
    font.font['head'].created = font.font['head'].modified = 3_880_000_000
    font.font.recalcTimestamp = False
    font.font.flavor = 'woff2'
    font.save(OUT)
    print(f'{OUT.name}: {OUT.stat().st_size} bytes, {len(SIGNS)} signs')
    print('unicode-range:', ', '.join(f'U+{code:04X}' for code in sorted(names)) + ';')


if __name__ == '__main__':
    main()
