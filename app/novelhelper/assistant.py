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
novelhelper/assistant.py
小说管理助手：一套统一的系统提示词 + 一组直接读写设定的动作。

与旧版「工作模式」的区别：
  · 没有模式可选：只有一套长系统提示词，用户不必先挑一个「助手角色」；
  · 模型每一轮返回一个 JSON 动作清单，服务端执行后把结果回灌给模型，
    直到它给出最终答复（可以连续查、改、再查，像人一样反复核对）；
  · 每一次增删改都写进 data/novels/<id>/assistant_journal.json，
    并按「轮」保存改动前的快照，可以整体回滚。

本模块只负责「动作 → 数据」的映射与撤销日志，模型调用由 server 层发起，
方便在测试里用假的 chat_fn 跑通整条链路。
"""
from __future__ import annotations

import copy
import json
import re
import time
from html import unescape

from . import ai, logger, setting_gen, store, thoughtmap
from .agent.jsonio import ParseError, parse_json
from .localization import t

__all__ = [
    "MAX_ROUNDS",
    "editable_targets",
    "workspace_map",
    "system_message",
    "run",
    "undo",
    "journal_turns",
]

# 一轮对话里最多允许几次「模型思考 → 执行 → 回灌」循环。
MAX_ROUNDS = 8
# 单轮最多执行多少个动作，避免模型一次要求写一整本书。
MAX_ACTIONS = 12
# 撤销日志保留的轮数。
JOURNAL_LIMIT = 60

# 内置可写栏目；自定义栏目（section_*）同样可写。
_BUILTIN_TARGETS = ("characters", "factions", "items", "other", "memories")
# 新记录 id 前缀，与设定生成保持一致。
_PREFIX = {"characters": "ch", "factions": "fa", "items": "it",
           "other": "ot", "memories": "me"}
# 允许助手直接改写的标量字段（其余字段一律不动，保住结构化数据）。
_TEXT_FIELDS = ("name", "content", "category", "tag", "notes", "summary")


# ─────────────────────────────────────────────
# 可见的设定栏目
# ─────────────────────────────────────────────
def _editable(name: str) -> bool:
    return bool(name) and (name in _BUILTIN_TARGETS
                           or name.startswith(store.SECTION_PREFIX))


def editable_targets(db: dict | None = None) -> list:
    """当前作品里助手可读写的栏目：target 名、栏目名与字段路径。"""
    out = []
    for item in setting_gen.target_catalog(db or {}):
        target = str(item.get("target") or "").strip()
        if _editable(target):
            out.append(item)
    return out


def _items(name: str) -> list:
    data = store.load(name) or {}
    items = data.get("items")
    return list(items) if isinstance(items, list) else []


def _label_of(target: str, db: dict | None = None) -> str:
    for item in editable_targets(db):
        if item.get("target") == target:
            return str(item.get("label") or target)
    return target


def workspace_map(db: dict | None = None) -> str:
    """设定库地图：栏目 + 条数 + 已有名字，让模型知道「这里有什么」。"""
    db = db if isinstance(db, dict) else store.load_all()
    lines = []
    for item in editable_targets(db):
        target = str(item.get("target") or "")
        label = str(item.get("label") or target)
        items = (db.get(target) or {}).get("items") or []
        names = []
        for rec in items:
            name = str(rec.get("name") or "").strip()
            if name and name not in names:
                names.append(name)
        shown = names[:20]
        more = ""
        if len(names) > len(shown):
            more = f" …（共 {len(names)} 个名字）"
        body = "、".join(shown) + more if shown else "（空）"
        lines.append(f"- {target}｜{label}：{len(items)} 条｜{body}")
    thought_lines = _thought_overview(db)
    if thought_lines:
        lines.append("")
        lines.append("## " + t("assistant.thought_title"))
        lines.extend(thought_lines)
    return "\n".join(lines) if lines else "（这部作品还没有任何设定栏目）"


def _thought_overview(db: dict) -> list:
    """One line per thought map so the model knows what it can read and edit."""
    try:
        data = thoughtmap.normalize((db or {}).get("thoughtmap") or {})
    except ValueError:
        data = thoughtmap.default()
    graphs = data.get("graphs") or []
    if not graphs:
        return ["- " + t("assistant.thought_none")]
    rows = []
    for graph in graphs:
        stats = thoughtmap.graph_stats(graph)
        mark = t("assistant.thought_active") if graph.get("id") == data.get("active") else ""
        rows.append(t("assistant.thought_map_row", name=graph.get("name") or t("thought.untitled_graph"),
                       id=graph.get("id") or "", chains=stats["chains"], blocks=stats["blocks"],
                       links=stats["links"], mark=mark))
    return rows


def system_message(db: dict | None = None) -> str:
    """统一系统提示词 + 当前设定库地图。语言跟随界面语言。"""
    return (t("defaults.agent.base_prompt").rstrip()
            + "\n\n## " + t("assistant.library_title") + "\n"
            + workspace_map(db))


# ─────────────────────────────────────────────
# 动作执行
# ─────────────────────────────────────────────
class _Turn:
    """一次用户提问引起的全部动作，用于组装步骤、生成撤销日志。"""

    def __init__(self) -> None:
        self.steps: list[dict] = []
        self.ops: list[dict] = []
        self.thought_before: dict | None = None
        self.thought_committed = False

    @property
    def undoable(self) -> bool:
        return bool(self.ops)


def _step(tool: str, target: str, ok: bool, label: str, detail: str = "") -> dict:
    return {"tool": tool, "target": target, "ok": bool(ok),
            "label": label, "detail": detail}


def _match(items: list, ref: str) -> list:
    """按 id / 全名 / 前缀查找条目；返回全部候选，由调用方判断唯一性。"""
    ref = str(ref or "").strip()
    if not ref:
        return []
    by_id = [rec for rec in items if str(rec.get("id") or "") == ref]
    if by_id:
        return by_id
    lowered = ref.casefold()
    exact = [rec for rec in items
             if str(rec.get("name") or "").strip().casefold() == lowered]
    if exact:
        return exact
    prefix = [rec for rec in items
              if str(rec.get("name") or "").strip().casefold().startswith(lowered)]
    if prefix:
        return prefix
    return [rec for rec in items
            if lowered in str(rec.get("name") or "").casefold()]


def _preview(rec: dict, limit: int = 40) -> str:
    text = " ".join(str(rec.get("content") or "").split())
    return text[:limit]


def _record_text(rec: dict) -> str:
    """读回一条设定：Markdown 正文 + 关键元数据。"""
    head = [f"id: {rec.get('id')}", f"name: {rec.get('name')}"]
    for key in ("category", "tag", "tags", "summary", "notes"):
        value = rec.get(key)
        if value:
            head.append(f"{key}: {value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)}")
    body = str(rec.get("content") or "").strip() or "（正文为空）"
    return "\n".join(head) + "\n---\n" + body


def _act_list(action: dict) -> tuple:
    target = str(action.get("target") or "").strip()
    keyword = str(action.get("keyword") or "").strip().casefold()
    targets = [target] if target else [item["target"] for item in editable_targets()]
    rows = []
    for name in targets:
        if not _editable(name):
            continue
        for rec in _items(name):
            title = str(rec.get("name") or "")
            haystack = (title + " " + str(rec.get("content") or "")).casefold()
            if keyword and keyword not in haystack:
                continue
            rows.append(f"{name}｜{title}｜{rec.get('id')}｜{_preview(rec)}")
    body = "\n".join(rows[:80]) if rows else "（没有匹配的条目）"
    return _step("list", target or "*", True, t("assistant.step_list"), body), body


def _act_read(action: dict) -> tuple:
    target = str(action.get("target") or "").strip()
    ref = str(action.get("ref") or action.get("name") or "").strip()
    if not _editable(target):
        body = t("assistant.bad_target", target=target)
        return _step("read", target, False, t("assistant.step_read"), body), body
    found = _match(_items(target), ref)
    if not found:
        body = t("assistant.not_found", ref=ref)
        return _step("read", target, False, t("assistant.step_read"), body), body
    body = "\n\n".join(_record_text(rec) for rec in found[:5])
    return _step("read", target, True, t("assistant.step_read"), body), body


def _act_create(turn: _Turn, action: dict) -> tuple:
    target = str(action.get("target") or "").strip()
    payload = action.get("record") if isinstance(action.get("record"), dict) else action
    name = str(payload.get("name") or "").strip()
    if not _editable(target):
        body = t("assistant.bad_target", target=target)
        return _step("create", target, False, t("assistant.step_create"), body), body
    if not name:
        body = t("assistant.missing_name")
        return _step("create", target, False, t("assistant.step_create"), body), body
    items = _items(target)
    if any(str(rec.get("name") or "").strip().casefold() == name.casefold() for rec in items):
        body = t("assistant.duplicate", name=name)
        return _step("create", target, False, t("assistant.step_create"), body), body
    rec = {
        "id": store.new_id(_PREFIX.get(target, "ot")),
        "name": name,
        "content": str(payload.get("content") or ""),
        "category": str(payload.get("category") or ""),
        "tags": [str(tag) for tag in (payload.get("tags") or []) if str(tag).strip()]
        if isinstance(payload.get("tags"), list) else [],
        "elements": [],
    }
    for key in ("tag", "summary", "notes"):
        value = payload.get(key)
        if isinstance(value, str) and value.strip():
            rec[key] = value.strip()
    rec["created"] = store.now_str()
    rec["updated"] = rec["created"]
    data = store.load(target) or {"items": []}
    data["items"] = items + [rec]
    store.save(target, data)
    turn.ops.append({"kind": "create", "coll": target, "id": rec["id"]})
    body = t("assistant.created", name=name, target=_label_of(target), id=rec["id"])
    return _step("create", target, True, t("assistant.step_create"), body), body


def _act_update(turn: _Turn, action: dict) -> tuple:
    target = str(action.get("target") or "").strip()
    ref = str(action.get("ref") or action.get("name") or "").strip()
    patch = action.get("patch") if isinstance(action.get("patch"), dict) else {}
    if not _editable(target):
        body = t("assistant.bad_target", target=target)
        return _step("update", target, False, t("assistant.step_update"), body), body
    items = _items(target)
    found = _match(items, ref)
    if not found:
        body = t("assistant.not_found", ref=ref)
        return _step("update", target, False, t("assistant.step_update"), body), body
    if len(found) > 1:
        names = "、".join(str(rec.get("name") or "") for rec in found[:6])
        body = t("assistant.ambiguous", ref=ref, names=names)
        return _step("update", target, False, t("assistant.step_update"), body), body
    current = found[0]
    updated = dict(current)
    changed = []
    for key in _TEXT_FIELDS:
        if key in patch and isinstance(patch[key], str):
            updated[key] = patch[key]
            changed.append(key)
    if isinstance(patch.get("tags"), list):
        updated["tags"] = [str(tag) for tag in patch["tags"] if str(tag).strip()]
        changed.append("tags")
    if isinstance(patch.get("append"), str) and patch["append"].strip():
        old = str(current.get("content") or "").rstrip()
        updated["content"] = (old + "\n\n" + patch["append"].strip()).strip()
        if "content" not in changed:
            changed.append("content")
    if not changed:
        body = t("assistant.nothing_to_change")
        return _step("update", target, False, t("assistant.step_update"), body), body
    updated["updated"] = store.now_str()
    data = store.load(target) or {"items": []}
    data["items"] = [updated if rec.get("id") == current.get("id") else rec
                     for rec in items]
    store.save(target, data)
    turn.ops.append({"kind": "update", "coll": target, "id": current.get("id"),
                     "before": copy.deepcopy(current)})
    body = t("assistant.updated", name=current.get("name") or "",
             target=_label_of(target), fields=", ".join(changed))
    return _step("update", target, True, t("assistant.step_update"), body), body


def _act_delete(turn: _Turn, action: dict) -> tuple:
    target = str(action.get("target") or "").strip()
    ref = str(action.get("ref") or action.get("name") or "").strip()
    if not _editable(target):
        body = t("assistant.bad_target", target=target)
        return _step("delete", target, False, t("assistant.step_delete"), body), body
    items = _items(target)
    found = _match(items, ref)
    if not found:
        body = t("assistant.not_found", ref=ref)
        return _step("delete", target, False, t("assistant.step_delete"), body), body
    if len(found) > 1:
        names = "、".join(str(rec.get("name") or "") for rec in found[:6])
        body = t("assistant.ambiguous", ref=ref, names=names)
        return _step("delete", target, False, t("assistant.step_delete"), body), body
    current = found[0]
    data = store.load(target) or {"items": []}
    data["items"] = [rec for rec in items if rec.get("id") != current.get("id")]
    store.save(target, data)
    turn.ops.append({"kind": "delete", "coll": target, "id": current.get("id"),
                     "before": copy.deepcopy(current)})
    body = t("assistant.deleted", name=current.get("name") or "",
             target=_label_of(target))
    return _step("delete", target, True, t("assistant.step_delete"), body), body


def _act_chapters(action: dict) -> tuple:
    try:
        from . import project
        chapters = project.list_chapters()
    except Exception as exc:  # noqa: BLE001 - 读不到章节不该打断整轮
        body = f"{type(exc).__name__}: {exc}"
        return _step("chapters", "", False, t("assistant.step_chapters"), body), body
    names = []
    for item in chapters or []:
        name = item.get("name") if isinstance(item, dict) else str(item)
        if name:
            names.append(str(name))
    body = "、".join(names[:60]) if names else "（还没有章节）"
    return _step("chapters", "", True, t("assistant.step_chapters"), body), body


# ─────────────────────────────────────────────
# 思维图谱（横排积木）
# ─────────────────────────────────────────────
def _thought_data() -> dict:
    raw = store.load("thoughtmap")
    return thoughtmap.normalize(raw if isinstance(raw, dict) else None)


def _thought_db() -> dict:
    return store.load_all()


def _match_graphs(graphs: list, ref: str) -> list:
    ref = str(ref or "").strip()
    if not ref:
        return []
    by_id = [graph for graph in graphs if str(graph.get("id") or "") == ref]
    if by_id:
        return by_id
    lowered = ref.casefold()
    exact = [graph for graph in graphs
             if str(graph.get("name") or "").strip().casefold() == lowered]
    if exact:
        return exact
    prefix = [graph for graph in graphs
              if str(graph.get("name") or "").strip().casefold().startswith(lowered)]
    if prefix:
        return prefix
    return [graph for graph in graphs
            if lowered in str(graph.get("name") or "").casefold()]


def _pick_thought_graph(data: dict, ref: str) -> tuple:
    graphs = data.get("graphs") or []
    if not graphs:
        return None, t("assistant.thought_no_maps")
    ref = str(ref or "").strip()
    if not ref:
        active = data.get("active") or ""
        for graph in graphs:
            if graph.get("id") == active:
                return graph, ""
        return graphs[0], ""
    found = _match_graphs(graphs, ref)
    if not found:
        return None, t("assistant.thought_graph_missing", ref=ref)
    if len(found) > 1:
        names = "、".join(str(graph.get("name") or graph.get("id") or "") for graph in found[:6])
        return None, t("assistant.thought_graph_ambiguous", ref=ref, names=names)
    return found[0], ""


def _thought_record_of(db: dict, collection: str, record_id: str) -> dict | None:
    if not collection or not record_id:
        return None
    if collection == "worldmap":
        region = ((db.get("worldmap") or {}).get("regions") or {}).get(record_id)
        return dict(region, id=record_id) if isinstance(region, dict) else None
    for rec in (db.get(collection) or {}).get("items") or []:
        if rec.get("id") == record_id:
            return rec
    return None


def _thought_type_label(kind: str) -> str:
    kind = str(kind or "").strip()
    if kind in thoughtmap.BLOCK_TYPES:
        return t("thought.type_" + kind)
    return kind or t("thought.type_note")


def _thought_kind(value: str) -> str:
    """Canonicalise a built-in type (or its label); keep any custom text as-is."""
    text = str(value or "").strip()
    if not text:
        return ""
    if text in thoughtmap.BLOCK_TYPES:
        return text
    for key in thoughtmap.BLOCK_TYPES:
        if text == t("thought.type_" + key):
            return key
    return text[:thoughtmap.TYPE_LIMIT]


def _thought_block_label(db: dict, block: dict) -> str:
    if block.get("type") != "record":
        return str(block.get("title") or "").strip() or t("thought.untitled_block")
    rec = _thought_record_of(db, block.get("collection"), block.get("recordId"))
    if not rec:
        return t("thought.missing_record")
    name = str(rec.get("name") or rec.get("title") or "").strip() or t("thought.untitled_block")
    category = str(rec.get("category") or "").strip()
    return name + ("（" + category + "）" if category else "")


def _match_blocks(graph: dict, db: dict, ref: str) -> list:
    ref = str(ref or "").strip()
    if not ref:
        return []
    blocks = graph.get("blocks") or []
    by_id = [block for block in blocks if str(block.get("id") or "") == ref]
    if by_id:
        return by_id
    labels = _thought_block_labels(graph, db)
    lowered = ref.casefold()
    exact = [block for block in blocks if labels.get(block.get("id"), "").strip().casefold() == lowered]
    if exact:
        return exact
    prefix = [block for block in blocks
              if labels.get(block.get("id"), "").strip().casefold().startswith(lowered)]
    if prefix:
        return prefix
    return [block for block in blocks if lowered in labels.get(block.get("id"), "").casefold()]


def _thought_block_labels(graph: dict, db: dict) -> dict:
    return {block.get("id"): _thought_block_label(db, block) for block in graph.get("blocks") or []}


def _pick_thought_block(graph: dict, db: dict, ref: str) -> tuple:
    if not str(ref or "").strip():
        return None, t("assistant.thought_block_required")
    found = _match_blocks(graph, db, ref)
    if not found:
        return None, t("assistant.thought_block_missing", ref=ref)
    if len(found) > 1:
        labels = _thought_block_labels(graph, db)
        names = "、".join(labels.get(block.get("id"), str(block.get("id"))) for block in found[:6])
        return None, t("assistant.thought_block_ambiguous", ref=ref, names=names)
    return found[0], ""


def _thought_chain_of(graph: dict, block_id: str) -> dict | None:
    for chain in graph.get("chains") or []:
        if block_id in (chain.get("blocks") or []):
            return chain
    return None


def _thought_chain_index(graph: dict, chain_id: str) -> int:
    for index, chain in enumerate(graph.get("chains") or [], start=1):
        if chain.get("id") == chain_id:
            return index
    return 0


def _thought_children(graph: dict, scene_id: str) -> list:
    return [block for block in graph.get("blocks") or [] if block.get("parent") == scene_id]


def _thought_children_count(graph: dict, block: dict) -> int:
    return sum(1 for item in graph.get("blocks") or [] if item.get("parent") == block.get("id"))


def _thought_block_height(graph: dict, block: dict) -> float:
    return thoughtmap.block_height(block, _thought_children_count(graph, block))


def _thought_top_rect(graph: dict, block: dict) -> dict:
    return {"x": float(block.get("x") or 0), "y": float(block.get("y") or 0),
            "w": thoughtmap.BLOCK_W, "h": _thought_block_height(graph, block)}


def _thought_chain_members(graph: dict, chain: dict) -> list:
    blocks = {block.get("id"): block for block in graph.get("blocks") or []}
    return [blocks[block_id] for block_id in chain.get("blocks") or []
            if block_id in blocks and not blocks[block_id].get("parent")]


def _thought_chain_rect(graph: dict, chain: dict) -> dict:
    rects = [_thought_top_rect(graph, block) for block in _thought_chain_members(graph, chain)]
    if not rects:
        return {"x": 0.0, "y": 0.0, "w": 0.0, "h": 0.0}
    left = min(rect["x"] for rect in rects)
    top = min(rect["y"] for rect in rects)
    right = max(rect["x"] + rect["w"] for rect in rects)
    bottom = max(rect["y"] + rect["h"] for rect in rects)
    return {"x": left, "y": top, "w": right - left, "h": bottom - top}


def _thought_spot_free(graph: dict, x: float, y: float, w: float, h: float,
                      ignore_id: str = "") -> bool:
    for block in graph.get("blocks") or []:
        if block.get("parent") or block.get("id") == ignore_id:
            continue
        rect = _thought_top_rect(graph, block)
        if x < rect["x"] + rect["w"] - 0.5 and x + w > rect["x"] + 0.5 \
                and y < rect["y"] + rect["h"] - 0.5 and y + h > rect["y"] + 0.5:
            return False
    return True


def _thought_find_free_position(graph: dict, x: float, y: float, w: float, h: float) -> tuple:
    for row in range(60):
        for col in range(30):
            left = x + col * (w + 48.0)
            top = y + row * (h + 48.0)
            if _thought_spot_free(graph, left, top, w, h):
                return left, top
    return x, y


def _thought_place_beside(graph: dict, anchor: dict, sides=None, ignore_id: str = "",
                          new_height: float = None) -> tuple:
    height = _thought_block_height(graph, anchor)
    footprint = thoughtmap.BLOCK_H if new_height is None else new_height
    choices = {
        "right": (float(anchor.get("x") or 0) + thoughtmap.BLOCK_W, float(anchor.get("y") or 0)),
        "bottom": (float(anchor.get("x") or 0), float(anchor.get("y") or 0) + height),
        "left": (float(anchor.get("x") or 0) - thoughtmap.BLOCK_W, float(anchor.get("y") or 0)),
        "top": (float(anchor.get("x") or 0), float(anchor.get("y") or 0) - footprint),
    }
    for side in sides or ("right", "bottom", "left", "top"):
        spot = choices.get(side)
        if spot and _thought_spot_free(graph, spot[0], spot[1], thoughtmap.BLOCK_W, footprint,
                                       ignore_id):
            return spot
    return None


def _thought_place_top_block(graph: dict, block: dict, chain: dict = None,
                             after: dict = None) -> None:
    """Give a top-level block a free position, preferring the side of an anchor."""
    anchor = after
    block_id = block.get("id") or ""
    height = _thought_block_height(graph, block)
    if anchor is None and chain:
        members = _thought_chain_members(graph, chain)
        anchor = members[-1] if members else None
    if anchor is not None:
        spot = _thought_place_beside(graph, anchor, ignore_id=block_id, new_height=height) \
            or _thought_place_beside(graph, anchor, ("right",), ignore_id=block_id, new_height=height) \
            or (float(anchor.get("x") or 0) + thoughtmap.BLOCK_W + 48.0, float(anchor.get("y") or 0))
    else:
        bottom = 0.0
        for item in graph.get("blocks") or []:
            if item.get("parent") or item.get("id") == block_id:
                continue
            bottom = max(bottom, float(item.get("y") or 0) + _thought_block_height(graph, item))
        spot = _thought_find_free_position(graph, 48.0, bottom + 96.0 if bottom else 64.0,
                                           thoughtmap.BLOCK_W, height)
    if not _thought_spot_free(graph, spot[0], spot[1], thoughtmap.BLOCK_W, height, block_id):
        spot = _thought_find_free_position(graph, spot[0] + thoughtmap.BLOCK_W + 48.0, spot[1],
                                           thoughtmap.BLOCK_W, height)
    block["x"], block["y"] = thoughtmap._number(spot[0]), thoughtmap._number(spot[1])


def _thought_new_chain(graph: dict, tool: str) -> dict:
    chains = graph.setdefault("chains", [])
    existing = {chain.get("id") for chain in chains}
    chain_id = store.new_id("tc")
    while chain_id in existing:
        chain_id = store.new_id("tc")
    chain = {"id": chain_id, "blocks": []}
    chains.append(chain)
    return chain


def _thought_drop_chain(graph: dict, chain_id: str) -> None:
    graph["chains"] = [chain for chain in graph.get("chains") or [] if chain.get("id") != chain_id]
    graph["edges"] = [edge for edge in graph.get("edges") or []
                      if not ((edge.get("fromType") == "chain" and edge.get("from") == chain_id)
                              or (edge.get("toType") == "chain" and edge.get("to") == chain_id))]


def _thought_where(graph: dict, db: dict, block: dict) -> str:
    parent = block.get("parent") or ""
    if parent:
        container = next((item for item in graph.get("blocks") or [] if item.get("id") == parent), None)
        name = _thought_block_label(db, container) if container else parent
        return t("assistant.thought_where_parent", name=name)
    chain = _thought_chain_of(graph, block.get("id"))
    if chain:
        return t("thought.group_name", n=_thought_chain_index(graph, chain.get("id")))
    return t("assistant.thought_where_new")


def _thought_endpoint_text(graph: dict, db: dict, kind: str, endpoint_id: str) -> str:
    if kind == "chain":
        index = _thought_chain_index(graph, endpoint_id)
        name = t("thought.group_name", n=index) if index else endpoint_id
        return f"{name} [{endpoint_id}]"
    block = next((item for item in graph.get("blocks") or [] if item.get("id") == endpoint_id), None)
    label = _thought_block_label(db, block) if block else t("thought.missing_record")
    return f"{label} [{endpoint_id}]"


def _thought_describe(graph: dict, db: dict) -> str:
    stats = thoughtmap.graph_stats(graph)
    lines = [t("assistant.thought_graph_header", name=graph.get("name") or t("thought.untitled_graph"),
               id=graph.get("id") or "", chains=stats["chains"], blocks=stats["blocks"],
               links=stats["links"])]
    labels = _thought_block_labels(graph, db)
    blocks = {block.get("id"): block for block in graph.get("blocks") or []}
    if not graph.get("blocks"):
        lines.append(t("assistant.thought_empty"))
    for index, chain in enumerate(graph.get("chains") or [], start=1):
        rect = _thought_chain_rect(graph, chain)
        lines.append(t("assistant.thought_chain_line", n=index, id=chain.get("id") or "",
                       x=thoughtmap._number(rect["x"]), y=thoughtmap._number(rect["y"])))
        for block_id in chain.get("blocks") or []:
            block = blocks.get(block_id)
            if not block:
                continue
            lines.append(t("assistant.thought_block_line", id=block_id,
                           type=_thought_type_label(block.get("type")), title=labels.get(block_id, ""),
                           x=thoughtmap._number(block.get("x")), y=thoughtmap._number(block.get("y"))))
            if str(block.get("text") or "").strip():
                lines.append(t("assistant.thought_text_line", text=block.get("text")))
            for child in _thought_children(graph, block_id):
                lines.append(t("assistant.thought_nested_line", id=child.get("id"),
                               type=_thought_type_label(child.get("type")),
                               title=labels.get(child.get("id"), "")))
                if str(child.get("text") or "").strip():
                    lines.append(t("assistant.thought_note_line", text=child.get("text")))
    edges = graph.get("edges") or []
    if edges:
        lines.append(t("assistant.thought_links_title"))
        for edge in edges:
            source = _thought_endpoint_text(graph, db, edge.get("fromType", "block"), edge.get("from", ""))
            target = _thought_endpoint_text(graph, db, edge.get("toType", "block"), edge.get("to", ""))
            arrow = "↔" if edge.get("directed") is False else "→"
            note = f"（{edge.get('note')}）" if edge.get("note") else ""
            lines.append(t("assistant.thought_link_line", edge=edge.get("id") or "", source=source,
                           target=target, arrow=arrow, type=edge.get("type") or "", note=note))
    return "\n".join(lines)


def _thought_commit(turn: _Turn, data: dict, tool: str, target: str, label: str, body: str) -> tuple:
    if turn.thought_before is None:
        turn.thought_before = copy.deepcopy(store.load("thoughtmap") or thoughtmap.default())
    store.save("thoughtmap", thoughtmap.normalize(data))
    if not turn.thought_committed:
        turn.ops.append({"kind": "replace", "coll": "thoughtmap", "before": turn.thought_before})
        turn.thought_committed = True
    return _step(tool, target, True, label, body), body


def _thought_fail(tool: str, label: str, body: str) -> tuple:
    return _step(tool, "", False, label, body), body


def _act_thought_list(action: dict) -> tuple:
    data = _thought_data()
    graphs = data.get("graphs") or []
    if not graphs:
        body = t("assistant.thought_no_maps")
    else:
        rows = []
        for graph in graphs:
            stats = thoughtmap.graph_stats(graph)
            mark = t("assistant.thought_active") if graph.get("id") == data.get("active") else ""
            rows.append(t("assistant.thought_map_row", name=graph.get("name") or t("thought.untitled_graph"),
                          id=graph.get("id") or "", chains=stats["chains"], blocks=stats["blocks"],
                          links=stats["links"], mark=mark))
        body = "\n".join(rows)
    return _step("thought_list", "", True, t("assistant.step_thought_list"), body), body


def _act_thought_read(action: dict) -> tuple:
    data = _thought_data()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_read", t("assistant.step_thought_read"), error)
    body = _thought_describe(graph, _thought_db())
    return _step("thought_read", graph.get("id") or "", True, t("assistant.step_thought_read"), body), body


def _act_thought_add_graph(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    name = str(action.get("name") or action.get("graph") or "").strip()
    if not name:
        return _thought_fail("thought_add_graph", t("assistant.step_thought_graph"),
                             t("assistant.thought_graph_name_required"))
    graph = {"id": store.new_id("tg"), "name": name, "blocks": [], "chains": [], "edges": []}
    data.setdefault("graphs", []).append(graph)
    data["active"] = graph["id"]
    body = t("assistant.thought_graph_created", name=name, id=graph["id"])
    return _thought_commit(turn, data, "thought_add_graph", graph["id"],
                           t("assistant.step_thought_graph"), body)


def _act_thought_rename_graph(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_rename_graph", t("assistant.step_thought_graph"), error)
    name = str(action.get("name") or "").strip()
    if not name:
        return _thought_fail("thought_rename_graph", t("assistant.step_thought_graph"),
                             t("assistant.thought_graph_name_required"))
    graph["name"] = name
    body = t("assistant.thought_graph_renamed", name=name, id=graph.get("id") or "")
    return _thought_commit(turn, data, "thought_rename_graph", graph.get("id") or "",
                           t("assistant.step_thought_graph"), body)


def _act_thought_delete_graph(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_delete_graph", t("assistant.step_thought_graph"), error)
    name = graph.get("name") or graph.get("id") or ""
    data["graphs"] = [item for item in data.get("graphs") or [] if item.get("id") != graph.get("id")]
    body = t("assistant.thought_graph_deleted", name=name)
    return _thought_commit(turn, data, "thought_delete_graph", graph.get("id") or "",
                           t("assistant.step_thought_graph"), body)


def _thought_resolve_record(db: dict, target: str, ref: str) -> tuple:
    target = str(target or "").strip()
    ref = str(ref or "").strip()
    if not target or not ref:
        return None, t("assistant.thought_record_required")
    if target == "worldmap":
        regions = ((db.get("worldmap") or {}).get("regions") or {})
        items = [dict(rec, id=rid) for rid, rec in regions.items() if isinstance(rec, dict)]
        label = t("nav.worldmap")
    elif _editable(target):
        items = _items(target)
        label = _label_of(target, db)
    else:
        return None, t("assistant.bad_target", target=target)
    found = _match(items, ref)
    if not found:
        return None, t("assistant.thought_record_missing", ref=ref, target=label)
    if len(found) > 1:
        names = "、".join(str(rec.get("name") or rec.get("id") or "") for rec in found[:6])
        return None, t("assistant.thought_record_ambiguous", ref=ref, names=names)
    return found[0], ""


def _act_thought_add_block(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    db = _thought_db()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_add_block", t("assistant.step_thought_block"), error)
    kind = _thought_kind(action.get("type") or action.get("block_type") or "")
    if not kind:
        return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                             t("assistant.thought_bad_type", value=kind or "?"))
    parent_ref = str(action.get("parent") or action.get("scene") or "").strip()
    chain_id = str(action.get("chain") or action.get("group") or "").strip()
    after_ref = str(action.get("after") or "").strip()
    if parent_ref and (chain_id or after_ref):
        return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                             t("assistant.thought_place_conflict"))
    title, text = "", str(action.get("text") or "").strip()
    collection, record_id = "", ""
    if kind == "record":
        rec, error = _thought_resolve_record(db, action.get("target") or action.get("collection") or "",
                                             action.get("ref") or action.get("record") or "")
        if error:
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"), error)
        collection, record_id = action.get("target") or action.get("collection") or "", rec.get("id") or ""
        label = _thought_block_label(db, {"type": "record", "collection": collection, "recordId": record_id})
    else:
        title = str(action.get("title") or "").strip()
        if not title:
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_title_required"))
        label = title
    if parent_ref and kind != "record":
        return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                             t("assistant.thought_scene_records_only"))
    parent_id, parent = "", None
    if parent_ref:
        parent, error = _pick_thought_block(graph, db, parent_ref)
        if error:
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"), error)
        if parent.get("parent"):
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_parent_missing", ref=parent_ref))
        parent_id = parent.get("id") or ""
    chain = None
    after_block = None
    if after_ref:
        after_block, error = _pick_thought_block(graph, db, after_ref)
        if error:
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"), error)
        chain = _thought_chain_of(graph, after_block.get("id") or "")
        if after_block.get("parent") or chain is None:
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_not_in_chain", ref=after_ref))
    elif chain_id:
        chain = next((item for item in graph.get("chains") or [] if item.get("id") == chain_id), None)
        if chain is None:
            return _thought_fail("thought_add_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_chain_missing", ref=chain_id))
    block = {"id": store.new_id("tb"), "type": kind,
             "title": title if kind != "record" else "", "text": text,
             "x": 0.0, "y": 0.0,
             "collection": collection, "recordId": record_id, "parent": parent_id}
    if not parent_id:
        given_position = thoughtmap._has_number(action.get("x")) and thoughtmap._has_number(action.get("y"))
        if chain is None:
            chain = _thought_new_chain(graph, "thought_add_block")
        if given_position:
            block["x"], block["y"] = thoughtmap._number(action.get("x")), thoughtmap._number(action.get("y"))
        else:
            _thought_place_top_block(graph, block, chain, after_block)
    graph.setdefault("blocks", []).append(block)
    if not parent_id:
        ids = chain.setdefault("blocks", [])
        if after_block is not None and after_block.get("id") in ids:
            ids.insert(ids.index(after_block["id"]) + 1, block["id"])
        else:
            ids.append(block["id"])
    where = _thought_where(graph, db, block)
    body = t("assistant.thought_block_added", type=_thought_type_label(kind), title=label,
             id=block["id"], where=where)
    return _thought_commit(turn, data, "thought_add_block", graph.get("id") or "",
                           t("assistant.step_thought_block"), body)


def _act_thought_update_block(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    db = _thought_db()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_update_block", t("assistant.step_thought_block"), error)
    block, error = _pick_thought_block(graph, db, action.get("block") or action.get("ref"))
    if error:
        return _thought_fail("thought_update_block", t("assistant.step_thought_block"), error)
    patch = action.get("patch") if isinstance(action.get("patch"), dict) else {}
    changed = []
    if block.get("type") != "record":
        title = patch.get("title")
        if isinstance(title, str) and title.strip():
            block["title"] = title.strip()[:thoughtmap.TITLE_LIMIT]
            changed.append("title")
    text = patch.get("text")
    if isinstance(text, str) and text.strip() and text.strip() != str(block.get("text") or "").strip():
        block["text"] = text.strip()[:thoughtmap.TEXT_LIMIT]
        changed.append("text")
    append = patch.get("append")
    if isinstance(append, str) and append.strip():
        old = str(block.get("text") or "").rstrip()
        block["text"] = ((old + "\n\n" + append.strip()) if old else append.strip())[:thoughtmap.TEXT_LIMIT]
        if "text" not in changed and "append" not in changed:
            changed.append("text")
        changed.append("append")
    if not changed:
        return _thought_fail("thought_update_block", t("assistant.step_thought_block"),
                             t("assistant.thought_nothing_to_change"))
    label = _thought_block_label(db, block)
    body = t("assistant.thought_block_updated", title=label, id=block.get("id") or "",
             fields=", ".join(dict.fromkeys(changed)))
    return _thought_commit(turn, data, "thought_update_block", graph.get("id") or "",
                           t("assistant.step_thought_block"), body)


def _thought_remove_block(graph: dict, block: dict) -> tuple:
    removed = {block.get("id")}
    removed.update(child.get("id") for child in _thought_children(graph, block.get("id")))
    emptied = set()
    for chain in graph.get("chains") or []:
        if any(block_id in removed for block_id in chain.get("blocks") or []):
            chain["blocks"] = [block_id for block_id in chain.get("blocks") or [] if block_id not in removed]
            if not chain.get("blocks"):
                emptied.add(chain.get("id"))
    graph["chains"] = [chain for chain in graph.get("chains") or [] if chain.get("id") not in emptied]
    graph["blocks"] = [item for item in graph.get("blocks") or [] if item.get("id") not in removed]
    before = len(graph.get("edges") or [])
    graph["edges"] = [edge for edge in graph.get("edges") or []
                      if not ((edge.get("fromType") == "block" and edge.get("from") in removed)
                              or (edge.get("toType") == "block" and edge.get("to") in removed)
                              or (edge.get("fromType") == "chain" and edge.get("from") in emptied)
                              or (edge.get("toType") == "chain" and edge.get("to") in emptied))]
    return len(removed), before - len(graph.get("edges") or [])


def _act_thought_delete_block(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    db = _thought_db()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_delete_block", t("assistant.step_thought_block"), error)
    block, error = _pick_thought_block(graph, db, action.get("block") or action.get("ref"))
    if error:
        return _thought_fail("thought_delete_block", t("assistant.step_thought_block"), error)
    label = _thought_block_label(db, block)
    removed, links = _thought_remove_block(graph, block)
    body = t("assistant.thought_block_deleted", title=label, blocks=removed, links=links)
    return _thought_commit(turn, data, "thought_delete_block", graph.get("id") or "",
                           t("assistant.step_thought_block"), body)


def _act_thought_move_block(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    db = _thought_db()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_move_block", t("assistant.step_thought_block"), error)
    block, error = _pick_thought_block(graph, db, action.get("block") or action.get("ref"))
    if error:
        return _thought_fail("thought_move_block", t("assistant.step_thought_block"), error)
    after_ref = str(action.get("after") or "").strip()
    chain_id = str(action.get("chain") or action.get("group") or "").strip()
    if after_ref and chain_id:
        return _thought_fail("thought_move_block", t("assistant.step_thought_block"),
                             t("assistant.thought_place_conflict"))
    target = None
    after_block = None
    if after_ref:
        after_block, error = _pick_thought_block(graph, db, after_ref)
        if error:
            return _thought_fail("thought_move_block", t("assistant.step_thought_block"), error)
        if after_block.get("id") == block.get("id"):
            return _thought_fail("thought_move_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_move_self"))
        target = _thought_chain_of(graph, after_block.get("id") or "")
        if after_block.get("parent") or target is None:
            return _thought_fail("thought_move_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_not_in_chain", ref=after_ref))
    elif chain_id:
        target = next((item for item in graph.get("chains") or [] if item.get("id") == chain_id), None)
        if target is None:
            return _thought_fail("thought_move_block", t("assistant.step_thought_block"),
                                 t("assistant.thought_chain_missing", ref=chain_id))
    target_is_new = target is None
    if target_is_new:
        target = _thought_new_chain(graph, "thought_move_block")

    # Take the block out of its current chain (a container keeps its children).
    old_chain = _thought_chain_of(graph, block.get("id") or "")
    was_nested = bool(block.get("parent"))
    if old_chain:
        old_chain["blocks"] = [block_id for block_id in old_chain.get("blocks") or []
                               if block_id != block.get("id")]
        if not old_chain.get("blocks") and old_chain is not target:
            _thought_drop_chain(graph, old_chain.get("id"))
    block["parent"] = ""
    if target_is_new and not was_nested:
        # Taking a block off should keep it where it was.
        block.setdefault("x", 0.0)
        block.setdefault("y", 0.0)
    else:
        _thought_place_top_block(graph, block, target, after_block)
    if after_block is not None and after_block.get("id") in (target.get("blocks") or []):
        ids = target.setdefault("blocks", [])
        ids.insert(ids.index(after_block["id"]) + 1, block.get("id"))
    else:
        target.setdefault("blocks", []).append(block.get("id"))
    where = _thought_where(graph, db, block)
    body = t("assistant.thought_block_moved", title=_thought_block_label(db, block),
             id=block.get("id") or "", where=where)
    return _thought_commit(turn, data, "thought_move_block", graph.get("id") or "",
                           t("assistant.step_thought_block"), body)


def _thought_endpoint(graph: dict, db: dict, kind: str, ref: str) -> tuple:
    kind = str(kind or "block").strip().lower()
    if kind not in thoughtmap.ENDPOINT_TYPES:
        return None, None, t("assistant.thought_bad_endpoint", value=kind or "?")
    if kind == "chain":
        chain = next((item for item in graph.get("chains") or []
                      if item.get("id") == str(ref or "").strip()), None)
        if chain is None:
            return None, None, t("assistant.thought_chain_missing", ref=ref)
        return kind, chain.get("id"), ""
    block, error = _pick_thought_block(graph, db, ref)
    if error:
        return None, None, error
    return kind, block.get("id"), ""


def _act_thought_link(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    db = _thought_db()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_link", t("assistant.step_thought_link"), error)
    from_type, from_id, error = _thought_endpoint(graph, db, action.get("fromType") or "block",
                                                   action.get("from"))
    if error:
        return _thought_fail("thought_link", t("assistant.step_thought_link"), error)
    to_type, to_id, error = _thought_endpoint(graph, db, action.get("toType") or "block", action.get("to"))
    if error:
        return _thought_fail("thought_link", t("assistant.step_thought_link"), error)
    if from_type == to_type and from_id == to_id:
        return _thought_fail("thought_link", t("assistant.step_thought_link"),
                             t("assistant.thought_link_self"))
    directed = action.get("directed", True) is not False
    link_type = str(action.get("type") or "").strip() or t("thought.default_type")
    note = str(action.get("note") or "").strip()
    wanted = {(from_type, from_id), (to_type, to_id)}
    for edge in graph.get("edges") or []:
        existing = {(edge.get("fromType"), edge.get("from")), (edge.get("toType"), edge.get("to"))}
        if directed:
            if ((edge.get("fromType"), edge.get("from")) == (from_type, from_id)
                    and (edge.get("toType"), edge.get("to")) == (to_type, to_id)) \
                    and edge.get("directed") is not False \
                    and (edge.get("type") or "") == link_type:
                return _thought_fail("thought_link", t("assistant.step_thought_link"),
                                     t("assistant.thought_link_exists"))
        elif existing == wanted and edge.get("directed") is False \
                and (edge.get("type") or "") == link_type:
            return _thought_fail("thought_link", t("assistant.step_thought_link"),
                                 t("assistant.thought_link_exists"))
    edge = {"id": store.new_id("tx"), "from": from_id, "fromType": from_type,
            "to": to_id, "toType": to_type, "type": link_type,
            "directed": directed, "note": note[:thoughtmap.NOTE_LIMIT]}
    graph.setdefault("edges", []).append(edge)
    body = t("assistant.thought_link_added", id=edge["id"],
             source=_thought_endpoint_text(graph, db, from_type, from_id),
             target=_thought_endpoint_text(graph, db, to_type, to_id), type=link_type)
    return _thought_commit(turn, data, "thought_link", graph.get("id") or "",
                           t("assistant.step_thought_link"), body)


def _act_thought_unlink(turn: _Turn, action: dict) -> tuple:
    data = _thought_data()
    db = _thought_db()
    graph, error = _pick_thought_graph(data, action.get("graph") or action.get("graph_id"))
    if error:
        return _thought_fail("thought_unlink", t("assistant.step_thought_link"), error)
    edge_id = str(action.get("edge") or "").strip()
    graph_edges = graph.get("edges") or []
    matches = [edge for edge in graph_edges if edge.get("id") == edge_id] if edge_id else []
    if not matches:
        if not action.get("from") or not action.get("to"):
            return _thought_fail("thought_unlink", t("assistant.step_thought_link"),
                                 t("assistant.thought_edge_required"))
        from_type, from_id, error = _thought_endpoint(graph, db, action.get("fromType") or "block",
                                                       action.get("from"))
        if error:
            return _thought_fail("thought_unlink", t("assistant.step_thought_link"), error)
        to_type, to_id, error = _thought_endpoint(graph, db, action.get("toType") or "block",
                                                   action.get("to"))
        if error:
            return _thought_fail("thought_unlink", t("assistant.step_thought_link"), error)
        for edge in graph_edges:
            ends = {(edge.get("fromType"), edge.get("from")), (edge.get("toType"), edge.get("to"))}
            wanted = {(from_type, from_id), (to_type, to_id)}
            if ends == wanted and (not action.get("type") or edge.get("type") == action.get("type")):
                matches.append(edge)
    if not matches:
        return _thought_fail("thought_unlink", t("assistant.step_thought_link"),
                             t("assistant.thought_edge_missing", ref=edge_id or "?"))
    if len(matches) > 1:
        return _thought_fail("thought_unlink", t("assistant.step_thought_link"),
                             t("assistant.thought_edge_ambiguous"))
    edge = matches[0]
    graph["edges"] = [item for item in graph_edges if item is not edge]
    body = t("assistant.thought_link_removed", id=edge.get("id") or "")
    return _thought_commit(turn, data, "thought_unlink", graph.get("id") or "",
                           t("assistant.step_thought_link"), body)


def _execute(turn: _Turn, action: dict) -> tuple:
    """执行一个动作；任何异常都转成观察结果交给模型自行补救。"""
    tool = str((action or {}).get("tool") or "").strip().lower()
    try:
        if tool in ("list", "search", "list_settings"):
            return _act_list(action)
        if tool in ("read", "get", "read_setting"):
            return _act_read(action)
        if tool in ("create", "add", "create_setting"):
            return _act_create(turn, action)
        if tool in ("update", "edit", "update_setting"):
            return _act_update(turn, action)
        if tool in ("delete", "remove", "delete_setting"):
            return _act_delete(turn, action)
        if tool in ("chapters", "list_chapters"):
            return _act_chapters(action)
        if tool in ("thought_list", "list_thoughtmaps", "list_thought_maps"):
            return _act_thought_list(action)
        if tool in ("thought_read", "read_thoughtmap", "read_thought_map"):
            return _act_thought_read(action)
        if tool in ("thought_add_graph", "thoughtmap_add_graph"):
            return _act_thought_add_graph(turn, action)
        if tool in ("thought_rename_graph", "thoughtmap_rename_graph"):
            return _act_thought_rename_graph(turn, action)
        if tool in ("thought_delete_graph", "thoughtmap_delete_graph"):
            return _act_thought_delete_graph(turn, action)
        if tool in ("thought_add_block", "thoughtmap_add_block"):
            return _act_thought_add_block(turn, action)
        if tool in ("thought_update_block", "thoughtmap_update_block"):
            return _act_thought_update_block(turn, action)
        if tool in ("thought_delete_block", "thoughtmap_delete_block"):
            return _act_thought_delete_block(turn, action)
        if tool in ("thought_move_block", "thoughtmap_move_block"):
            return _act_thought_move_block(turn, action)
        if tool in ("thought_link", "thoughtmap_link"):
            return _act_thought_link(turn, action)
        if tool in ("thought_unlink", "thoughtmap_unlink"):
            return _act_thought_unlink(turn, action)
    except Exception as exc:  # noqa: BLE001
        logger.log_exception("AI", "assistant action failed", exc, tool=tool)
        body = f"{type(exc).__name__}: {exc}"
        return _step(tool or "?", str(action.get("target") or ""), False,
                     t("assistant.step_failed"), body), body
    body = t("assistant.unknown_tool", tool=tool or "?")
    return _step(tool or "?", "", False, t("assistant.step_failed"), body), body


# ─────────────────────────────────────────────
# 撤销日志
# ─────────────────────────────────────────────
def _journal_path():
    novel_id = store.active_novel_id()
    if not novel_id:
        return None
    try:
        base = store.novel_data_dir(novel_id)
    except Exception:  # noqa: BLE001 - 没有活动作品时无日志可写
        return None
    return base / "assistant_journal.json"


def _load_journal() -> dict:
    path = _journal_path()
    if path is None or not path.exists():
        return {"turns": []}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {"turns": []}
    if not isinstance(data, dict) or not isinstance(data.get("turns"), list):
        return {"turns": []}
    return data


def _save_journal(data: dict) -> None:
    path = _journal_path()
    if path is None:
        return
    turns = data.get("turns") or []
    if len(turns) > JOURNAL_LIMIT:
        data["turns"] = turns[-JOURNAL_LIMIT:]
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1),
                       encoding="utf-8")
        tmp.replace(path)
    except OSError as exc:
        logger.log_exception("DATA", "assistant journal write failed", exc)


def journal_turns(limit: int = 10) -> list:
    """最近的助手改动记录（给界面显示「哪些轮可以撤销」）。"""
    turns = _load_journal().get("turns") or []
    return turns[-limit:]


def undo(turn_id: str) -> dict | None:
    """按轮回滚：创建→删除，修改/删除→写回快照。"""
    journal = _load_journal()
    target = None
    for turn in journal.get("turns") or []:
        if str(turn.get("id")) == str(turn_id):
            target = turn
            break
    if target is None or target.get("undone"):
        return None
    restored = removed = 0
    for op in reversed(target.get("ops") or []):
        coll = str(op.get("coll") or "")
        kind = op.get("kind")
        before = op.get("before") if isinstance(op.get("before"), dict) else None
        if kind == "replace" and coll == "thoughtmap":
            if before is not None:
                store.save("thoughtmap", thoughtmap.normalize(before))
                restored += 1
            continue
        if not _editable(coll):
            continue
        data = store.load(coll) or {"items": []}
        items = list(data.get("items") or [])
        if kind == "create":
            kept = [rec for rec in items if rec.get("id") != op.get("id")]
            if len(kept) != len(items):
                removed += 1
            items = kept
        elif kind == "update" and before:
            items = [before if rec.get("id") == op.get("id") else rec for rec in items]
            restored += 1
        elif kind == "delete" and before:
            if not any(rec.get("id") == op.get("id") for rec in items):
                items.append(before)
            restored += 1
        data["items"] = items
        store.save(coll, data)
    target["undone"] = True
    target["undone_at"] = store.now_str()
    _save_journal(journal)
    return {"turn_id": str(turn_id), "restored": restored, "removed": removed}


# ─────────────────────────────────────────────
# 一轮对话
# ─────────────────────────────────────────────
def _settings(config: dict) -> dict:
    """助手的调用参数：中等推理、稳定取样，偏好结构化输出。"""
    base = ai.mode_settings(config, {"effort": "medium", "max_tokens": 16000,
                                     "top_p": 0.9, "temperature": 0.2,
                                     "thinking": True})
    return base


def has_tool_markup(text: str) -> bool:
    # 旧记录可能是 HTML 转义后的标记。不能从这些标签中提取或执行内嵌 JSON。
    return bool(re.search(r"<\s*/?\s*(?:[｜|]+\s*DSML|(?:tool_calls?|invoke|think)\b)",
                          unescape(text), re.IGNORECASE))


def _model_json(text: str) -> dict | None:
    if has_tool_markup(text):
        return None
    try:
        data = parse_json(text, expect="object")
    except ParseError:
        return None
    actions = data.get("actions")
    if actions:
        if not isinstance(actions, list) or not all(
            isinstance(item, dict) and isinstance(item.get("tool"), str) and item["tool"].strip()
            for item in actions
        ):
            return None
        return data
    reply = data.get("reply") or data.get("text")
    if not isinstance(reply, str) or not reply.strip() or has_tool_markup(reply):
        return None
    return data


def run(config: dict, db: dict | None, history_messages: list, prompt: str,
        chat_fn, on_step=None, should_stop=None, override: dict | None = None) -> dict:
    """跑完一轮：模型 ↔ 动作循环，返回答复、步骤与撤销信息。

    ``should_stop`` 为真时立刻收手（用户点了停止、连接已断开），
    已经执行的动作仍然记进撤销日志，不会留下无法回滚的半截改动。
    """
    db = db if isinstance(db, dict) else store.load_all()
    started = time.time()
    turn = _Turn()
    messages = [{"role": "system", "content": system_message(db)}]
    for message in history_messages or []:
        if isinstance(message, dict) and message.get("role") in ("user", "assistant"):
            messages.append({"role": message["role"],
                             "content": str(message.get("content") or "")})
    messages.append({"role": "user", "content": str(prompt or "").strip()})

    settings = _settings(config)
    for key, value in (override or {}).items():
        if key in ("model", "effort") and value not in (None, ""):
            settings[key] = value
    reply = ""
    rounds = 0
    model = ""
    usage: dict = {}
    retried = False
    for rounds in range(1, MAX_ROUNDS + 1):
        if should_stop and should_stop():
            reply = reply or t("assistant.stopped")
            break
        # 每次用户请求最多补一次格式纠正，只重发当前模型调用，保留已经执行的动作和观察。
        request = messages
        while True:
            try:
                result = chat_fn(config, settings, request)
            except ai.EmptyResponse:
                result = {}
            except ai.AIError:
                if not turn.undoable:
                    raise
                reply = t("assistant.partial_failure")
                data = None
                break
            raw = str(result.get("text") or "")
            model = result.get("model") or model
            if result.get("usage"):
                usage = result["usage"]
            data = _model_json(raw)
            if data is not None:
                break
            if should_stop and should_stop():
                reply = t("assistant.stopped")
                break
            if retried:
                if not turn.undoable:
                    raise ai.AIError(t("assistant.format_failed"))
                reply = t("assistant.partial_failure")
                break
            retried = True
            corrected = messages[-1]["content"] + "\n\n" + t("assistant.format_retry")
            request = [*messages[:-1], {"role": "user", "content": corrected}]
        if data is None:
            break
        actions = data.get("actions")
        if isinstance(actions, list) and actions:
            observations = []
            for action in actions[:MAX_ACTIONS]:
                step, body = _execute(turn, action if isinstance(action, dict) else {})
                turn.steps.append(step)
                if on_step:
                    on_step(step)
                observations.append(f"- {body}")
            messages.append({"role": "assistant", "content": raw})
            messages.append({"role": "user", "content":
                             t("assistant.observation") + "\n" + "\n".join(observations)})
            continue
        reply = (data.get("reply") or data["text"]).strip()
        break

    if not reply:
        reply = t("assistant.no_reply")

    turn_id = ""
    if turn.undoable:
        turn_id = store.new_id("ag")
        journal = _load_journal()
        journal.setdefault("turns", []).append({
            "id": turn_id,
            "created": store.now_str(),
            "prompt": str(prompt or "").strip()[:120],
            "ops": turn.ops,
            "undone": False,
        })
        _save_journal(journal)

    return {
        "reply": reply,
        "steps": turn.steps,
        "turn_id": turn_id,
        "undoable": turn.undoable,
        "changes": len(turn.ops),
        "rounds": rounds,
        "model": model,
        "usage": usage,
        "elapsed": round(time.time() - started, 2),
    }
