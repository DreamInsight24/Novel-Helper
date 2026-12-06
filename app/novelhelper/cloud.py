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
novelhelper/cloud.py
角色共享的粗制原型：本地样例数据 + 待上传队列。

真正的服务端还没上线，这里只模拟三件事：

1. 列出「在线角色库」——随程序打包的示例角色，不含任何用户数据；
2. 下载——把示例角色转换成角色卡字段，交给 ``cards.save_card`` 落地；
3. 上传——把用户选中的角色卡写进 ``data/cloud/pending.json``，
   等真正的服务端出现后再推送。

每个返回都带 ``connected`` / ``mode``，界面据此标注「离线原型」，
不会让人误以为已经联网。
"""
from __future__ import annotations

import json
import re
import uuid

from . import cards, store
from .localization import t

__all__ = ["status", "list_remote", "download", "queue_upload", "pending"]

# 示例角色：字段与角色卡一致，另带 source/author，用来演示「别人的设定」。
SAMPLE = [
    {
        "id": "cloud_sample_1",
        "name": "沈砚",
        "gender": "男",
        "role": "前朝密探",
        "age": "27",
        "birthday": "霜月十七",
        "personality": "外冷内热，话少但记仇",
        "summary": "雨夜码头的地头蛇，替人递信也替人收尸。表面不问江湖事，实际在找十年前的那场火。",
        "notes": "示例角色：可直接下载成角色卡，再拿去新建人物。",
        "tags": ["悬疑", "密探"],
        "author": "示例作者",
        "source": "sample",
    },
    {
        "id": "cloud_sample_2",
        "name": "林序",
        "gender": "女",
        "role": "潜入者",
        "age": "22",
        "birthday": "雨月廿一",
        "personality": "谨慎、擅长伪装，对自己人下手最恨",
        "summary": "影子一样的人物：能在一场宴席上换三个身份，没人记得她到底长什么样。",
        "notes": "示例角色：适合当对立面或双面间谍。",
        "tags": ["潜入", "双面"],
        "author": "示例作者",
        "source": "sample",
    },
    {
        "id": "cloud_sample_3",
        "name": "许观澜",
        "gender": "女",
        "role": "旧书局老板",
        "age": "41",
        "birthday": "灯月廿三",
        "personality": "温和、话多，对所有事都装作刚听说",
        "summary": "掌握半个城的口头传闻，卖书是营生，卖消息是本行。",
        "notes": "示例角色：天然的线索节点，适合放进任何都市或古风故事。",
        "tags": ["线索", "情报"],
        "author": "示例作者",
        "source": "sample",
    },
]

#: 角色卡允许的字段（新增字段要同步 cards.save_card）。
CARD_FIELDS = ("name", "gender", "role", "age", "birthday", "personality",
               "summary", "notes")


def _pending_path():
    return store.data_dir() / "cloud" / "pending.json"


def status() -> dict:
    """云端服务的当前状态：原型阶段尚未接入真实服务端。"""
    return {
        "connected": False,
        "mode": "prototype",
        "endpoint": "",
        "message": t("cloud.prototype_note"),
    }


def _query(query: str) -> str:
    text = " ".join(str(query or "").split()).casefold()
    return text


def list_remote(query: str = "") -> dict:
    """列出在线角色库：样例数据 + 搜索过滤（姓名、身份、标签）。"""
    needle = _query(query)
    items = []
    for item in SAMPLE:
        haystack = " ".join(str(item.get(key) or "") for key in
                            ("name", "role", "summary", "personality", "author")) \
            + " " + " ".join(item.get("tags") or [])
        if needle and needle not in haystack.casefold():
            continue
        items.append(dict(item))
    return {"ok": True, "items": items, **status()}


def download(remote_id: str, name: str = "") -> dict:
    """把在线角色转成角色卡并保存；返回卡片与原始数据。"""
    remote_id = str(remote_id or "").strip()
    item = next((entry for entry in SAMPLE if entry["id"] == remote_id), None)
    if item is None:
        raise ValueError(t("errors.cloud_not_found"))
    payload = {"id": "", "image": ""}
    for key in CARD_FIELDS:
        payload[key] = str(item.get(key) or "")
    if str(name or "").strip():
        payload["name"] = str(name).strip()
    payload["tags"] = list(item.get("tags") or [])
    card = cards.save_card(payload)
    return {"ok": True, "card": card, "source": dict(item),
            "collections": cards.list_cards(), **status()}


def queue_upload(body: dict) -> dict:
    """把一张角色卡放进待上传队列（真服务端接入后由它取用）。"""
    body = body if isinstance(body, dict) else {}
    card_id = str(body.get("id") or "").strip()
    data = cards.list_cards()
    card = next((item for item in data["items"] if item["id"] == card_id), None)
    if card is None:
        raise ValueError(t("cards.not_found"))
    entry = {
        "id": "up_" + uuid.uuid4().hex[:12],
        "card_id": card["id"],
        "card": {key: card.get(key) for key in CARD_FIELDS},
        "tags": list(card.get("tags") or []),
        "created": store.now_str(),
        "state": "pending",
    }
    path = _pending_path()
    payload = {"items": []}
    if path.exists():
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            payload = {"items": []}
    if not isinstance(payload, dict) or not isinstance(payload.get("items"), list):
        payload = {"items": []}
    payload["items"].append(entry)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(path)
    return {"ok": True, "entry": entry, "pending": len(payload["items"]), **status()}


def pending() -> dict:
    path = _pending_path()
    items = []
    if path.exists():
        try:
            items = json.loads(path.read_text(encoding="utf-8")).get("items") or []
        except (OSError, ValueError):
            items = []
    return {"ok": True, "items": items, "count": len(items), **status()}
