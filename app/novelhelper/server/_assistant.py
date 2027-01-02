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
novelhelper/server/_assistant.py
小说管理助手的接口：流式对话与按轮回滚。

``/api/assistant/stream`` 每帧一行 JSON：
    {"type":"start"}
    {"type":"step","step":{...}}     动作执行完就立刻推一条，界面据此显示进度
    {"type":"delta","text":"..."}   最终答复
    {"type":"done","payload":{...}} 与 /run 相同的结果结构
    {"type":"error","error":"..."}
"""
from __future__ import annotations

from .. import ai, assistant, context, history, logger, store
from ..localization import t

from ._state import _RUN_LOCK, _RUN_STATE

# 单次提问的字数上限，避免把整本正文贴进来。
MAX_PROMPT_CHARS = 40000


def _assistant_history(session_id: str) -> list[dict]:
    """预览和实际请求都跳过旧版误存的工具标记及其对应问题，不改磁盘记录。"""
    messages = history.context_messages(session_id)
    clean = []
    for question, answer in zip(messages[::2], messages[1::2]):
        if not assistant.has_tool_markup(answer["content"]):
            clean.extend((question, answer))
    return clean


def _assistant_input(db: dict, body: dict) -> str:
    """只拼装本轮选中的资料，历史中仍保留用户的原始提问。"""
    prompt = str(body.get("prompt") or "").strip()
    selection = body.get("selection") or {}
    if not selection:
        return prompt
    selected = {
        "record_selections": selection.get("record_selections") or {},
        "setting_categories": selection.get("setting_categories") or [],
        "include": {"worldmap": "worldmap" in (selection.get("setting_categories") or [])},
        "project_files": selection.get("project_files") or [],
        "extra": selection.get("extra") or "",
    }
    materials = context.build_user_message({}, db, selected, include_prompt=False)
    if not materials or not prompt:
        return materials or prompt
    return f"{materials}\n\n---\n\n## {t('assistant.question')}\n\n{prompt}"


class _AssistantMixin:
    def _assistant_preview(self):
        body = self._body()
        db = store.load_all()
        session_id = str(body.get("session_id") or "").strip() or history.current_session_id()
        self._json({
            "system": assistant.system_message(db),
            "history": _assistant_history(session_id),
            "user": _assistant_input(db, body),
        })

    def _assistant_stream(self):
        body = self._body()
        prompt = str(body.get("prompt") or "").strip()
        if not prompt:
            self._error(t('errors.assistant_empty'))
            return
        if len(prompt) > MAX_PROMPT_CHARS:
            self._error(t('errors.assistant_too_long', max=MAX_PROMPT_CHARS))
            return
        if not _RUN_LOCK.acquire(blocking=False):
            self._error(t('errors.generation_locked'), status=409)
            return
        _RUN_STATE.update(busy=True, started=store.now_str(), mode="assistant",
                          surface="assistant", transport="")
        try:
            try:
                self._stream_start()
            except OSError:
                self._stream_open = False
                return
            try:
                self._stream_write({"type": "start"})
                config = store.current_config()
                db = store.load_all()
                session_id = str(body.get("session_id") or "").strip() \
                    or history.current_session_id()
                session = history.load_session(session_id) if session_id else None
                if session is None:
                    session = history.create_session("", "assistant")
                    session_id = session["id"]
                prior = _assistant_history(session_id)
                result = assistant.run(
                    config, db, prior, _assistant_input(db, body), ai.chat_settings,
                    on_step=lambda step: self._stream_write(
                        {"type": "step", "step": step}),
                    should_stop=lambda: not getattr(self, "_stream_open", True),
                    override=body.get("override") or {},
                )
                logger.log_event(
                    "AI", "assistant_turn",
                    input_chars=len(prompt), rounds=result["rounds"],
                    changes=result["changes"], steps=len(result["steps"]),
                    model=result["model"],
                    total_tokens=(result["usage"] or {}).get("total_tokens"),
                    elapsed=result["elapsed"],
                )
                saved = history.append_turn(
                    session_id,
                    mode="assistant",
                    user_prompt=prompt,
                    output=result["reply"],
                    meta={
                        "steps": result["steps"],
                        "turn_id": result["turn_id"],
                        "undoable": result["undoable"],
                        "changes": result["changes"],
                    },
                )
                payload = {
                    "text": result["reply"],
                    "steps": result["steps"],
                    "turn_id": result["turn_id"],
                    "undoable": result["undoable"],
                    "changes": result["changes"],
                    "rounds": result["rounds"],
                    "model": result["model"],
                    "usage": result["usage"],
                    "elapsed": result["elapsed"],
                    "session_id": session_id,
                    "session": history.session_for_client(saved, store.load_all()),
                }
                self._stream_write({"type": "delta", "text": result["reply"]})
                self._stream_write({"type": "done", "payload": payload})
            except ai.AIError as exc:
                logger.log_exception("AI", "assistant failed", exc,
                                     input_chars=len(prompt))
                self._stream_write({"type": "error", "error": str(exc)})
            except Exception as exc:  # noqa: BLE001 - 流已发出，错误只能进最后一帧
                logger.log_exception("AI", "assistant crashed", exc,
                                     input_chars=len(prompt))
                self._stream_write({"type": "error",
                                    "error": f"{type(exc).__name__}: {exc}"})
            finally:
                self._stream_end()
        finally:
            _RUN_STATE.update(busy=False, started="", mode="", surface="",
                              transport="")
            _RUN_LOCK.release()

    def _assistant_undo(self):
        body = self._body()
        turn_id = str(body.get("turn_id") or "").strip()
        if not turn_id:
            self._error(t('errors.assistant_undo_missing'))
            return
        result = assistant.undo(turn_id)
        if result is None:
            self._error(t('errors.assistant_undo_missing'))
            return
        logger.log_event("AI", "assistant_undo", turn=turn_id,
                         restored=result["restored"], removed=result["removed"])
        self._json({"ok": True, "restored": result["restored"],
                    "removed": result["removed"],
                    "collections": store.load_all()})

    def _assistant_journal(self):
        """最近几轮可回滚的改动，供界面判断显示哪条撤销按钮。"""
        self._json({"ok": True, "turns": assistant.journal_turns()})
