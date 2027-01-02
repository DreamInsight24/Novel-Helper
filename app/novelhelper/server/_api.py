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

from __future__ import annotations

from ..localization import t
from .. import localization
from .. import APP_VERSION

import re
import urllib.parse
from pathlib import Path

from .. import ai, cloud, context, history, logger, media_store, networks, project, prompts as prompts_mod, providers, store, relations, cards, thoughtmap
from ..ports import PortConfigError, normalize_server_config
from ._helpers import _api_ready, _surface_error
from ._language import first_run, save_language
from ._state import _RUN_STATE, cancel_run


def _preserve_language_fields(data: dict) -> dict:
    """Keep language/initial_language (managed by server/_language.py) across generic saves.

    A stale client may POST a config copy captured before a language switch; without
    this guard that save could drop or roll back the stored language, and the
    first-run wizard would reappear after a reload. These fields only change through
    POST /api/settings/language.
    """
    try:
        existing = store.load("config")
    except Exception:  # noqa: BLE001 - fall back to the posted data
        return data
    if not isinstance(existing, dict):
        return data
    for key in ("language", "initial_language"):
        # These fields are owned by the dedicated language endpoint. Prefer the
        # stored values even when a stale client posts older ones, otherwise a
        # debounced save captured before a switch could roll the language back and
        # make the first-run wizard reappear after a reload.
        if key in existing:
            data[key] = existing[key]
        else:
            data.pop(key, None)
    return data


