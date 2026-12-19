import json
import sys

import pymupdf

with pymupdf.open(sys.argv[1]) as document:
    faces=[]
    for number, page in enumerate(document, 1):
        lines = [
            {
                "text": "".join(span["text"] for span in line["spans"]),
                "bounds": line["bbox"],
                "spans": [
                    {"text": span["text"], "font": span["font"], "bounds": span["bbox"]}
                    for span in line["spans"]
                ],
            }
            for block in page.get_text("dict", flags=pymupdf.TEXTFLAGS_TEXT)["blocks"]
            for line in block.get("lines", [])
        ]
        equals = [
            {"x": origin[0], "baseline": origin[1], "advanceRight": bbox[2]}
            for span in page.get_texttrace()
            for unicode, glyph, origin, bbox in span["chars"] if unicode == ord("=")
        ]
        outlines = [
            {"bounds": list(path["rect"]), "stroke": path["width"]}
            for path in page.get_drawings()
            if "s" in path["type"] and path["width"] and path["rect"].width > 20 and path["rect"].height > 5
        ]
        faces.append({"page":number, "lines":lines, "equals":equals, "outlines":outlines})
    assert len(faces) == 400
    json.dump(faces, sys.stdout, separators=(",",":"))
