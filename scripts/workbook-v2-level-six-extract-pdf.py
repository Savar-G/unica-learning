import json
import re
import sys

import pymupdf

INK_DPI = 300
INK_SCALE = INK_DPI / 72
MIXED_NUMBER = re.compile(r"(?<![\d./])(\d+)[ \u00a0\u202f\u2007]*(\d+[/⁄]\d+)(?!\d)")


def ink_right(pixmap, origin, bounds):
    left = max(0, int(origin[0] * INK_SCALE))
    right = min(pixmap.width, int(bounds[2] * INK_SCALE) + 1)
    top = max(0, int(bounds[1] * INK_SCALE))
    bottom = min(pixmap.height, int(bounds[3] * INK_SCALE) + 1)
    samples = pixmap.samples_mv
    for x in range(right - 1, left - 1, -1):
        if any(samples[y * pixmap.stride + x] < 128 for y in range(top, bottom)):
            return (x + 1) / INK_SCALE
    return None


def line_facts(line):
    chars = [char for span in line["spans"] for char in span["chars"]]
    text = "".join(char["c"] for char in chars)
    mixed = []
    for match in MIXED_NUMBER.finditer(text):
        whole = chars[match.end(1) - 1]
        numerator = chars[match.start(2)]
        if match.end(1) < match.start(2):
            mixed.append({"text": match[0], "gap": numerator["bbox"][0] - whole["bbox"][2]})
    return {
        "text": text,
        "bounds": line["bbox"],
        "spans": [{"text": "".join(char["c"] for char in span["chars"]),
                   "font": span["font"], "bounds": span["bbox"]} for span in line["spans"]],
        **({"mixedNumbers": mixed} if mixed else {}),
    }


with pymupdf.open(sys.argv[1]) as document:
    faces=[]
    for number, page in enumerate(document, 1):
        lines = [
            line_facts(line)
            for block in page.get_text("rawdict", flags=pymupdf.TEXTFLAGS_TEXT)["blocks"]
            for line in block.get("lines", [])
        ]
        marks = [
            (origin, bbox)
            for span in page.get_texttrace()
            for codepoint, _, origin, bbox in span["chars"] if codepoint == ord("=")
        ]
        equals = []
        if marks:
            raster = page.get_pixmap(dpi=INK_DPI, colorspace=pymupdf.csGRAY)
            for origin, bounds in marks:
                ink = ink_right(raster, origin, bounds)
                equals.append({"x": origin[0], "baseline": origin[1], "advanceRight": bounds[2],
                               **({"inkRight": ink} if ink is not None else {})})
        outlines = [
            {"bounds": list(path["rect"]), "stroke": path["width"]}
            for path in page.get_drawings()
            if "s" in path["type"] and path["width"] and path["rect"].width > 20 and path["rect"].height > 5
        ]
        faces.append({"page":number, "lines":lines, "equals":equals, "outlines":outlines})
    assert len(faces) == 400
    json.dump(faces, sys.stdout, separators=(",",":"))
