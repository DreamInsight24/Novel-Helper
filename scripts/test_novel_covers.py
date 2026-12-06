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

"""Novel cover images: validation, replacement, removal and isolation."""
from __future__ import annotations

import base64
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "app"))

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPioAAAAASUVORK5CYII="
)
PNG_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()

failures = 0


def check(name: str, ok: bool, extra: str = "") -> None:
    global failures
    if ok:
        print("PASS", name)
    else:
        failures += 1
        print("FAIL", name, extra)


with tempfile.TemporaryDirectory(prefix="novelhelper_cover_") as temp:
    os.environ["NOVELHELPER_HOME"] = temp
    os.environ["NOVELHELPER_DATA"] = str(Path(temp) / "data")
    from novelhelper import media, store

    store.ensure_dirs()
    first = store.create_novel("第一本", author="作者甲", mode="simple")
    second = store.create_novel("第二本", mode="simple")
    novel_id = first["id"]
    data_dir = store.novel_data_dir(novel_id)

    meta = store.save_novel_cover(novel_id, PNG_URL)
    cover = meta.get("cover") or ""
    check("封面文件名带随机后缀", cover.startswith("cover-") and cover.endswith(".png"), cover)
    target = data_dir / cover
    check("封面文件已写入小说数据目录", target.is_file() and target.read_bytes() == PNG)
    served, content_type = store.novel_cover_file(novel_id, cover)
    check("封面可被读取", served == target and content_type == "image/png", content_type)
    listed = next(item for item in store.list_novels() if item["id"] == novel_id)
    check("作品列表携带封面字段", listed.get("cover") == cover, str(listed.get("cover")))

    old = cover
    meta = store.save_novel_cover(novel_id, PNG_URL)
    new = meta.get("cover") or ""
    check("更换封面会换新文件名", new != old and (data_dir / new).is_file(), new)
    check("旧封面被清理", not (data_dir / old).exists())

    before = store.read_novel(novel_id)
    try:
        store.save_novel_cover(novel_id, "data:image/png;base64,AAAA")
        check("无效封面被拒绝", False)
    except ValueError:
        check("无效封面被拒绝", True)
    check("失败时不改动封面字段", (store.read_novel(novel_id) or {}).get("cover") == new)

    try:
        store.novel_cover_file(novel_id, "../novel.json")
        check("路径穿越被拒绝", False)
    except FileNotFoundError:
        check("路径穿越被拒绝", True)
    try:
        store.novel_cover_file(second["id"], new)
        check("其他小说的封面不可越权读取", False)
    except FileNotFoundError:
        check("其他小说的封面不可越权读取", True)

    updated = store.update_novel(novel_id, {"title": "改名后"})
    check("编辑标题保留封面", updated.get("cover") == new)

    cleared = store.save_novel_cover(novel_id, "")
    check("清空封面字段", cleared.get("cover") == "")
    check("清空后文件被删除", not (data_dir / new).exists())

    try:
        store.save_novel_cover("nv_missing", PNG_URL)
        check("不存在的小说被拒绝", False)
    except FileNotFoundError:
        check("不存在的小说被拒绝", True)

    for bad in ("data:image/svg+xml;base64,AAAA", "not-a-data-url", ""):
        try:
            media.decode_image(bad)
            check("媒体校验拒绝 " + bad[:24], False)
        except ValueError:
            check("媒体校验拒绝 " + bad[:24], True)

    print(f"\n{'OK' if not failures else 'FAILED'} ({failures} failures)")
    raise SystemExit(1 if failures else 0)
