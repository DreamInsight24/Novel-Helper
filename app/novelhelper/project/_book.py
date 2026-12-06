# Copyright (C) 2026 DreamInsight24 and NovelHelper contributors
#
# SPDX-License-Identifier: GPL-3.0-or-later
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

"""Whole-book export: one formatted file from the chapter folder."""
from __future__ import annotations

import io
import re
from pathlib import Path
import zipfile
from xml.sax.saxutils import escape

from ..localization import t
from ..store import active_novel_id, io_out, out_dir, read_novel
from ._outputs import list_chapters
from ._paths import read_text, safe_rel

FORMATS = {"txt": ".txt", "md": ".md", "docx": ".docx"}
_WINDOWS_RESERVED = {
    "CON", "PRN", "AUX", "NUL",
    *[f"COM{i}" for i in range(1, 10)],
    *[f"LPT{i}" for i in range(1, 10)],
}
_HEADING = re.compile(r"^0*(\d+)\s*[-_—–.、,，:：\s]+\s*(.+)$")
_PARAGRAPH_BREAK = re.compile(r"\r\n|\r|\n")


def _chapter_records() -> list[dict]:
    """Top-level chapter files in the user's explicit display order."""
    base = out_dir().resolve()
    records = []
    for entry in list_chapters():
        path = Path(entry.get("path") or "")
        if not path.is_absolute():
            path = safe_rel(str(path))
        path = path.resolve()
        if path.parent != base or path.suffix.lower() not in (".md", ".txt"):
            continue
        text = read_text(path)
        records.append({
            "name": str(entry.get("name") or path.name),
            "heading": _chapter_heading(str(entry.get("name") or path.name)),
            "paragraphs": _paragraphs(text),
        })
    return records


def _paragraphs(text: str) -> list[str]:
    return [line.strip() for line in _PARAGRAPH_BREAK.split(text or "") if line.strip()]


def _chapter_heading(filename: str) -> str:
    stem = re.sub(r"\.(md|txt)$", "", str(filename or ""), flags=re.IGNORECASE).strip()
    match = _HEADING.match(stem)
    if match:
        title = match.group(2).strip()
        if title:
            return t("book.chapter_heading", number=match.group(1), title=title)
    return stem or t("book.untitled_chapter")


def _front_matter(novel: dict) -> dict:
    title = str(novel.get("title") or "").strip() or t("book.untitled")
    author = str(novel.get("author") or "").strip()
    description = str(novel.get("description") or "").strip()
    return {"title": title, "author": author, "description": description}


def _text_body(novel: dict, chapters: list[dict]) -> str:
    front = _front_matter(novel)
    lines = [front["title"]]
    if front["author"]:
        lines.append(t("book.author_line", author=front["author"]))
    if front["description"]:
        lines.extend(["", front["description"]])
    lines.append("")
    for chapter in chapters:
        if not chapter["paragraphs"]:
            continue
        lines.extend([chapter["heading"], ""])
        lines.extend("　　" + paragraph for paragraph in chapter["paragraphs"])
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def _markdown_body(novel: dict, chapters: list[dict]) -> str:
    front = _front_matter(novel)
    lines = [f"# {front['title']}", ""]
    if front["author"]:
        lines.extend([f"*{t('book.author_line', author=front['author'])}*", ""])
    if front["description"]:
        lines.extend(f"> {line.strip()}" for line in _PARAGRAPH_BREAK.split(front["description"]) if line.strip())
        lines.append("")
    for chapter in chapters:
        if not chapter["paragraphs"]:
            continue
        lines.extend([f"## {chapter['heading']}", ""])
        for paragraph in chapter["paragraphs"]:
            lines.extend([paragraph, ""])
    return "\n".join(lines).rstrip() + "\n"


def _run(text: str, *, bold: bool = False, size: int = 24, color: str = "",
         italic: bool = False, font: str = "宋体") -> str:
    props = [f'<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="{font}"/>']
    if bold:
        props.append("<w:b/><w:bCs/>")
    if italic:
        props.append("<w:i/><w:iCs/>")
    props.append(f'<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>')
    if color:
        props.append(f'<w:color w:val="{color}"/>')
    return "<w:r><w:rPr>" + "".join(props) + "</w:rPr>" + \
        f'<w:t xml:space="preserve">{escape(text)}</w:t></w:r>'


def _paragraph(runs: str, *, align: str = "", before: int = 0, after: int = 0,
               line: str = "", first_indent: bool = False,
               keep_next: bool = False, page_break: bool = False) -> str:
    props = []
    if keep_next:
        props.append("<w:keepNext/>")
    if page_break:
        props.append("<w:pageBreakBefore/>")
    spacing = f'<w:spacing w:before="{before}" w:after="{after}"'
    if line:
        spacing += f' w:line="{line}" w:lineRule="auto"'
    props.append(spacing + "/>")
    if first_indent:
        props.append('<w:ind w:firstLine="480" w:firstLineChars="200"/>')
    if align:
        props.append(f'<w:jc w:val="{align}"/>')
    return "<w:p><w:pPr>" + "".join(props) + "</w:pPr>" + runs + "</w:p>"


