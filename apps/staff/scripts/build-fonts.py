#!/usr/bin/env python3
"""앱에 심는 글꼴 세 개(FoldySansKR · FoldySansJP · FoldyMono)를 만든다. 실행 방법은 README 「글꼴」.

    python -I scripts/build-fonts.py <원본을 받을 빈 폴더>      # fonttools==4.60.1

웹(src/app/layout.tsx · globals.css)의 순서를 글꼴 하나에 담는다.
  KR: Geist(라틴 · 숫자) → Noto Sans KR → Noto Sans JP
  JP: Geist(라틴 · 숫자) → Noto Sans JP → Noto Sans KR
  Mono: Geist Mono 의 숫자 · 콜론 · 줄표만(경과 시간 · 시각)
굵기는 가변 축 하나(wght 400~700). 세로 치수는 Geist 것 — 웹에서 줄의 기준이 되는 글꼴과 같다.
여기 없는 글자(이모지 · 간체 · 태국어 …)는 넣지 않는다. 기기 글꼴로 넘어간다.
"""
import copy
import hashlib
import sys
import unicodedata
import urllib.request
from pathlib import Path

import fontTools
from fontTools import subset
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable
from fontTools.ttLib.tables.TupleVariation import TupleVariation
from fontTools.varLib.builder import buildVarRegion
from fontTools.varLib.hvar import add_HVAR
from fontTools.varLib.instancer import instantiateVariableFont

FONTTOOLS = "4.60.1"
COMMIT = "ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9"
BASE = f"https://raw.githubusercontent.com/google/fonts/{COMMIT}/ofl"
SOURCES = {
    "geist": ("geist/Geist%5Bwght%5D.ttf", "73894e0448cae90a92b6c2f8732b7bb9acb7b94c418bff559dad4a18e1de9659"),
    "kr": ("notosanskr/NotoSansKR%5Bwght%5D.ttf", "194018e6b2b293a7964f037b25c0249ce1418bc9ab3c971060a03aa57861e252"),
    "mono": ("geistmono/GeistMono%5Bwght%5D.ttf", "d00e590b8eb3a59acc329b2d044fd143ae935090b7da33199ebee27cc7de8196"),
    "jp": ("notosansjp/NotoSansJP%5Bwght%5D.ttf", "c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f"),
}
LICENSES = {
    # Geist Mono 의 OFL.txt 는 Geist 것과 같은 파일이다(같은 저장소 · 이름 예약 없음).
    "OFL-Geist.txt": ("geist/OFL.txt", "1781d2806a07d91c4edf4740b88449fab7d0eadad53f7c351b94cd4d4eb8c00f"),
    "OFL-NotoSansKR.txt": ("notosanskr/OFL.txt", "1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9"),
    "OFL-NotoSansJP.txt": ("notosansjp/OFL.txt", "1c05c68c34f9708415aada51f17e1b0092d2cea709bf4a94cd38114f9e73d7d9"),
}
OUT = Path(__file__).resolve().parent.parent / "assets" / "fonts"
VERSION = "1.000"
WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold"}


def spans(text):
    out = set()
    for part in text.split():
        a, _, b = part.partition("-")
        out.update(range(int(a, 16), int(b or a, 16) + 1))
    return out


