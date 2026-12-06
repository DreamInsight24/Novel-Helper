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

"""Whole-book export: order, formatting, formats and unique file names."""
from __future__ import annotations

import os
import sys
import tempfile
from pathlib import Path
import zipfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

failures = 0


def check(name: str, ok: bool, extra: str = "") -> None:
    global failures
    if ok:
        print("PASS", name)
    else:
        failures += 1
        print("FAIL", name, extra)


with tempfile.TemporaryDirectory(prefix="novelhelper_book_") as temp:
    os.environ["NOVELHELPER_HOME"] = temp
    os.environ["NOVELHELPER_DATA"] = str(Path(temp) / "data")
    from novelhelper import project, store

    store.ensure_dirs()
    novel = store.create_novel("雨夜", author="林默", description="一个关于雨夜的故事。", mode="simple")
    store.open_novel(novel["id"])
    one = project.write_chapter("第一段。\n\n第二段。\n", "001-雨夜")
    two = project.write_chapter("潮声响起。\n", "003-潮声")
    plain = project.write_chapter("序章内容。\n", "序章")
    project.reorder_chapters([str(one), str(two), str(plain)])
    # Nested folders must never be merged into the book.
    (store.out_dir() / "plan").mkdir(exist_ok=True)
    (store.out_dir() / "plan" / "plan_001.txt").write_text("写作计划", encoding="utf-8")
    (store.out_dir() / "txt").mkdir(exist_ok=True)
    (store.out_dir() / "txt" / "001-copy.txt").write_text("重复内容", encoding="utf-8")

    txt_path = project.export_book("txt")
    txt = txt_path.read_text(encoding="utf-8")
    check("TXT 文件名使用书名", txt_path.name == "雨夜.txt", txt_path.name)
    check("TXT 书名页含标题/作者/简介",
          txt.startswith("雨夜\n作者：林默\n\n一个关于雨夜的故事。\n"), txt[:60])
    check("TXT 章节标题按文件名编号排版",
          "第 1 章　雨夜" in txt and "第 3 章　潮声" in txt, txt)
    check("TXT 无编号章节保留原名", "\n序章\n" in txt, txt)
    check("TXT 段落首行缩进", "　　第一段。\n　　第二段。" in txt, txt)
    check("TXT 忽略空行与子目录文件",
          "写作计划" not in txt and "重复内容" not in txt and "001-copy" not in txt)
    check("TXT 章节顺序符合章节栏", txt.index("第一段") < txt.index("潮声响起") < txt.index("序章内容"), txt)

    second = project.export_book("txt")
    check("同名导出自动编号", second.name == "雨夜_1.txt", second.name)

    md_path = project.export_book("md")
    md = md_path.read_text(encoding="utf-8")
    check("Markdown 文件名", md_path.name == "雨夜.md", md_path.name)
    check("Markdown 书名是一级标题", md.startswith("# 雨夜\n"), md[:40])
    check("Markdown 章节是二级标题", "## 第 1 章　雨夜" in md and "## 第 3 章　潮声" in md, md)
    check("Markdown 段落之间留空行", "第一段。\n\n第二段。" in md, md)
    check("Markdown 简介使用引用", "> 一个关于雨夜的故事。" in md, md)

    docx_path = project.export_book("docx")
    check("Word 文件名", docx_path.name == "雨夜.docx", docx_path.name)
    with zipfile.ZipFile(docx_path) as archive:
        names = set(archive.namelist())
        document = archive.read("word/document.xml").decode("utf-8")
    check("Word 是合法 zip 且含必要部件",
          {"[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"} <= names, str(names))
    check("Word 书名页与章节标题", "雨夜" in document and "第 1 章　雨夜" in document, document[:200])
    check("Word 章节分页", document.count("<w:pageBreakBefore/>") == 3, document.count("<w:pageBreakBefore/>"))
    check("Word 段落首行缩进 2 字符", 'w:firstLineChars="200"' in document)
    check("Word 扉页居中与正文行距", '<w:jc w:val="center"/>' in document and 'w:line="360"' in document)

    empty = store.create_novel("空白书", mode="simple")
    store.open_novel(empty["id"])
    (store.out_dir() / ".chapters.json").unlink(missing_ok=True)
    for item in list(store.out_dir().glob("*.*")):
        if item.suffix.lower() in {".txt", ".md"} and item.name != ".chapters.json":
            item.unlink()
    try:
        project.export_book("txt")
        check("空书拒绝导出", False)
    except ValueError as exc:
        check("空书拒绝导出", "章节" in str(exc), str(exc))
    try:
        project.export_book("pdf")
        check("未知格式拒绝导出", False)
    except ValueError as exc:
        check("未知格式拒绝导出", "格式" in str(exc), str(exc))

    print(f"\n{'OK' if not failures else 'FAILED'} ({failures} failures)")
    raise SystemExit(1 if failures else 0)