def _docx_parts(novel: dict, chapters: list[dict]) -> dict[str, bytes]:
    front = _front_matter(novel)
    body = [
        _paragraph(_run(front["title"], bold=True, size=44, font="黑体"),
                   align="center", before=2200, after=240),
    ]
    if front["author"]:
        body.append(_paragraph(_run(t("book.author_line", author=front["author"]), size=24, color="595959"),
                               align="center", after=120))
    for line in _PARAGRAPH_BREAK.split(front["description"]):
        if line.strip():
            body.append(_paragraph(_run(line.strip(), size=21, color="595959", italic=True),
                                   align="center", after=60, line="300"))
    for chapter in chapters:
        if not chapter["paragraphs"]:
            continue
        body.append(_paragraph(_run(chapter["heading"], bold=True, size=32, font="黑体"),
                               before=240, after=240, keep_next=True, page_break=True))
        for paragraph in chapter["paragraphs"]:
            body.append(_paragraph(_run(paragraph, size=24), line="360", after=120, first_indent=True))
    document = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>" + "".join(body) +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" '
        'w:header="851" w:footer="992" w:gutter="0"/></w:sectPr>'
        "</w:body></w:document>"
    )
    styles = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Times New Roman" '
        'w:hAnsi="Times New Roman" w:eastAsia="宋体"/><w:sz w:val="24"/></w:rPr></w:rPrDefault>'
        '<w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="360" w:lineRule="auto"/>'
        "</w:pPr></w:pPrDefault></w:docDefaults>"
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal">'
        '<w:name w:val="Normal"/></w:style></w:styles>'
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        '<Override PartName="/docProps/core.xml" '
        'ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        '<Override PartName="/docProps/app.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        "</Types>"
    )
    root_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="word/document.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" '
        'Target="docProps/core.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" '
        'Target="docProps/app.xml"/>'
        "</Relationships>"
    )
    document_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" '
        'Target="styles.xml"/></Relationships>'
    )
    core = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" '
        'xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        f"<dc:title>{escape(front['title'])}</dc:title>"
        f"<dc:creator>{escape(front['author'])}</dc:creator>"
        "<cp:lastModifiedBy>NovelHelper</cp:lastModifiedBy>"
        "</cp:coreProperties>"
    )
    app = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        "<Application>NovelHelper</Application></Properties>"
    )
    return {
        "[Content_Types].xml": content_types.encode(),
        "_rels/.rels": root_rels.encode(),
        "docProps/core.xml": core.encode(),
        "docProps/app.xml": app.encode(),
        "word/document.xml": document.encode(),
        "word/styles.xml": styles.encode(),
        "word/_rels/document.xml.rels": document_rels.encode(),
    }


def _docx_bytes(novel: dict, chapters: list[dict]) -> bytes:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, content in _docx_parts(novel, chapters).items():
            archive.writestr(name, content)
    return buffer.getvalue()


def _book_stem(title: str) -> str:
    stem = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(title or "")).strip(" .")
    stem = re.sub(r"\.(txt|md|docx)$", "", stem, flags=re.IGNORECASE)[:80].strip(" .")
    if stem.upper() in _WINDOWS_RESERVED:
        stem = "_" + stem
    return stem or t("book.untitled")


def _write_unique(path: Path, payload: bytes) -> Path:
    index = 0
    while True:
        candidate = path if not index else path.with_name(f"{path.stem}_{index}{path.suffix}")
        try:
            stream = candidate.open("xb")
        except FileExistsError:
            index += 1
            continue
        try:
            with stream:
                stream.write(payload)
        except BaseException:
            candidate.unlink(missing_ok=True)
            raise
        return candidate


def export_book(fmt: str = "txt") -> Path:
    """Merge every chapter into one formatted TXT, Markdown or Word file."""
    fmt = str(fmt or "txt").lower()
    if fmt not in FORMATS:
        raise ValueError(t("errors.book_format"))
    novel = read_novel(active_novel_id()) or {}
    chapters = _chapter_records()
    if not any(chapter["paragraphs"] for chapter in chapters):
        raise ValueError(t("errors.book_empty"))
    front = _front_matter(novel)
    if fmt == "txt":
        payload = _text_body(novel, chapters).encode("utf-8")
    elif fmt == "md":
        payload = _markdown_body(novel, chapters).encode("utf-8")
    else:
        payload = _docx_bytes(novel, chapters)
    target_dir = io_out()
    target_dir.mkdir(parents=True, exist_ok=True)
    target = target_dir / (_book_stem(front["title"]) + FORMATS[fmt])
    return _write_unique(target, payload)