# 웹이 Geist 를 쓰는 글자 — Google Fonts 가 Geist 에 매기는 unicode-range 와 같다(→ ○ ① 등은 웹에서도 Noto).
GEIST_CHARS = spans(
    "0000-02FF 0300-0301 0303-0304 0308-0309 0323 0329 0400-052F 1C80-1C8A 1D00-1DBF 1E00-1EFF 2000-206F "
    "20A0-20C4 2113 2116 2122 2191 2193 2212 2215 2C60-2C7F 2DE0-2DFF A640-A69F A720-A7FF FE2E-FE2F FEFF FFFD"
)
MONO_CHARS = {ord(c) for c in "0123456789: -–—"}
HANGUL = spans("AC00-D7A3")
# 이어 쓰는 자모 · 세로쓰기 모양은 뺀다(풀어 쓴 한글은 기기가 한 글자로 모아 그린다).
SKIP = spans(
    "0000-001F 007F-009F 1100-11FF A960-A97F D7B0-D7FF FE10-FE1F FE30-FE4F FE00-FE0F E000-F8FF "
    # 이모지로 그려야 하는 글자(Unicode Emoji_Presentation 의 BMP 부분) — 넣으면 흑백으로 나온다.
    "231A-231B 23E9-23EC 23F0 23F3 25FD-25FE 2614-2615 2648-2653 267F 2693 26A1 26AA-26AB 26BD-26BE 26C4-26C5 "
    "26CE 26D4 26EA 26F2-26F3 26F5 26FA 26FD 2705 270A-270B 2728 274C 274E 2753-2755 2757 2795-2797 27B0 27BF "
    "2B1B-2B1C 2B50 2B55"
)


def euc(codec, first, last):
    out = set()
    for row in range(first, last + 1):
        for cell in range(1, 95):
            try:
                out.add(ord(bytes([row + 0xA0, cell + 0xA0]).decode(codec)))
            except UnicodeDecodeError:
                pass
    return out


def is_han(c):
    return 0x3400 <= c < 0xA000 or 0xF900 <= c < 0xFB00 or c >= 0x20000


def cp932_extra():
    """Windows 일본어의 확장 한자 — 髙 · 﨑 처럼 사람 이름에 흔한데 JIS 제1 · 2수준에는 없다."""
    out = set()
    for lead in (0xFA, 0xFB, 0xFC):
        for trail in range(0x40, 0xFD):
            try:
                out.add(ord(bytes([lead, trail]).decode("cp932")))
            except UnicodeDecodeError:
                pass
    return {c for c in out if is_han(c)}


JIS_KANJI = euc("euc_jp", 16, 84) | cp932_extra()  # 제1 · 2수준 6,355자(상용 한자 · 인명 한자 대부분 포함) + 확장 한자
KS_HANJA = euc("euc_kr", 42, 93)  # 한국 한자 4,888자(같은 글자의 호환용 번호 포함)
KS_HANJA |= {ord(unicodedata.normalize("NFC", chr(c))) for c in KS_HANJA}
KS_HANGUL = euc("euc_kr", 16, 40)  # 자주 쓰는 한글 2,350자


def download(url_path, sha, folder):
    target = folder / url_path.replace("/", "_").replace("%5B", "-").replace("%5D", "")
    if not target.exists():
        with urllib.request.urlopen(f"{BASE}/{url_path}", timeout=120) as response:
            target.write_bytes(response.read())
    data = target.read_bytes()
    if hashlib.sha256(data).hexdigest() != sha:
        raise SystemExit(f"체크섬이 다르다: {url_path}")
    return target


def subset_font(font, chars, features):
    options = subset.Options()
    options.layout_features = features
    options.hinting = False
    options.notdef_outline = True
    options.glyph_names = False
    options.drop_tables += ["vhea", "vmtx", "BASE", "STAT", "MVAR", "HVAR", "meta", "prep", "gasp"]
    if not features:
        options.drop_tables += ["GSUB", "GPOS", "GDEF"]
    worker = subset.Subsetter(options)
    worker.populate(unicodes=chars)
    worker.subset(font)
    return font


def load(path):
    font = instantiateVariableFont(TTFont(path), {"wght": (400, 400, 700)})
    for glyph in font.getGlyphOrder():
        font["gvar"].variations.setdefault(glyph, [])  # 굵기에 따라 안 변하는 글자는 빠져 있다.
    return font


