import hashlib
import io
import json
import math
import random
import shutil
import struct
import sys
from collections import Counter
from pathlib import Path

try:
    import brotli  # noqa: F401  (utilise par fontTools pour le woff2)
    from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.cu2quPen import Cu2QuPen
    from fontTools.pens.recordingPen import DecomposingRecordingPen
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    from fontTools.ttLib import TTFont
except ImportError as error:
    sys.exit(f"Module Python manquant ({error.name}). Lancer : python -m pip install fonttools brotli")

FORMAT = 2
STATES = 4
JITTER = 0.006    # fraction de cadratin (invisible)
SPACES = " \u00a0"

rng = random.SystemRandom()


def redraw(glyphs, name, amp):
    """Contour legerement deplace : deux exemplaires n'ont jamais les memes points."""
    quads = DecomposingRecordingPen(glyphs)
    glyphs[name].draw(Cu2QuPen(quads, 1.0) if glyphs[name].__class__.__name__ == "_TTGlyphCFF" else quads)
    pen = TTGlyphPen(None)
    move = lambda p: p and (round(p[0] + rng.uniform(-amp, amp)), round(p[1] + rng.uniform(-amp, amp)))
    for op, args in quads.value:
        getattr(pen, op)(*[move(p) for p in args])
    return pen.glyph()


def scramble(text, font_path, target_slots):
    src = TTFont(font_path)
    glyphs, cmap = src.getGlyphSet(), src.getBestCmap()
    upm = src["head"].unitsPerEm
    freq = Counter(c for c in text if c not in SPACES)
    letters = sorted(freq)
    missing = [c for c in letters if ord(c) not in cmap]
    if missing:
        sys.exit(f"{font_path.name} ne contient pas : {' '.join(missing)}")

    total = sum(freq.values())
    slots = [c for c in letters for _ in range(max(2, math.ceil(target_slots * freq[c] / total)))]
    points = rng.sample(range(0xE000, 0xF8FF), len(slots))

    # tables[etat][code] = (lettre, exemplaire du dessin)
    tables = []
    for _ in range(STATES):
        row = slots[:]
        rng.shuffle(row)
        tables.append([(c, rng.randrange(2 * STATES)) for c in row])
    drawn = sorted({entry for row in tables for entry in row})
    rng.shuffle(drawn)
    name_of = {entry: f"g{i}" for i, entry in enumerate(drawn)}
    state_of = {entry: rng.randrange(STATES) for entry in drawn}

    blank = TTGlyphPen(None).glyph()
    space_width = glyphs[cmap[32]].width
    order, shapes, widths = [".notdef", "space"], {".notdef": blank, "space": blank}, {".notdef": space_width, "space": space_width}

    def add(name, char):
        source = cmap[ord(char)]
        order.append(name)
        shapes[name] = redraw(glyphs, source, JITTER * upm)
        widths[name] = glyphs[source].width

    for entry in drawn:
        add(name_of[entry], entry[0])
    codes = [f"c{i}" for i in range(len(slots))]
    for code in codes: # GSUB
        add(code, rng.choice(letters))

    fb = FontBuilder(upm, isTTF=True)
    fb.setupGlyphOrder(order)
    fb.setupCharacterMap({32: "space", 0xA0: "space", **dict(zip(points, codes))})
    fb.setupGlyf(shapes)
    fb.setupHorizontalMetrics({n: (round(widths[n]), getattr(fb.font["glyf"][n], "xMin", 0)) for n in order})
    hhea, os2 = src["hhea"], src["OS/2"]
    fb.setupHorizontalHeader(ascent=hhea.ascent, descent=hhea.descent, lineGap=hhea.lineGap)
    fb.setupNameTable({"familyName": "x", "styleName": "Regular"})
    fb.setupOS2(sTypoAscender=os2.sTypoAscender, sTypoDescender=os2.sTypoDescender, sTypoLineGap=os2.sTypoLineGap,
                usWinAscent=os2.usWinAscent, usWinDescent=os2.usWinDescent, fsSelection=os2.fsSelection & 0x80 | 0x40, version=4)
    fb.setupPost(keepGlyphNames=False)

    rules = ["languagesystem DFLT dflt;", f"@C=[{' '.join(codes)}];"]
    for s, row in enumerate(tables):
        rules.append(f"lookup S{s} {{{''.join(f'sub {c} by {name_of[e]};' for c, e in zip(codes, row))}}} S{s};")
    rules.append("feature ccmp { lookup X {")
    for s in range(1, STATES):
        before = [name_of[e] for e in drawn if state_of[e] == s]
        if before:
            rules.append(f"sub [{' '.join(before)}] @C' lookup S{s};")
    rules.append("sub @C' lookup S0; } X; } ccmp;")
    addOpenTypeFeaturesFromString(fb.font, "\n".join(rules))

    out, state = [], 0
    for char in text:
        if char in SPACES:
            out.append(char)
            state = 0
            continue
        i = rng.choice([i for i, e in enumerate(tables[state]) if e[0] == char])
        out.append(chr(points[i]))
        state = state_of[tables[state][i]]

    fb.font.flavor = "woff2"
    buffer = io.BytesIO()
    fb.font.save(buffer)
    return "".join(out), buffer.getvalue()


