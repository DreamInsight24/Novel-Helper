#!/usr/bin/env python3
# -*- coding: utf-8 -*-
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

"""
novelhelper/media_store.py
小说素材（人物头像、设定图）的落盘位置与读写。

``media`` 只做图片校验与解码，不依赖存储层；这个模块把「写到哪里」接起来。
分成两层是为了避免 ``media → store → store._novels → media`` 的循环依赖：
`store` 顶层要用 `media` 解析封面，所以 `media` 不能再反过来导入 `store`。
"""
from __future__ import annotations

import uuid
from pathlib import Path

from . import media, store

__all__ = ["media_dir", "save_upload", "media_file"]


def media_dir(novel_id: str) -> Path:
    """一部小说的素材目录：``data/novels/<id>/media``。"""
    return store.novel_data_dir(novel_id) / "media"


def save_upload(novel_id: str, data_url: str, stem: str = "img") -> str:
    """保存一张上传图片，返回文件名（不含目录），供记录里的 avatar / scene 引用。"""
    content, ext = media.decode_image(data_url)
    # 只保留安全字符：stem 来自调用方（avatar / scene），不能带路径分隔符。
    base = media.UNSAFE_CHARS.sub("", str(stem or "img"))[:64] or "img"
    name = f"{base}-{uuid.uuid4().hex[:10]}.{ext}"
    target = media_dir(novel_id)
    target.mkdir(parents=True, exist_ok=True)
    (target / name).write_bytes(content)
    return name


def media_file(novel_id: str, name: str) -> tuple[Path, str]:
    """按文件名取素材；文件名只允许字母数字与 ``-_``，扩展名只允许三种图片格式。"""
    value = str(name or "").strip()
    if not value or not media.NAME_PATTERN.fullmatch(value.replace(".", "", 1)):
        raise FileNotFoundError(value)
    if value.rsplit(".", 1)[-1].lower() not in media.EXTENSIONS:
        raise FileNotFoundError(value)
    path = media_dir(novel_id) / value
    if not path.is_file():
        raise FileNotFoundError(value)
    return path, media.image_mime(value)