def bend_to(font, avar):
    """Geist 의 굵기 축은 곧은 선, Noto 는 avar 로 휘어 있다. 축은 하나뿐이니 Geist 쪽 변화량을 Noto 축에 맞춰 휜다."""
    knees = [(k, v) for k, v in avar.items() if 0 < k < 1]
    assert len(knees) == 1, knees
    at, peak = knees[0]
    factor = at - peak
    for name, variations in font["gvar"].variations.items():
        extra = []
        for variation in variations:
            assert variation.axes == {"wght": (0, 1.0, 1.0)}, variation.axes
            # 점을 생략하면(None) 이웃에서 채워지므로 그대로 두면 된다 — 모든 값이 같은 비율이라 결과도 같은 비율이다.
            deltas = [None if d is None else (round(d[0] * factor), round(d[1] * factor)) for d in variation.coordinates]
            if any(d and d != (0, 0) for d in deltas):
                extra.append(TupleVariation({"wght": (0, peak, 1.0)}, deltas))
        variations.extend(extra)
    store = font["GDEF"].table.VarStore
    regions = store.VarRegionList
    assert len(regions.Region) == 1
    regions.Region.append(buildVarRegion({"wght": (0, peak, 1.0)}, ["wght"]))
    regions.RegionCount = 2
    for data in store.VarData:
        if data.VarRegionIndex != [0]:
            continue
        data.VarRegionIndex = [0, 1]
        data.VarRegionCount = 2
        data.Item = [[row[0], round(row[0] * factor)] for row in data.Item]
        data.calculateNumShorts()


def append(base, donor, chars):
    """donor 의 글자를 base 끝에 붙인다. Noto 는 합성 글자가 없어 윤곽선만 옮기면 된다."""
    cmap = donor.getBestCmap()
    order = list(base.getGlyphOrder())
    added = {}
    for char in sorted(chars & set(cmap)):
        source = cmap[char]
        if source not in added:
            glyph = donor["glyf"][source]
            assert not glyph.isComposite(), source
            name = f"n{len(order):05d}"
            added[source] = name
            order.append(name)
            base["glyf"].glyphs[name] = glyph
            base["hmtx"].metrics[name] = donor["hmtx"].metrics[source]
            base["gvar"].variations[name] = donor["gvar"].variations.get(source, [])
        base_cmap[char] = added[source]
    base.setGlyphOrder(order)
    base["glyf"].glyphOrder = order
    return len(added)


GEIST_NOTICE = "Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font). "
MERGED_NOTICE = (
    GEIST_NOTICE + "Copyright 2014-2021 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. "
    "Modified: merged and subset for the Foldy app."
)


def rename(font, family, notice=MERGED_NOTICE):
    """OFL 의 이름 예약(Adobe 「Source」)과 원본 이름을 피해 새 이름을 쓴다. 저작권 · 라이선스 표시는 남긴다."""
    ps = family.replace(" ", "")
    name = font["name"]
    name.names = []

    def put(text, name_id=None):
        if name_id is None:
            name_id = name._findUnusedNameID()
        name.setName(text, name_id, 3, 1, 0x409)
        return name_id

    put(notice, 0)
    put(family, 1)
    put("Regular", 2)
    put(f"{VERSION};FOLDY;{ps}-Regular", 3)
    put(family, 4)
    put(f"Version {VERSION}", 5)
    put(f"{ps}-Regular", 6)
    put("This Font Software is licensed under the SIL Open Font License, Version 1.1.", 13)
    put("https://openfontlicense.org", 14)
    axis = font["fvar"].axes[0]
    axis.axisNameID = put("Weight")
    instance_type = type(font["fvar"].instances[0])
    font["fvar"].instances = []
    for weight, style in WEIGHTS.items():
        instance = instance_type()
        instance.coordinates = {"wght": float(weight)}
        instance.subfamilyNameID = 2 if weight == 400 else put(style)
        instance.postscriptNameID = 6 if weight == 400 else put(f"{ps}-{style}")
        font["fvar"].instances.append(instance)


def write_cmap(font, chars):
    cmap = newTable("cmap")
    cmap.tableVersion = 0
    cmap.tables = []
    for fmt, platform, encoding, top in ((4, 3, 1, 0xFFFF), (12, 3, 10, 0x10FFFF)):
        table = CmapSubtable.newSubtable(fmt)
        table.platformID, table.platEncID, table.language = platform, encoding, 0
        table.cmap = {c: g for c, g in chars.items() if c <= top}
        cmap.tables.append(table)
    font["cmap"] = cmap


