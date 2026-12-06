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
import time

from . import logger, setting_gen, store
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
    return "\n".join(lines) if lines else "（这部作品还没有任何设定栏目）"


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
        if not _editable(coll):
            continue
        data = store.load(coll) or {"items": []}
        items = list(data.get("items") or [])
        kind = op.get("kind")
        before = op.get("before") if isinstance(op.get("before"), dict) else None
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
    from . import ai
    base = ai.mode_settings(config, {"effort": "medium", "max_tokens": 16000,
                                     "top_p": 0.9, "temperature": 0.2,
                                     "thinking": True})
    return base


def _model_json(text: str) -> dict | None:
    try:
        data = parse_json(text, expect="object")
    except ParseError:
        return None
    return data if isinstance(data, dict) else None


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
    for rounds in range(1, MAX_ROUNDS + 1):
        if should_stop and should_stop():
            reply = reply or t("assistant.stopped")
            break
        result = chat_fn(config, settings, messages)
        raw = str(result.get("text") or "")
        model = result.get("model") or model
        if result.get("usage"):
            usage = result["usage"]
        data = _model_json(raw)
        actions = data.get("actions") if isinstance(data, dict) else None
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
        reply = str((data or {}).get("reply") or (data or {}).get("text") or "").strip()
        if not reply:
            # 模型没按格式回：把原文当答复，至少不要让用户空手而归。
            reply = raw.strip()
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