def read_blocks(path):
    for raw in path.read_text(encoding="utf-8-sig").replace("\r\n", "\n").split("\n\n"):
        lines = [line.strip(" \t") for line in raw.strip("\n").split("\n") if line.strip(" \t")]
        if not lines:
            continue
        kind = "quote" if lines[0].startswith(">") else "p"
        yield kind, " ".join(line.removeprefix(">").strip(" ") for line in lines)


def fingerprint(source, config):
    """Change des que le texte, les reglages ou une police changent."""
    digest = hashlib.sha256(source.read_bytes().replace(b"\r\n", b"\n"))
    digest.update(json.dumps([FORMAT, config["variants"], config["slots"]]).encode())
    for kind in sorted(config["fonts"]):
        digest.update(kind.encode() + Path(config["fonts"][kind]).read_bytes())
    return digest.hexdigest()


def main():
    config = json.loads(sys.argv[1])
    source_dir, output = Path(config["source"]), Path(config["output"])
    lock_path, manifest_path = source_dir / ".lock.json", Path(config["manifest"])
    load = lambda path: json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    lock, known = load(lock_path), load(manifest_path).get("docs", {})

    docs, prints = {}, {}
    for source in sorted(source_dir.glob("*.md")):
        name, folder = source.stem, output / source.stem
        prints[name] = fingerprint(source, config)
        expected = len(known.get(name, {}).get("blocks", [])) * config["variants"]
        if not config["force"] and lock.get(name) == prints[name] and expected and len(list(folder.glob("*.bin"))) == expected:
            docs[name] = known[name]
            print(f"{name} : inchange")
            continue

        blocks = list(read_blocks(source))
        if not blocks:
            sys.exit(f"{source.name} est vide")
        if folder.exists():
            shutil.rmtree(folder)
        folder.mkdir(parents=True)
        size = 0
        for i, (kind, text) in enumerate(blocks):
            for v in range(config["variants"]):
                cipher, font = scramble(text, Path(config["fonts"].get(kind) or config["fonts"]["p"]), config["slots"])
                data = cipher.encode()
                size += (folder / f"{i}-{v}.bin").write_bytes(struct.pack(">I", len(data)) + data + font)
        docs[name] = {"variants": config["variants"], "blocks": [{"kind": k, "length": len(t)} for k, t in blocks]}
        print(f"{name} : {len(blocks)} blocs x {config['variants']} variantes, {size / 1024:.0f} Ko")

    for name in known.keys() - docs.keys():
        if (output / name).is_dir():
            shutil.rmtree(output / name)
            print(f"{name} : retire")

    manifest = {"apiBase": config["apiBase"], "assetBase": config["assetBase"], "docs": docs}
    write = lambda path, data: path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8", newline="\n")
    write(manifest_path, manifest)
    write(lock_path, prints)


if __name__ == "__main__":
    main()