def finish(font, family, chars, note=""):
    font["post"].formatType = 3.0
    os2 = font["OS/2"]
    os2.fsSelection |= 1 << 7  # USE_TYPO_METRICS — hhea · typo 가 같은 값이다.
    os2.recalcUnicodeRanges(font)
    os2.recalcCodePageRanges(font)
    font["head"].fontRevision = float(VERSION)
    # 같은 입력이면 언제 만들어도 같은 파일.
    font.recalcTimestamp = False
    font["head"].created = font["head"].modified = 3849206400
    path = OUT / f"{family.replace(' ', '')}.ttf"
    font.save(path)
    print(f"{path.name}  {path.stat().st_size:,} bytes  글자 {len(chars):,}{note}  sha256 {hashlib.sha256(path.read_bytes()).hexdigest()}")


def build_mono(family, source):
    # 폭이 모두 같아 굵기별 폭 표(HVAR)는 필요 없다.
    font = subset_font(load(source), MONO_CHARS, [])
    chars = dict(font.getBestCmap())
    assert set(chars) == MONO_CHARS and len({font["hmtx"][name][0] for name in chars.values()}) == 1
    write_cmap(font, chars)
    rename(font, family, GEIST_NOTICE + "Modified: subset to digits for the Foldy app.")
    finish(font, family, chars)


base_cmap = {}


def build(family, first, second, second_chars, sources):
    """first = 먼저 쓰는 Noto, second = 거기 없는 글자를 채우는 Noto."""
    global base_cmap
    font = load(sources["geist"])
    main = load(sources[first[0]])
    subset_font(font, GEIST_CHARS & set(font.getBestCmap()), ["ccmp", "locl", "kern", "mark", "mkmk", "liga", "tnum", "pnum"])
    avar = main["avar"].segments["wght"]
    bend_to(font, avar)
    font["avar"] = copy.deepcopy(main["avar"])
    # 글꼴 이름표는 버리지만 순서를 붙여 가려면 모든 표를 먼저 풀어 둔다.
    for tag in list(font.keys()):
        if tag != "GlyphOrder":
            font[tag]
            getattr(font[tag], "ensureDecompiled", lambda **_: None)()
    base_cmap = dict(font.getBestCmap())
    counts = [append(font, main, first[1](set(main.getBestCmap())) - SKIP - set(base_cmap))]
    fill = load(sources[second])
    assert fill["avar"].segments == main["avar"].segments
    counts.append(append(font, fill, second_chars(set(fill.getBestCmap())) - SKIP - set(base_cmap)))

    write_cmap(font, base_cmap)
    rename(font, family)
    add_HVAR(font)
    finish(font, family, base_cmap, f"  붙인 모양 {counts}")


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    if fontTools.version != FONTTOOLS:
        raise SystemExit(f"fonttools=={FONTTOOLS} 이 필요하다(지금 {fontTools.version})")
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    sources = {key: download(path, sha, folder) for key, (path, sha) in SOURCES.items()}
    for name, (path, sha) in LICENSES.items():
        (OUT / name).write_bytes(download(path, sha, folder).read_bytes())

    def symbols(chars):
        return {c for c in chars if not is_han(c) and c not in HANGUL and c < 0x1F000}

    # 일본어 파일의 한글은 자주 쓰는 2,350자만 — 전체를 넣으면 두 파일 합이 15MB 를 넘는다.
    han = lambda chars: chars & (JIS_KANJI | KS_HANJA)
    build_mono("Foldy Mono", sources["mono"])
    build("Foldy Sans KR", ("kr", lambda c: symbols(c) | HANGUL | han(c)), "jp", lambda c: symbols(c) | han(c), sources)
    build("Foldy Sans JP", ("jp", lambda c: symbols(c) | (c & JIS_KANJI)), "kr", lambda c: symbols(c) | KS_HANGUL, sources)


if __name__ == "__main__":
    main()