class _ApiMixin:
    def _workspace_file(self, body: dict) -> Path:
        """Resolve new filenames on the server; constrain legacy workspace paths."""
        novel = store.active_novel_id()
        if body.get("novel_id") is not None and body["novel_id"] != novel:
            raise ValueError(t("errors.workspace_changed"))
        directory = body.get("directory")
        if directory:
            roots = {"import": store.io_in, "export": store.io_out, "text": store.text_dir}
            if directory not in roots:
                raise ValueError(t("errors.workspace_directory"))
            filename = str(body.get("filename") or "")
            if not filename or filename in (".", "..") or any(c in filename for c in ("/", "\\", ":")):
                raise ValueError(t("errors.workspace_filename"))
            base = roots[directory]().resolve()
            target = (base / filename).resolve()
            if not target.is_relative_to(base):
                raise PermissionError(t("errors.path_outside", path=filename))
            return target
        value = str(body.get("path") or "").replace("\\", "/")
        if not value:
            raise ValueError(t("errors.workspace_filename"))
        target = Path(value).expanduser()
        target = target.resolve() if target.is_absolute() else project.safe_rel(value)
        workspace = (store.PROJECT_ROOT / "workspace").resolve()
        if novel and target.is_relative_to(workspace):
            active = (workspace / "novels" / novel).resolve()
            if not target.is_relative_to(active):
                raise PermissionError(t("errors.path_outside", path=value))
        return target

    def _api(self, method: str, path: str, query: dict):
        if method == "GET" and path == "/api/i18n":
            self._json({**localization.get_languages(), "version": APP_VERSION,
                        "first_run": first_run()})
            return
        if method == "GET" and path.startswith("/api/i18n/"):
            lang = localization.resolve_language(path[len("/api/i18n/"):])
            self._json({"lang": lang, "messages": localization.get_translations(lang)})
            return
        if method == "POST" and path == "/api/settings/language":
            # In-flight generation is unaffected: each request's language is fixed
            # at dispatch time by language_context, so the process default may change.
            body = self._body()
            lang = str(body.get("language") or "").strip()
            if not lang:
                self._error(t("errors.language_required"), status=400)
                return
            saved = save_language(lang)
            logger.log_event("CONFIG", "language", language=saved)
            self._json({"ok": True, "language": saved,
                        "current": localization.get_language()})
            return
        if path == '/api/cards' and method == 'GET':
            self._json({'ok': True, **cards.list_cards()})
            return
        if path == '/api/cards' and method == 'POST':
            card = cards.save_card(self._body())
            self._json({'ok': True, 'card': card, **cards.list_cards()})
            return
        if path == '/api/cards/delete' and method == 'POST':
            body = self._body()
            if not isinstance(body, dict):
                raise ValueError(t('cards.invalid_data'))
            cards.delete_card(body.get('id') or '')
            self._json({'ok': True, **cards.list_cards()})
            return
        if path == '/api/cards/image' and method == 'POST':
            body = self._body()
            if not isinstance(body, dict):
                raise ValueError(t('cards.invalid_data'))
            card = cards.save_image(body.get('id') or '', body.get('data_url') or '')
            self._json({'ok': True, 'card': card, **cards.list_cards()})
            return
        if path.startswith('/api/cards/images/') and method == 'GET':
            target, content_type = cards.image_file(path[len('/api/cards/images/'):])
            self._send(200, target.read_bytes(), content_type)
            return
        if path == "/api/media/upload" and method == "POST":
            novel_id = store.active_novel_id()
            if not novel_id:
                self._error(t('errors.novel_not_open'))
                return
            body = self._body()
            try:
                name = media_store.save_upload(novel_id, body.get("data_url") or "",
                                         body.get("kind") or "img")
            except ValueError:
                self._error(t('cards.invalid_data'))
                return
            self._json({"ok": True, "name": name, "url": "/api/media/" + name})
            return

        if path.startswith("/api/media/") and method == "GET":
            name = urllib.parse.unquote(path[len("/api/media/"):])
            novel_id = store.active_novel_id() or ""
            try:
                target, content_type = media_store.media_file(novel_id, name)
            except (FileNotFoundError, OSError):
                # 从角色卡导入的人物可能还引用全局角色卡图片；第一次读取时把它
                # 复制到当前作品的 media 目录，之后作品独立保存这张图。
                try:
                    source, content_type = cards.image_file(name)
                    if not novel_id:
                        raise FileNotFoundError(name)
                    target = media_store.adopt_file(novel_id, source)
                except (FileNotFoundError, OSError, ValueError):
                    self._error(t('errors.file_missing', detail=name), status=404)
                    return
            self._send(200, target.read_bytes(), content_type)
            return

        if path == "/api/cloud/status" and method == "GET":
            self._json({"ok": True, **cloud.status()})
            return

        if path == "/api/cloud/list" and method == "GET":
            self._json(cloud.list_remote(query.get("q") or ""))
            return

        if path == "/api/cloud/download" and method == "POST":
            body = self._body()
            self._json(cloud.download(body.get("id") or "", body.get("name") or ""))
            return

        if path == "/api/cloud/upload" and method == "POST":
            body = self._body()
            self._json(cloud.queue_upload(body))
            return

        if path == "/api/cloud/pending" and method == "GET":
            self._json(cloud.pending())
            return

        if method == "GET" and path == "/api/novels":
            self._json({"ok": True, "active_novel_id": store.active_novel_id(),
                        "novels": store.list_novels()})
            return
        if method == "GET" and path == "/api/novels/current":
            novel_id = store.active_novel_id()
            self._json({"ok": True, "active_novel_id": novel_id,
                        "novel": store.read_novel(novel_id) if novel_id else None})
            return
        if method == "POST" and path == "/api/novels":
            body = self._body()
            novel = store.create_novel(body.get("title") or "", body.get("author") or "",
                                       body.get("description") or "",
                                       mode=body.get("mode") or "normal")
            logger.log_event("NOVEL", "create", novel_id=novel["id"])
            self._json({"ok": True, "novel": novel}, status=201)
            return
        if method == "POST" and path == "/api/novels/open":
            if _RUN_STATE.get("busy"):
                self._error(t("errors.generation_locked"), status=409)
                return
            body = self._body()
            novel = store.open_novel(body.get("id") or "")
            logger.log_event("NOVEL", "open", novel_id=novel["id"])
            self._json({"ok": True, "novel": novel})
            return
        if method == "POST" and path == "/api/novels/update":
            body = self._body()
            novel = store.update_novel(body.get("id") or "", body)
            logger.log_event("NOVEL", "update", novel_id=novel["id"])
            self._json({"ok": True, "novel": novel})
            return
        if method == "POST" and path == "/api/novels/cover":
            body = self._body()
            if not isinstance(body, dict):
                raise ValueError(t("errors.novel_cover_invalid"))
            novel = store.save_novel_cover(body.get("id") or "", body.get("data_url") or "")
            logger.log_event("NOVEL", "cover", novel_id=novel["id"])
            self._json({"ok": True, "novel": novel, "novels": store.list_novels()})
            return
        if method == "GET" and path.startswith("/api/novels/cover/"):
            parts = path[len("/api/novels/cover/"):].split("/")
            if len(parts) != 2:
                raise FileNotFoundError(path)
            target, content_type = store.novel_cover_file(parts[0], parts[1])
            self._send(200, target.read_bytes(), content_type)
            return
        if method == "POST" and path == "/api/novels/delete":
            if _RUN_STATE.get("busy"):
                self._error(t("errors.generation_locked"), status=409)
                return
            body = self._body()
            deleted = store.delete_novel(body.get("id") or "", body.get("title_confirmation") or "")
            logger.log_event("NOVEL", "delete", novel_id=deleted)
            self._json({"ok": True, "deleted": deleted, "active_novel_id": store.active_novel_id()})
            return
        if method == "GET" and path == "/api/settings/config":
            global_config = store.load("config")
            novel_id = store.active_novel_id()
            novel_config = store.load_novel_config(novel_id) if novel_id else None
            self._json({"ok": True, "scope": "novel" if novel_id else "global",
                        "global": global_config, "novel": novel_config,
                        "effective": store.current_config()})
            return
        if method == "POST" and path == "/api/settings/config":
            body = self._body()
            scope = str(body.get("scope") or "global")
            data = body.get("config")
            if not isinstance(data, dict):
                self._error(t("errors.novel_config_invalid"), status=400)
                return
            if scope == "global":
                try:
                    data["server"], _ = normalize_server_config(
                        data.get("server"), debug_mode=store.DEBUG_MODE)
                except PortConfigError as exc:
                    self._error(t("errors.port_invalid", reason=str(exc)), status=400)
                    return
                saved = store.save("config", _preserve_language_fields(data))
            elif scope == "novel" and store.active_novel_id():
                saved = store.save_novel_config(store.active_novel_id(), data)
            else:
                self._error(t("errors.novel_active_required"), status=409)
                return
            self._json({"ok": True, "scope": scope, "saved": str(saved),
                        "effective": store.current_config()})
            return
        if method == "GET" and path == "/api/state":
            novel_id = store.active_novel_id()
            if not novel_id:
                self._json({"ok": True, "active_novel_id": "", "novel": None,
                            "collections": {"config": store.current_config()},
                            "sources": [], "chapters": [], "io": [],
                            "root": str(store.PROJECT_ROOT),
                            "data_dir": str(store.DATA_DIR),
                            "paths": {"root": str(store.PROJECT_ROOT),
                                      "data_dir": str(store.DATA_DIR)},
                            "providers": providers.public_providers(),
                            "default_modes": prompts_mod.default_modes(),
                            "efforts": list(providers.EFFORTS),
                            "api_ready": _api_ready(store.current_config())})
                return
            raw_relations = store.load('relations')
            collections = store.load_all()
            relation_warnings = []
            relations.normalize(raw_relations, collections, warnings=relation_warnings)
            self._json({
                "ok": True,
                "relation_discarded": len(relation_warnings),
                "active_novel_id": novel_id,
                "novel": store.read_novel(novel_id),
                "collections": collections,
                "sources": project.import_sources(),
                "chapters": project.list_chapters(),
                "io": project.list_text(),
                "root": str(store.PROJECT_ROOT),
                "data_dir": str(store.DATA_DIR),
                "export_dir": str(store.io_out()),
                "import_dir": str(store.io_in()),
                "text_dir": str(store.text_dir()),
                "debug": store.DEBUG_MODE,
                "runtime_root": str(store.RUNTIME_ROOT),
                "log_file": str(logger.session_file()),
                "providers": providers.public_providers(),
                "default_modes": prompts_mod.default_modes(),
                "efforts": list(providers.EFFORTS),
                "api_ready": _api_ready(store.current_config()),
            })
            return

        if path == "/api/workstation/status" and method == "GET":
            self._json({"ok": True, **_RUN_STATE})
            return

        if path == "/api/workstation/modes" and method == "GET":
            self._json({"ok": True, "modes": store.load("modes").get("items") or []})
            return

        if path == "/api/workstation/cancel" and method == "POST":
            # 让前端"停止生成"能立刻重新发起：标记结果作废并放开生成槽位。
            cancelled = cancel_run()
            logger.log_event("AI", "cancel_run", cancelled=cancelled)
            self._json({"ok": True, "cancelled": cancelled})
            return

        if path == "/api/history" and method == "GET":
            self._json({"ok": True, "items": history.list_sessions(),
                        "current": history.current_session_id()})
            return

        history_match = re.match(r"^/api/history/([A-Za-z0-9_-]+)$", path)
        if history_match and method == "GET":
            session = history.load_session(history_match.group(1))
            if session is None:
                self._error(t('errors.session_missing'), status=404)
                return
            self._json({"ok": True, "session": history.session_for_client(session, store.load_all())})
            return

        match = re.match(r"^/api/collections/([a-z_]+)$", path)
        if match:
            name = match.group(1)
            if method == "GET":
                stored = store.load(name)
                if name == "networks":
                    stored = networks.normalize(stored)
                elif name == "thoughtmap":
                    stored = thoughtmap.normalize(stored)
                self._json({"ok": True, "name": name, "data": stored})
                return
            body = self._body()
            data = body.get("data")
            if name == "config" and isinstance(data, dict):
                data = _preserve_language_fields(data)
            if name == 'relations':
                if body.get('novel_id') is not None and body['novel_id'] != store.active_novel_id():
                    raise ValueError(t('errors.workspace_changed'))
                discarded = []
                data = relations.normalize(data, store.load_all(), warnings=discarded)
                saved = store.save(name, data)
                self._json({'ok': True, 'saved': str(saved), 'data': store.load('relations'),
                            'factions': store.load('factions'), 'discarded': len(discarded)})
                return
            normalized = None
            if name == 'networks':
                data = normalized = networks.normalize(data)
            elif name == 'thoughtmap':
                data = normalized = thoughtmap.normalize(data)
            saved = store.save(name, data)
            logger.log_event("DATA", "save", collection=name, path=str(saved))
            self._json({"ok": True, "saved": str(saved), "data": normalized} if normalized is not None
                       else {"ok": True, "saved": str(saved)})
            return

        if path == "/api/workspace/files" and method == "GET":
            self._json({"ok": True, "active_novel_id": store.active_novel_id(),
                        "sources": project.import_sources(), "io": project.list_text(),
                        "exports": project.list_io(), "import_dir": str(store.io_in()),
                        "export_dir": str(store.io_out()), "text_dir": str(store.text_dir())})
            return

        if path == "/api/file" and method == "GET":
            rel = (query.get("path") or [""])[0]
            self._json({"ok": True, "path": rel, "content": project.read_text(self._workspace_file({"path": rel}))})
            return

        if path == "/api/import" and method == "POST":
            self._import()
            return

        if path == "/api/export" and method == "POST":
            body = self._body()
            coll = body.get("collection") or ""
            if not store.known_collection(coll):
                self._error(t('errors.unknown_collection', name=coll))
                return
            db = store.load_all()
            fmt = (body.get("format") or "txt").lower()
            if fmt == "json":
                target = project.save_json(coll, db, body.get("filename") or "")
            else:
                target = project.save_txt(coll, db, body.get("filename") or "")
            logger.log_event("DATA", "export", collection=coll, format=fmt, path=str(target))
            self._json({"ok": True, "path": str(target), "rel": project.rel_str(target)})
            return

        if path == "/api/backup" and method == "POST":
            target = store.backup_all()
            logger.log_event("DATA", "backup", path=str(target))
            self._json({"ok": True, "path": str(target)})
            return

        if path == "/api/move" and method == "POST":
            self._move()
            return

        if path == "/api/sections/auto-sort" and method == "POST":
            self._auto_sort()
            return

        if path == "/api/chapters" and method == "POST":
            body = self._body()
            content = body.get("content") or ""
            if not content.strip():
                self._error(t('errors.empty_not_saved'))
                return
            target = project.write_chapter(content, str(body.get("name") or ""))
            self._json({"ok": True, "path": str(target), "rel": project.rel_str(target),
                        "chapters": project.list_chapters()})
            return

        if path == "/api/chapters/new" and method == "POST":
            body = self._body()
            target = project.create_chapter(str(body.get("name") or ""))
            logger.log_event("DATA", "chapter_new", path=str(target))
            self._json({"ok": True, "path": str(target), "rel": project.rel_str(target),
                        "name": target.name, "chapters": project.list_chapters()})
            return

        if path == "/api/chapters/rename" and method == "POST":
            body = self._body()
            rel = str(body.get("path") or "")
            if not rel:
                self._error(t('errors.chapter_name_required'))
                return
            source = self._workspace_file({"path": rel})
            target = project.rename_chapter(source, str(body.get("name") or ""))
            self._json({"ok": True, "path": project.rel_str(target), "old": rel,
                        "name": target.name, "chapters": project.list_chapters()})
            return

        if path == "/api/chapters/reorder" and method == "POST":
            body = self._body()
            if body.get("novel_id") is not None and body["novel_id"] != store.active_novel_id():
                raise ValueError(t('errors.workspace_changed'))
            paths = body.get("paths")
            if not isinstance(paths, list):
                raise ValueError(t('errors.chapter_order_invalid'))
            chapters = project.reorder_chapters([str(item) for item in paths if item])
            self._json({"ok": True, "chapters": chapters})
            return

        if path == "/api/book/export" and method == "POST":
            if not store.active_novel_id():
                self._error(t('errors.novel_active_required'), status=409)
                return
            body = self._body()
            fmt = str(body.get("format") or "txt").lower()
            target = project.export_book(fmt)
            logger.log_event("DATA", "book_export", format=fmt, path=str(target))
            self._json({"ok": True, "format": fmt, "path": str(target),
                        "rel": project.rel_str(target), "size": target.stat().st_size})
            return

        if path == "/api/output" and method == "POST":
            body = self._body()
            content = body.get("content") or ""
            if not content.strip():
                self._error(t('errors.empty_not_saved'))
                return
            target = project.write_output(content, body.get("mode") or "AI 工作站生成", (body.get("name") or "").strip())
            logger.log_event("DATA", "output", path=str(target), chars=len(content))
            self._json({"ok": True, "path": str(target), "rel": project.rel_str(target),
                        "chapters": project.list_chapters()})
            return

        if path == "/api/plan" and method == "POST":
            body = self._body()
            target = project.write_plan(body.get("content") or "", body.get("chapter") or "")
            self._json({"ok": True, "path": str(target), "rel": project.rel_str(target)})
            return

        if path == "/api/txt" and method == "POST":
            body = self._body()
            target = project.write_txt_from_md(
                body.get("path") or "",
                blank_mode=body.get("blank_mode") or "compact",
                keep_advice=bool(body.get("keep_advice")),
            )
            self._json({"ok": True, "path": str(target), "size": target.stat().st_size})
            return

        if path == "/api/io/save" and method == "POST":
            body = self._body()
            target = self._workspace_file(body)
            project.write_text(target, body.get("content") or "", encoding=body.get("encoding") or "utf-8")
            self._json({"ok": True, "path": project.rel_str(target), "io": project.list_text(),
                        "sources": project.import_sources()})
            return

        if path == "/api/io/export" and method == "POST":
            body = self._body()
            target = self._workspace_file(body)
            if target.exists() and not body.get("overwrite") and not body.get("directory"):
                self._json({"ok": True, "exists": True, "path": str(target)})
                return
            if body.get("directory"):
                target.parent.mkdir(parents=True, exist_ok=True)
                # A default export never replaces an existing file.
                target = project.write_numbered(target, body.get("content") or "", body.get("encoding") or "utf-8")
            else:
                project.write_external(str(target), body.get("content") or "", body.get("encoding") or "utf-8")
            self._json({"ok": True, "path": str(target), "size": target.stat().st_size})
            return

        if path == "/api/io/browse" and method == "GET":
            self._json({"ok": True, **project.browse((query.get("path") or [""])[0])})
            return

        if path == "/api/models" and method == "POST":
            body = self._body()
            config = body.get("config") or store.current_config()
            result = ai.list_models(config)
            logger.log_event("MODEL", "list", provider=result.get("provider"),
                             endpoint=result.get("endpoint"), count=len(result.get("models") or []))
            self._json({"ok": True, **result})
            return

        if path == "/api/client-log" and method == "POST":
            body = self._body()
            logger.log_event(
                "CLIENT", body.get("level") or "info",
                message=body.get("message") or "",
                detail=body.get("detail") or "",
            )
            self._json({"ok": True})
            return

        if path == "/api/ai/preview" and method == "POST":
            body = self._body()
            db = store.load_all()
            mode_id = body.get("mode_id") or body.get("work_mode") or "draft"
            mode = context.find_mode(db, mode_id)
            if mode is None:
                self._error(t('errors.mode_missing', id=mode_id))
                return
            surface = (body.get("surface") or "").strip()
            if surface:
                error = _surface_error(mode, surface)
                if error:
                    self._error(error)
                    return
            assembled = context.assemble_mode(
                db.get("config") or store.current_config(), db,
                dict(body.get("selection") or {}, prompt=body.get("prompt") or ""), mode,
                work_prompt=body.get("work_prompt") or "",
                source_text=body.get("source_text") or "",
            )
            prior = history.context_messages(body.get("session_id") or "") if surface == "workstation" else []
            self._json({"ok": True, "system": assembled["system"], "user": assembled["user"], "history": prior})
            return

        if path == "/api/ai/ping" and method == "POST":
            body = self._body()
            config = body.get("config") or store.current_config()
            self._json({"ok": True, "result": ai.ping(config, body.get("model") or "")})
            return

        if path == "/api/ai/setting-gen" and method == "POST":
            self._ai_setting_gen()
            return

        if path == "/api/ai/setting-gen/undo" and method == "POST":
            self._ai_setting_gen_undo()
            return

        if path == "/api/ai/run" and method == "POST":
            self._ai_run()
            return

        if path == "/api/assistant/preview" and method == "POST":
            self._assistant_preview()
            return
        if path == "/api/assistant/stream" and method == "POST":
            self._assistant_stream()
            return
        if path == "/api/assistant/undo" and method == "POST":
            self._assistant_undo()
            return

        if path == "/api/assistant/journal" and method == "GET":
            self._assistant_journal()
            return

        if path == "/api/workstation/run" and method == "POST":
            self._workstation_run()
            return

        if path == "/api/workstation/stream" and method == "POST":
            self._workstation_stream()
            return

        if path == "/api/revision/stream" and method == "POST":
            self._revision_stream()
            return

        if path == "/api/revision/sessions" and method == "GET":
            self._revision_sessions()
            return

        if path == "/api/revision/session" and method == "GET":
            self._revision_session(query)
            return

        if path == "/api/revision/delete" and method == "POST":
            self._revision_delete()
            return

        if path == "/api/revision/cancel" and method == "POST":
            self._revision_cancel()
            return

        if path == "/api/history/current" and method == "POST":
            body = self._body()
            session = history.set_current(body.get("id") or "")
            self._json({"ok": True, "current": history.current_session_id(),
                        "session": history.session_for_client(session, store.load_all()) if session else None})
            return

        if path == "/api/history/rename" and method == "POST":
            body = self._body()
            session = history.load_session(body.get("id") or "")
            title = str(body.get("title") or "").strip()[:160]
            if not session or not title:
                self._error(t('errors.invalid_session_id'))
                return
            session["title"] = title
            history.save_session(session)
            self._json({"ok": True})
            return

        if path == "/api/history/new" and method == "POST":
            body = self._body()
            session = history.create_session(body.get("title") or "",
                                             body.get("mode") or "draft")
            self._json({"ok": True, "session": history.session_for_client(session, store.load_all())})
            return

        if history_match and method == "DELETE":
            ok = history.delete_session(history_match.group(1))
            self._json({"ok": ok, "current": history.current_session_id()})
            return

        self._error(t('errors.unknown_api', path=path), status=404)
