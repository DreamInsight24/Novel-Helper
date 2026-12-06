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

"""Validate and decode local raster images shared by covers and character cards."""
from __future__ import annotations

import base64
import binascii
import re

IMAGE_LIMIT = 2 * 1024 * 1024
_DATA_URL = re.compile(r'data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)')
_MIME = {'png': 'image/png', 'jpg': 'image/jpeg', 'webp': 'image/webp'}


def decode_image(data_url: str, limit: int = IMAGE_LIMIT) -> tuple[bytes, str]:
    """Return ``(content, extension)`` for a valid PNG/JPEG/WebP data URL.

    The extension is ``png``, ``jpg`` or ``webp``; callers choose their own
    file names.  A ``ValueError`` means the payload is not a supported image.
    """
    if not isinstance(data_url, str) or len(data_url) > limit * 4 // 3 + 100:
        raise ValueError('invalid image data')
    match = _DATA_URL.fullmatch(data_url)
    if not match:
        raise ValueError('invalid image data')
    try:
        content = base64.b64decode(match[2], validate=True)
    except (ValueError, binascii.Error) as exc:
        raise ValueError('invalid image data') from exc
    kind = match[1]
    valid = (kind == 'png' and content.startswith(b'\x89PNG\r\n\x1a\n') and len(content) >= 24
             or kind == 'jpeg' and content.startswith(b'\xff\xd8\xff') and content.endswith(b'\xff\xd9')
             or kind == 'webp' and content.startswith(b'RIFF') and content[8:12] == b'WEBP')
    if not valid or len(content) > limit:
        raise ValueError('invalid image data')
    return content, ('jpg' if kind == 'jpeg' else kind)


def image_mime(filename: str) -> str:
    """Content type for a stored ``.png`` / ``.jpg`` / ``.webp`` file."""
    suffix = str(filename).rsplit('.', 1)[-1].lower()
    return _MIME.get('jpg' if suffix == 'jpeg' else suffix, 'application/octet-stream')


# 素材文件名与扩展名白名单：落盘逻辑在 novelhelper/media_store.py，
# 这里只提供校验用的规则，保持本模块不依赖存储层。
NAME_PATTERN = re.compile(r'[A-Za-z0-9_-]{1,64}')
UNSAFE_CHARS = re.compile(r'[^A-Za-z0-9_-]')
EXTENSIONS = ('png', 'jpg', 'webp')
