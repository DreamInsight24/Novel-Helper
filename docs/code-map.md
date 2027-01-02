# 代码映射表（面向 AI Agent）

> 用途：在对话中快速定位「某功能属于哪个文件、哪个函数」，减少盲目全局搜索。
> 用法：先查第 2 节「功能 → 代码位置总表」定位文件，再查第 3–5 节的函数索引定位实现；修改前必须用 `read`/`grep` 确认当前代码，本表只是索引，不替代源码。
> 维护：结构或函数位置变化时同步更新；路径、函数名失效即视为文档缺陷。

## 1. 架构与请求链路

- 形态：本地优先桌面应用。Python 后端（`http.server`）+ pywebview 窗口承载 `web/` 静态前端；前端无框架、无构建步骤。
- 启动链：`app/run.py` → `novelhelper.app.main()` → `novelhelper.server.serve()`（初始化目录、语言、绑定端口）→ `novelhelper.desktop.open_window()`（开屏 → 加载 `http://127.0.0.1:<port>/`）。
- 请求链：浏览器 `api()`（`web/core.js`）→ `server/_base.py` 分派 → `Handler`（`_api` / `_records` / `_generation` mixin）→ `store` / `project` / `ai` / `context` → JSON 文件或外部 AI 接口。
- 数据链：集合 JSON 存于 `data/novels/<novel_id>/`（`config` 为全局）；工作区文件存于 `workspace/novels/<novel_id>/`。
- 前端无路由库：`state.view` + `renderMain()` 的 map 决定页面，`go(view)` 切换。

## 2. 功能 → 代码位置总表

| 功能 | 前端入口 | 后端/逻辑 | 数据/资源 |
|---|---|---|---|
| 首页与作品库 | `web/core.js`: `viewHome`、`showCreateNovel`、`editNovel`、`confirmDeleteNovel`、`switchNovel`、`loadNovelList`、`coverCropFit`、`cropCoverImage`、`applySidebarState` | `server/_api.py`: `/api/novels*`；`store/_novels.py`: `create_novel`、`list_novels`、`open_novel`、`delete_novel`；`store/_defaults.py`: `schema_for_mode`、`sections_for_mode` | `data/config.json`（`active_novel_id`）、`data/novels/<id>/novel.json`（`setup_mode`、`cover`）、`localStorage`（侧栏收起） |
| 设定列表与编辑器 | `web/records.js`: `viewRecords`、`recordEditor`、`newRecord`、`elementTree`、`applyPreset`、`recordImageList`、`recordGallery`、`settingImageFileDataUrl`、`closeRecordTab` | `server/_api.py`: `/api/collections/<name>`、`/api/media/upload`、`/api/media/<name>`（角色卡图片按需转入作品）；`store/_repository.py`: `load`/`save`/`_clean_records`；`media_store.py`: `save_upload`/`adopt_file`/`media_file`；`elements.py` | `data/novels/<id>/<coll>.json`（characters/factions/items/other/section_*，含 `images[{name,file}]`）；`data/novels/<id>/media/` |
| 元素模板 | `web/config.js`: `viewElements`；`web/records.js`: `applyPreset` | `elements.py`: `from_preset`、`apply_preset`、`normalize`；`store/_defaults.py`: `default_schema` | `data/novels/<id>/schema.json` |
| 栏目（分区）管理 | `web/config.js`: `viewSections`、`settingMetadataEditor`、`reorderSettingIds` | `store/_defaults.py`: `default_sections`；`store/_layout.py`: `migrate_active_layout`、`_restore_sections` | `data/novels/<id>/sections.json` |
| 分类与标签 | `web/records.js`: `manageRecordCategories`、`renameRecordCategory`、`recordTags`、`recordCategoryNames` | `store/_repository.py`: `_clean_records`（写入时清理） | 集合 JSON 内 `categories` / `tags` 字段 |
| 关系网（多变关系网，取代旧关系网） | `web/networks.js`: `netStore`、`netCatalog`、`netRefKey`、`netCreateGraph`/`netRenameGraph`/`netDuplicateGraph`/`netDeleteGraph`、`netAddRecordNode`/`netAddNoteNode`/`netRemoveNode`、`netSaveEdge`/`netFindEdge`、`netGraphsOfRecord`、`netNodeMeta`、`netCanvas`、`netOpenRecord`、`viewNetworks`、`netRecordSection`、`netCreateCentered`；`web/records.js`: `recordRelations` | `networks.py`: `normalize`、`migrate_relations`、`record_links`、`read_legacy_mindmap`；`store/_paths.py`: `COLLECTIONS`（`networks`）；`store/_collections.py`: `load_all`（迁移 `relations`、接入 `mindmap.json`）；`server/_api.py`: `/api/collections/networks`；`context.py`: `render_record_relations` 读关系网 | `data/novels/<id>/networks.json`（`{version, active, relations_migrated, graphs}`） |
| 思维图谱（二维积木拼图，独立模块） | `web/thoughtmap.js`: `thoughtStore`、`thoughtUpgradeGraph`、`thoughtCatalog`/`thoughtRecordMeta`、`thoughtCreateGraph`/`thoughtRenameGraph`/`thoughtDuplicateGraph`/`thoughtDeleteGraph`、`thoughtAddBlock`/`thoughtRemoveBlock`/`thoughtRemoveChain`/`thoughtDetachBlock`/`thoughtDetachFromGroup`、`thoughtFindSnap`/`thoughtApplySnap`/`thoughtMergeGroups`、`thoughtSaveEdge`/`thoughtFindEdge`、`thoughtLayout`、`thoughtBlockDialog`/`thoughtEditBlockDialog`、`thoughtCanvas`、`viewThoughtmap` | `thoughtmap.py`: `normalize`、`default`、`graph_stats`；`store/_paths.py`（`thoughtmap`）；`store/_collections.py`；`server/_api.py`: `/api/collections/thoughtmap`；`assistant.py`: `thought_*` 动作、`workspace_map`、`undo`（replace 快照） | `data/novels/<id>/thoughtmap.json`（`{version:3, active, graphs:[{id,name,blocks[{id,type,title,text,x,y,collection,recordId,parent}],chains[{id,blocks}],edges[{id,from,fromType,to,toType,type,directed,note}]}]}`） |
| 旧关系存储（仅迁移来源 / 势力投影） | 无界面（`web/relations.js` 已删除） | `relations.py` + `store/_repository.py` 的校验、绑定同步与事务仍保留；`networks.migrate_relations()` 只迁移一次 | `data/novels/<id>/relations.json` |
| AI 上下文拼装 | — | `context.py`: `build_user_message`、`assemble_mode`、`render_record_selection`、`render_character/faction/item/other/memory/worldmap`、`render_record_relations` | 内存组装，不落盘 |
| AI 工作站（小说管理助手） | `web/workstation.js`: `viewWorkstation`、`runWorkstation`、`streamAssistant`、`agentTurn`、`agentSteps`、`visibleAgentStep`、`stepChip`、`assistantBadge`、`undoAssistantTurn`、`agentStreaming`、`paintStep`、`updateAgentFeed`、`revealAnswer`、`aiModelEffortMenu`、`wsModelMenu`、`stopWorkstation` | `server/_assistant.py`: `_assistant_stream`（ndjson：start/step/delta/done/error）、`_assistant_preview`、`_assistant_input`、`_assistant_history`、`_assistant_undo`、`_assistant_journal`；`assistant.py`: `run`、`_model_json`、`has_tool_markup`、`system_message`、`workspace_map`、`undo`、`editable_targets` | `data/novels/<id>/assistant_journal.json`、`data/history/` |
| AI 设定生成 | `web/records.js`: `aiSettingGenDialog`、`showAiSettingGenResult`、`aiSettingGenButton` | `setting_gen.py`: `extract_records`、`validate_batch`、`write_batch`、`undo_last_batch`、`map_fields`；`server/_generation.py`: `_ai_setting_gen`、`_ai_setting_gen_undo` | 目标集合 JSON |
| 设置入口 | `web/index.html`: 左下角齿轮 `#settings-gear` → `openSettings()`；`web/core.js`: `openSettings()`（拉全局配置后开弹窗，不切页）、`persistConfig()`（只写全局）；`web/config.js`: `openSettingsDialog()`、`settingsTabs()`（外观 / 接口 / 模型 / 应用 / 关于）、`settingsPaneAppearance`… | `server/_api.py`: `/api/settings/config` | `data/config.json` |
| 界面主题 | `web/core.js`: `THEMES`（白天/黑夜/冬雪/黑金，各带 `glyph`）、`themeValue()`、`applyTheme()`（写 `<html data-theme>` + 首帧镜像）、`switchTheme()`/`playThemeTransition()`（A 关场 → B 开场）、`themeGlyphOf()`/`themeGlyph()`（含银杏叶）；`web/style.css`: `:root, [data-theme="light"]`、`[data-theme="dark"]`、`[data-theme="winter"]`、`[data-theme="gold"]` 四块变量（含每套自己的 `--glyph` 图形色）+ 按 `data-glyph` 绑定的关场 / 开场 keyframes；主题按钮 `.theme-choice` 自己挂 `data-theme` 当小样 | — | `data/config.json` 的 `appearance.theme`；`localStorage[novelhelper.theme]` 仅作首帧镜像 |
| 模型与提供商 | `web/config.js`: `currentModels`、`providerById`、`apiCfg`、`defaultModelName`、`effortChoices` | `providers.py`: `PROVIDERS`、`provider_models`、`default_model`、`endpoint`；`ai.py`: `list_models`、`ping` | `data/config.json` 的 `api` 段 |
| 稿件处理 | `web/manuscript.js`: `viewManuscript`、`manuscriptEditRange`、`manuscriptStartEdit`、`manuscriptSetEditText`、`manuscriptFinishEdit`、`manuscriptRevertEdit`、`assistantPanel`、`runManuscriptEdit`、`acceptEdit`、`rejectEdit`、`chapterRail`、`createChapter`、`loadChapter`、`exportAs`、`browseOpen` | `project/_outputs.py`: `write_output`、`write_plan`、`write_txt_from_md`、`create_chapter`；`project/_text.py`: `apply_text_op`、`md_to_txt`；`server/_generation.py`: `_run_workstation`（`surface == "manuscript"`） | `workspace/novels/<id>/output`、`text`；草稿、对话与面板高度在 `state.json` 的 `textPanel` |
| 润色修订 Agent | `web/manuscript.js`: `sendRevisionWish`、`revisionExecute`、`applyRevisionView`、`revisionHandlers`、`assistantPanel`；`web/revision.js`: `streamRevision`、`revisionFlowNode`、`revisionCardNode`、`revisionSampleNode`、`revisionReviewNode`、`revisionChangesNode` | `revision/engine.py`: `RevisionEngine.execute`、`plan`、`sample`、`batch`、`manual_review`、`accept`、`rollback`、`increment`；`revision/card.py`、`summary.py`、`plan.py`、`revise.py`、`merge.py`、`review.py`；`server/_revision.py`: `_revision_stream` | `data/novels/<id>/revisions/<session>.json`；`config.revision` |
| 章节 | `web/manuscript.js`: `chapterRail`（可收起章节栏、右键重命名、拖动排序、「+」新建章节）、`manuscriptTextStats`；`web/views.js`: `previewFile` | `project/_outputs.py`: `write_chapter`、`write_auto_chapter`、`create_chapter`、`next_chapter_number`、`list_chapters`、`rename_chapter`、`reorder_chapters`；`server/_api.py`: `/api/chapters`、`/api/chapters/new`、`/api/chapters/rename`、`/api/chapters/reorder`、`/api/output` | `workspace/novels/<id>/output`；来源对话记在 `state.json` 的 `workstation.chapters`，显示顺序记在 `.chapters.json` |
| 世界地图 | `web/views.js`: `viewWorld`、`newBoard`、`boardCells` | `context.py`: `render_worldmap`；`project/_parsers.py`: `parse_worldmap` | `data/novels/<id>/worldmap.json` |
| 人物背包/装备 | `web/views.js`: `viewInventory` | `context.py`: `render_equipment`、`loadout` | `characters.json`、`items.json` |
| 导入 | `web/records.js`: `importPanel`；`web/core.js`: `refreshWorkspaceFiles`；`web/config.js`: `showSettingImport` | `server/_records.py`: `_import`；`project/_imports.py`: `records_from_md`、`import_json`、`merge_records`、`validate_import_records`、`import_worldmap_json`；`project/_parsers.py` | `workspace/novels/<id>/import` |
| 导出 | `web/records.js`: `exportButtons`；`web/manuscript.js`: `exportAs` | `server/_api.py`: `/api/export`；`project/_exports.py`: `clean_json`、`export_text`、`save_json`、`save_txt` | `workspace/novels/<id>/export` |
| 设置（全局） | `web/config.js`: `openSettingsDialog`、`settingsTabs`、`settingsContext`、`commitAppearance`、`settingsPane*`、`refreshConfigMeta` | `server/_api.py`: `/api/settings/config`、`/api/settings/language` | `data/config.json` |
| 语言与翻译 | `web/i18n/i18n.js`、`web/i18n/bootstrap.js`；`web/config.js`: `showOnboarding` | `localization/_runtime.py`: `initialize`、`t`、`get_translations`、`language_context`；`server/_language.py` | `app/resources/localization/zh-CN.yml`、`en-US.yml` |
| 历史会话 | `web/workstation.js`: `agentConversations`（工作站页内对话列表）、`wsRailCollapsed`/`setWsRailCollapsed`、`refreshWorkstationHistory`、`switchWorkstationSession`、`newConversation`、`loadCurrentSession` | `history.py`: `create_session`、`list_sessions`、`load_session`、`save_session`、`delete_session`；`server/_api.py`: `/api/history*` | `history.json`、`conversations/<id>.json` |
| 备份 | `web/config.js`: 「设置 → 应用」里的「备份全部」按钮 | `server/_api.py`: `/api/backup`；`store/_backup.py`: `backup_all` | `workspace/novels/<id>/export/backup_<时间戳>/` |
| 日志 | `web/core.js`: `clientLog`（浏览器异常上报） | `logger.py`: `start_session`、`log_event`、`log_exception` | `log/`（配置 `paths.log_dir`） |
| 角色卡 | `web/cards.js`: `viewCharacterCards`、`openCardEditor`、`cardImage`；`web/core.js`: `HOME_NAV`、`renderMain` | `cards.py`: ensure/list_cards/save_card/delete_card/save_image/image_file；`server/_api.py`: `/api/cards*` | `data/cards.json`、`data/card_images/` |
| 移动端（v2611.1 仅方案，不实现） | 方案：安卓/鸿蒙移植路径、模块映射、工作量 | 方案：Kotlin/ArkTS/跨端框架对比 | 计划：应用私有目录 |

## 3. 后端函数索引

### 3.1 启动、窗口与端口

| 文件 | 关键符号 |
|---|---|
| `app/run.py` | CLI 入口；`--debug` 设置 `NOVELHELPER_DEBUG/HOME/DATA`；`--clean-debug` |
| `app/novelhelper/app.py` | `main()`、`_check_install()`、`_run_service()`、`_stop_server()` |
| `app/novelhelper/desktop.py` | `ServerRuntime`、`open_window()`、`set_app_user_model_id()`、`apply_window_icon()`、`window_bounds()`、`splash_html()`、`load_webview()`、`show_error_dialog()` |
| `app/novelhelper/ports.py` | `normalize_server_config()`、`resolve_listen_port()`、`PortConfigError` |
| `app/novelhelper/server/_handler.py` | `Handler`（mixin 组合）、`serve()`、`_Server` |

### 3.2 HTTP 层（`app/novelhelper/server/`）

| 文件 | 关键符号 |
|---|---|
| `_base.py` | `_BaseHandler.do_GET/do_POST/do_PUT/do_DELETE`、`_dispatch`、`_dispatch_localized`、`_static`、`_json`、`_error`、`_body` |
| `_api.py` | `_ApiMixin._api()`（全部 `/api/*` 路由）、`_preserve_language_fields()` |
| `_records.py` | `_RecordMixin._import()`、`_auto_sort()`、`_move()` |
| `_generation.py` | `_GenerationMixin._ai_run()`、`_workstation_run()`、`_workstation_stream()`、`_ai_setting_gen()`、`_ai_setting_gen_undo()`（工作站已改走 `_assistant.py`，这些入口保留给稿件处理与旧接口） |
| `_revision.py` | `_RevisionMixin._revision_stream()`（ndjson：`start` / `stage` / `warn` / `result` / `done` / `error`）、`_revision_session()`、`_revision_sessions()`、`_revision_delete()`、`_revision_cancel()` |
| `_state.py` | `MAX_BODY`、`_RUN_LOCK`、`_RUN_STATE`（生成锁与状态） |
| `_helpers.py` | `_api_ready()`、`_surface_error()`、`_compact_selection()` |
| `_language.py` | `first_run()`、`load_persisted_language()`、`save_language()` |
| `__init__.py` | `serve`、`Handler`、`MAX_BODY` |

### 3.3 存储（`app/novelhelper/store/`）

| 文件 | 关键符号 |
|---|---|
| `_paths.py` | `DATA_DIR`、`NOVELS_DIR`、`NOVEL_WORKSPACES_DIR`、`COLLECTIONS`、`RECORD_COLLECTIONS`、`active_novel_id()`、`novel_data_dir()`、`novel_workspace_dir()` |
| `_repository.py` | `load()`、`save()`、`_path()`、`_clean_records()`、`relation_snapshot()` |
| `_defaults.py` | `default_config()`、`default_schema()`、`default_sections()`、`default_character/faction/item/other/memory/worldmap()`、`default_for()` |
| `_novels.py` | `create_novel(mode=...)`、`list_novels()`、`read_novel()`、`open_novel()`、`update_novel()`、`delete_novel()`、`effective_config()`、`current_config()`、`save_novel_config()` |
| `_directories.py` | `io_in()`、`io_out()`、`out_dir()`、`plan_dir()`、`txt_dir()`、`text_dir()`、`log_dir()` |
| `_layout.py` | `migrate_active_layout()`、`_restore_sections()`（v2 迁移，勿改行为） |
| `_localized.py` | `localized_default_for()`、`seed_localized_defaults()` |
| `_bootstrap.py` | `ensure_dirs()`、配置迁移 |
| `_collections.py` | `load_all()`、`load_all_names()`、`schema_for()`、`known_collection()` |
| `_backup.py` | `backup_all()` |
| `_names.py` | `new_id()`、`section_key()`、`is_section()`、`stamp()` |

### 3.4 项目文件（`app/novelhelper/project/`）

| 文件 | 关键符号 |
|---|---|
| `_paths.py` | `safe_rel()`、`in_project()`、`read_text()`、`write_text()`、`rel_str()` |
| `_imports.py` | `records_from_md()`、`import_json()`、`merge_records()`、`validate_import_records()`、`import_worldmap_json()` |
| `_parsers.py` | `split_sections()`、`import_memories()`、`parse_worldmap()`、`parse_name_tag()`、`strip_code_fence()` |
| `_exports.py` | `clean_json()`、`export_text()`、`save_json()`、`save_txt()` |
| `_outputs.py` | `write_output()`、`write_chapter()`、`write_auto_chapter()`、`create_chapter()`、`next_chapter_number()`、`write_plan()`、`write_txt_from_md()`、`list_chapters()`、`rename_chapter()`、`reorder_chapters()` |
| `_text.py` | `md_to_txt()`、`apply_text_op()`、`text_stats()`、`clean_blank_lines()`、`split_parts()` |
| `_browse.py` | `import_sources()`、`list_io()`、`list_text()`、`browse()`、`write_external()` |

### 3.5 根级模块（`app/novelhelper/`）

| 文件 | 关键符号 |
|---|---|
| `ai.py` | `api_settings()`、`mode_settings()`、`chat_settings()`、`ping()`、`list_models()` |
| `context.py` | `build_user_message()`、`assemble_mode()`、`render_record_selection()`、`render_record_relations()`、`render_character/faction/item/other/memory/worldmap()`、`loadout()` |
| `elements.py` | `node()`、`normalize()`、`get()`、`add_child()`、`remove()`、`move()`、`apply_preset()`、`from_preset()`、`render_md()`、`stats()` |
| `relations.py` | `catalog()`、`memberships()`、`normalize()`、`sync_memberships()`、`RECORDS` |
| `assistant.py` | `run()`（模型↔动作循环，最多 8 轮）、`_execute()`（list/read/create/update/delete/chapters + thought_list/read/add_graph/rename_graph/delete_graph/add_block/update_block/delete_block/move_block/link/unlink）、`system_message()`、`workspace_map()`（设定库地图 + 思维图谱摘要）、`undo()`（设定操作 + `thoughtmap` replace 快照）、`journal_turns()`、`editable_targets()` |
| `_assistant.py` | `_AssistantMixin._assistant_stream()`、`_assistant_preview()`、`_assistant_undo()`、`_assistant_journal()`；输入拼装 `_assistant_input()` / 上下文过滤 `_assistant_history()` |
| `records.js`（正文编辑器） | `markdownEditor()`、`parseMdBlocks()`、`mdBlocksToText()`、`mdInline()`、`mdLineType()`、`mdPrefixType()`、`mdBackspacePlan()`（空行退格删哪几行）、`mdInlineSpan()`（行内标记作用在哪一段）、`formatMenu()`（右键格式）、`wrapInline()`、`insertPiece()`（软换行/加粗标记）、`rememberSelection()`（右键前记选区）；`blockSelection`/`setBlockSelection()`/`deleteSelectedBlocks()`（跨块多选、删除与复制） |
| `setting_gen.markdown_fields()` | 抽取字段 → Markdown 小节（按模板顺序，跳过关闭与未知字段） |
| `setting_gen.py` | `extract_records()`、`validate_batch()`、`write_batch()`、`undo_last_batch()`、`map_fields()`、`target_catalog()` |
| `history.py` | `create_session()`、`list_sessions()`、`load_session()`、`save_session()`、`append_turn()`、`context_messages()`、`resolve_selection()`、`title_from_prompt()` |
| `prompts.py` | `DEFAULT_MODES`、`default_modes()`、`with_notice()`、`without_notice()` |
| `providers.py` | `PROVIDERS`、`public_providers()`、`provider_models()`、`default_model()`、`default_effort()`、`endpoint()` |
| `tool_prompts.py` | `prompt()`、`settings()`、`TOOL_PROMPTS` |
| `logger.py` | `start_session()`、`log_event()`、`log_exception()` |
| `localization/_runtime.py` | `initialize()`、`t()`、`set_language()`、`get_language()`、`get_translations()`、`get_languages()`、`language_context()`、`validate_translations()` |

### 3.6 Agent 工具包与润色修订（`app/novelhelper/agent/`、`revision/`）

| 文件 | 关键符号 |
|---|---|
| `agent/segments.py` | `Document`、`Paragraph`、`segment`（内部）、`sha256_text()`、`classify_paragraph()`、`Document.groups()`、`Document.set_texts()`、`Document.snapshot()` |
| `agent/jsonio.py` | `parse_json()`、`ParseError`、`as_dict/as_list/as_str/as_bool/as_int/as_float` |
| `agent/llm.py` | `LLM.text()`、`LLM.json()`（失败一次修复）、`LLM.usage()`、`REPAIR_PROMPT` |
| `agent/diff.py` | `segments()`、`stats()`、`change_ratio()`、`change_spans()`、`preview()` |
| `agent/rounds.py` | `evaluate()`、`issue_signature()`、`detect_oscillation()`、`stop_decision()`、`SOFT_LIMIT/HARD_LIMIT` |
| `agent/sessions.py` | `SessionStore.load/save/list/delete`（原子写入、ID 校验） |
| `agent/events.py` | `EventSink.stage/warn/result`、`Cancelled` |
| `revision/engine.py` | `RevisionEngine.create/plan/answer/sample/sample_choice/batch/manual_review/accept/rollback/increment/execute`、`RevisionError`、状态常量 |
| `revision/card.py` | `normalize_card()`、`normalize_question()`、`preview()`、`merge_increment()`、`wants_direct_accept()` |
| `revision/summary.py` | `append()`、`render()`、`seed()`（稳定摘要只追加） |
| `revision/plan.py` | `normalize_plan()`、`select_sample()`、`merge_targets()`、`target_ids()` |
| `revision/revise.py` | `revise_targets()`、`normalize_results()`（越界/全文/哈希丢弃）、`sample_payload()` |
| `revision/merge.py` | `apply_results()`（哈希校验）、`cumulative_changes()`、`aggregate_warnings()` |
| `revision/review.py` | `run_layers()`、`normalize_review()`、`targeted_ids()`、`review_payload()` |
| `revision/prompts.py` | `PLAN_SYSTEM`、`REVISE_SYSTEM`、`REVIEW_SYSTEM`、`plan_messages()`、`revise_messages()`、`local/consistency/global_review_messages()` |
| `revision/store.py` | `options()`、`root()`、`session_store()`、`new_session_id()` |

## 4. 前端函数索引（`app/novelhelper/web/`）

| 文件 | 关键符号 |
|---|---|
| `core.js` | `api()`、`h()`、`svgIcon()`、`modal()`、`confirmDialog()`、`askDialog()`、`contextMenu()`、`toast()`、`status()`、`state`、`go()`、`renderMain()`、`renderNav()`（设定导航右键重命名/拖动排序）、`applySidebarState()`/`setSidebarCollapsed()`（侧栏收起）、`commandEntries()`、`openCommandPalette()`（Ctrl+K）、`settingEntries()`、`defFor()`、`recordBaseName()`/`recordTagText()`/`recordName()`（标题与选择器名称）、`COLLECTIONS`、`touch()`/`saveNow()`（防抖保存）、`refreshFiles()`、`viewHome()`、`showCreateNovel()`、`switchNovel()`、`releaseNovelData()`（回书架时只丢小说侧数据、保留全局配置）、`coverCropFit()`、`cropCoverImage()`、`rememberZoomSource()`/`zoomGeometry()`/`holdMainForZoom()`/`playZoomEnter()`/`playZoomExit()`/`playFadeOut()`/`fadeSwap()`（进出与切换动效）、`openSettings()`、`THEMES`/`themeValue()`/`applyTheme()`/`applyAppearance()`（主题与栏宽） |
| `records.js` | `viewRecords()`、`createRecord()`、`recordEditor()`、`newRecord()`、`elementTree()`、`applyPreset()`、`recordStrip()`、`closeRecordTab()`、`manageRecordCategories()`、`renameRecordCategory()`、`recordTags()`、`recordFromProfile()`、`recordImageList()`、`recordGallery()`、`settingImageFileDataUrl()`、`profileImageField()`、`importPanel()`、`exportButtons()`、`moveBar()`/`moveDialog()`、`aiSettingGenDialog()`、`showAiSettingGenResult()` |
| `networks.js` | `netStore()`、`netGraph()`、`netCatalog()`、`netRefKey()`、`netGraphsOfRecord()`、`netCreateGraph()`、`netRenameGraph()`、`netDuplicateGraph()`、`netDeleteGraph()`、`netAddRecordNode()`、`netAddNoteNode()`、`netRemoveNode()`、`netSaveEdge()`、`netFindEdge()`、`netNodeMeta()`、`netCanvas()`（节点/连线/拖动/平移缩放/连线模式）、`netOpenRecord()`、`viewNetworks()`、`netRecordSection()`、`netCreateCentered()` |
| `thoughtmap.js` | `thoughtStore()`、`thoughtUpgradeGraph()`（v1 / v2→v3）、`thoughtGraph()`、`thoughtCatalog()`/`thoughtRecordMeta()`、`thoughtCreateGraph()`、`thoughtRenameGraph()`、`thoughtDuplicateGraph()`、`thoughtDeleteGraph()`、`thoughtAddBlock()`、`thoughtRemoveBlock()`、`thoughtRemoveChain()`、`thoughtDetachBlock()`/`thoughtDetachFromGroup()`、`thoughtMergeGroups()`、`thoughtFindSnap()`/`thoughtApplySnap()`、`thoughtShiftBottomBranch()`、`thoughtSaveEdge()`、`thoughtFindEdge()`、`thoughtLayout()`、`thoughtBlockPath()`、`thoughtEdgePath()`、`thoughtBlockDialog()`/`thoughtEditBlockDialog()`、`thoughtCanvas()`（二维拼图画布）、`viewThoughtmap()` |
| `views.js` | `viewInventory()`、`viewWorld()`、`previewFile()` |
| `config.js` | `openSettingsDialog()`（设置弹窗：左侧分类 + 右侧内容）、`settingsTabs()`、`settingsContext()`、`commitAppearance()`、`settingsPaneAppearance()`、`settingsPaneApi()`、`settingsPaneModels()`、`settingsPaneApp()`、`settingsPaneAbout()`、`viewSections()`、`viewElements()`、`settingMetadataEditor()`、`currentModels()`、`refreshConfigMeta()`、`showOnboarding()`、`showSettingImport()` |
| `workstation.js` | `viewWorkstation()`、`runWorkstation()`、`streamAssistant()`、`agentTurn()`、`agentSteps()`、`visibleAgentStep()`、`stepChip()`、`undoAssistantTurn()`、`updateAgentFeed()`、`revealAnswer()`、`paintStep()`、`wsModelMenu()`、`stopWorkstation()`、`previewWorkstation()`、`newConversation()`、`loadCurrentSession()`、`pollBusyState()`、`boot()`、`refreshWorkstationHistory()`、`switchWorkstationSession()`、`saveOutputDialog()` |
| `manuscript.js` | `viewManuscript()`、`chapterRail()`、`createChapter()`、`loadChapter()`、`exportAs()`、`browseOpen()`、`processModes()`、`sendRevisionWish()`、`revisionExecute()`、`applyRevisionView()`、`revisionHandlers` |
| `revision.js` | `streamRevision()`、`revisionFlowNode()`、`revisionCardNode()`、`revisionQuestionNode()`、`revisionSampleNode()`、`revisionReviewNode()`、`revisionChangesNode()`、`revisionStopNode()`、`revisionHistoryNode()` |
| `i18n/i18n.js` | `i18n.t()`、`i18n.apply()`、`i18n.load()` |
| `i18n/bootstrap.js` | 翻译表加载完成后按顺序加载 `core/records/networks/thoughtmap/cards/views/config/workstation/revision/manuscript`，再 `boot()` |
| `index.html` | 外壳：`#sidebar`、`#nav`、`#main`、`#overlay-root`、`#toast-root` |
| `style.css` | 全部样式与响应式断点 |

## 5. API 路由 → 后端处理

| 路由 | 方法 | 处理位置 | 说明 |
|---|---|---|---|
| `/api/i18n`、`/api/i18n/<lang>` | GET | `_api.py` | 语言列表 / 翻译表 |
| `/api/settings/language` | POST | `_api.py` → `_language.save_language` | 持久化语言 |
| `/api/novels` | GET/POST | `_api.py` → `store/_novels` | 作品库列表 / 新建 |
| `/api/novels/current` | GET | `_api.py` | 当前小说 |
| `/api/novels/open`、`/update`、`/delete` | POST | `_api.py` → `store/_novels` | 打开 / 更新 / 删除 |
| `/api/settings/config` | GET/POST | `_api.py` → `store` | 全局或小说级配置 |
| `/api/state` | GET | `_api.py` → `store.load_all()`、`project.import_sources()` | 前端全量状态 |
| `/api/collections/<name>` | GET/POST | `_api.py` → `store.load/save` | 集合读写（relations 走坏边过滤与投影事务） |
| `/api/file` | GET | `_api.py` → `project.read_text` | 读取工作区文件 |
| `/api/import` | POST | `_records.py:_import` | 导入 md/txt/json |
| `/api/export` | POST | `_api.py` → `project.save_json/save_txt` | 导出集合 |
| `/api/io/save`、`/api/io/export`、`/api/io/browse` | POST/GET | `_api.py` → `project.write_text/write_external/browse` | 工作区文件读写浏览 |
| `/api/backup` | POST | `_api.py` → `store.backup_all` | 备份到导出目录 |
| `/api/move`、`/api/sections/auto-sort` | POST | `_records.py` | 条目搬运 / 栏目排序 |
| `/api/chapters`、`/api/chapters/new`、`/api/output`、`/api/plan`、`/api/txt` | POST | `_api.py` → `project/_outputs` | 章节创建 / 输出 / 计划 / txt |
| `/api/models` | POST | `_api.py` → `ai.list_models` | 模型列表 |
| `/api/assistant/preview` | POST | `_assistant.py` → `_assistant_preview` | 助手发送前预览：返回 system / history / user，与正式请求使用同一份资料拼装 |
| `/api/assistant/stream` | POST | `_assistant.py` → `assistant.run` | 助手一轮对话（ndjson：step / delta / done） |
| `/api/assistant/undo` | POST | `_assistant.py` → `assistant.undo` | 按轮撤销设定改动 |
| `/api/assistant/journal` | GET | `_assistant.py` → `assistant.journal_turns` | 最近可回滚的改动 |
| `/api/ai/preview` | POST | `_api.py` → `context.assemble_mode` | 上下文预览 |
| `/api/ai/ping` | POST | `_api.py` → `ai.ping` | 接口连通性 |
| `/api/ai/run` | POST | `_generation.py:_ai_run` | 内置工具（摘要/压缩/润色/修复） |
| `/api/ai/setting-gen`、`/undo` | POST | `_generation.py` → `setting_gen` | AI 设定生成 / 撤销 |
| `/api/workstation/run` | POST | `_generation.py:_workstation_run` → `_run_workstation` | AI 工作站生成（等整段返回） |
| `/api/workstation/stream` | POST | `_generation.py:_workstation_stream` | 流式生成：`application/x-ndjson`，帧为 `start` / `delta` / `done`（payload 同 `/run`）/ `error` |
| `/api/workstation/cancel` | POST | `_api.py` → `_state.cancel_run` | 停止生成：标记结果作废并放开生成锁 |
| `/api/revision/stream` | POST | `_revision.py:_revision_stream` → `revision.engine` | 修订 Agent 单步执行：`application/x-ndjson`，帧为 `start` / `stage` / `warn` / `result` / `done` / `error` |
| `/api/revision/session`、`/sessions` | GET | `_revision.py` | 读取 / 列举修订会话（刷新后恢复） |
| `/api/revision/delete` | POST | `_revision.py` | 删除修订会话 |
| `/api/revision/cancel` | POST | `_revision.py` → `_state.cancel_run` | 停止修订 |
| `/api/workstation/status`、`/modes` | GET | `_api.py` | 生成状态 / 模式列表 |
| `/api/history`、`/api/history/<id>` | GET/DELETE | `_api.py` → `history` | 会话列表 / 读取 / 删除 |
| `/api/history/current`、`/rename`、`/new` | POST | `_api.py` → `history` | 切换 / 重命名 / 新建会话 |
| `/api/client-log` | POST | `_api.py` → `logger.log_event` | 浏览器端日志上报 |

## 6. 数据布局

```
data/
  config.json                      # 全局配置（语言、server、api、paths、active_novel_id）
  novels/<novel_id>/
    novel.json                     # 小说元数据
    config.json                    # 小说级配置覆盖（use_global + values）
    characters.json factions.json items.json other.json memories.json
    worldmap.json relations.json networks.json thoughtmap.json sections.json schema.json modes.json
    state.json history.json meta.json
    conversations/<session_id>.json
    revisions/<revision_id>.json   # 润色修订会话：需求卡、计划、每轮 diff、审核、版本快照
workspace/novels/<novel_id>/
  import/  export/  output/  text/
log/                               # 日志（配置 paths.log_dir）
```

- `config` 集合固定写 `data/config.json`，不随小说解析；其余集合按 `active_novel_id` 解析到小说目录。
- 集合名清单见 `store/_paths.py: COLLECTIONS`；新增集合需同步 `COLLECTIONS`、`store/_defaults.py: default_for()`、`_repository.py` 清理逻辑与前端 `COLLECTIONS`/`defFor()`（设定类）。
- 工作区路径必须相对且在小说工作区目录内，绝对路径会被 `_directories._workspace()` 拒绝。

## 7. 测试与验证入口

- 基线：`python -X utf8 -B scripts/smoke_test.py`、`python -X utf8 -B app/selftest.py`、`python -X utf8 -B scripts/check_dependencies.py`
- 前端语法：`node --check app/novelhelper/web/<file>.js`
- 国际化：`node scripts/test_i18n.cjs`、`python scripts/test_localization.py`
- 模块测试：`scripts/test_relations.py`（旧关系存储与迁移来源）、`test_networks.py`、`test_networks_ui.cjs`、`test_thoughtmap.py`、`test_thoughtmap_ui.cjs`、`test_settings_ui.cjs`、`test_settings_dialog_ui.cjs`（设置弹窗与主题变量）、`test_record_forms.cjs`、`test_record_media_ui.cjs`（头像 / 设定图标签页 / 图库）、`test_setting_gen.py`、`test_setting_gen_ui.cjs`、`test_novel_modes.py`、`test_workstation_ui.cjs`、`test_workstation_details.cjs`、`test_workstation_stream.py`、`test_manuscript_ui.cjs`、`test_revision.py`、`test_revision_stream.py`、`test_revision_ui.cjs`、`test_memories_ui.cjs`、`test_layout_migration.py`、`test_language_settings.py`、`test_desktop.py`、`test_run_cancel.py`
- 打包：`scripts/exe_smoke_test.py`；Windows 工作流 `.github/workflows/build-windows.yml`

## 8. 常见改动定位示例

| 想做的事 | 先看这里 |
|---|---|
| 改新建条目流程 | `web/records.js`: `newRecord`/`showRecordCreate`/`viewRecords`；模板字段 `store/_defaults.py: default_schema` + `elements.py: from_preset/apply_preset` |
| 改分类/标签 | `web/records.js`: `manageRecordCategories`/`renameRecordCategory`/`recordTags`；写入清理 `store/_repository.py: _clean_records` |
| 改关系网与创建关系 | `web/networks.js`；后端 `networks.py` + `store/_collections.py`（迁移 / 规范化）；`context.py` 读关系网 |
| 改 AI 上下文拼装 | `context.py`: `build_user_message`/`render_record_selection`/`render_*` |
| 改润色修订 Agent | `revision/engine.py`（状态机/轮次）、`revision/prompts.py`（三组提示词）、`revision/revise.py`（越界与哈希校验）、`revision/review.py`（分层审核）、`web/revision.js`（会话视图） |
| 改导入 | `project/_imports.py` + `project/_parsers.py` + `server/_records.py: _import` + `web/records.js: importPanel` |
| 改导出 | `project/_exports.py` + `server/_api.py: /api/export` |
| 加配置项 | `store/_defaults.py: default_config` + `web/config.js`（对应 `settingsTabs()` 那一类的 `settingsPane*`）+ `server/_api.py: /api/settings/config` |
| 加新设定栏目 | `store/_defaults.py: default_sections` + `store/_layout.py`（仅迁移）+ `web/core.js: SETTING_BASE_KEYS/settingEntries/defFor` |
| 加新集合 | `store/_paths.py: COLLECTIONS` + `store/_defaults.py: default_for` + `store/_repository.py` + `server/_api.py: /api/collections` + `web/core.js: COLLECTIONS` |
| 加界面文案 | `app/resources/localization/zh-CN.yml` + `en-US.yml`（key 一致），HTML 用 `data-i18n`，JS 用 `t()` |
| 改启动/端口/窗口 | `app/run.py`、`app.py`、`desktop.py`、`ports.py`、`server/_handler.py` |

## 9. 给 Agent 的约束

- 包边界：包之间只通过 `__init__.py` 的公共 API 交互；`_` 前缀模块不跨包导入。
- 先读代码再改：本表是索引，函数行为以源码为准；改动前用 `grep` 确认所有调用方。
- 不改对外契约：URL 路由、集合字段语义、导入导出格式、公共函数签名默认不动，除非需求明确要求。
- 数据变更必须可回滚：写集合走 `store.save()`，不要直接改 JSON 文件。
- 前端改动后跑 `node --check`；文案改动跑 i18n 校验。

## v2611.1 设定体验定位

| 功能 | 实现 | 回归 |
|---|---|---|
| 直接新建、完整模板 | `web/records.js`: `viewRecords`, `newRecord`, `applyPreset` | `scripts/test_record_forms.cjs`, `scripts/test_setting_experience_ui.cjs` |
| 分类及标签 | `web/records.js`: `manageRecordCategories`, `renameRecordCategory`, `recordTagEditor`, `manageRecordTags`, `renameRecordTag` | 同上，含分类删除保留条目与标签合并 |
| 新小说默认栏目、独立显示 | `store/_defaults.py`: `default_sections`；`web/core.js`: `settingEntries` | `scripts/test_setting_io.py`, `scripts/test_layout_migration.py`, `scripts/test_settings_ui.cjs` |
| 文件刷新及路径 | `server/_api.py`: `_workspace_file`, `/api/workspace/files`；`web/core.js`: `refreshWorkspaceFiles` | `scripts/test_setting_io.py` |
| 导入事务、原子覆盖与编号导出 | `server/_records.py`: `_import`, `_import_apply`；`project/_paths.py`: `write_text`, `write_numbered`；`project/_exports.py`: `save_json`, `save_txt` | `scripts/test_setting_io.py` |
| 请求模型与限定/不限字数 | `web/workstation.js`: `wsState`, `wsSelection`, `viewWorkstation`, `runWorkstation`；`context.py`: `_target_chars` | `scripts/test_setting_experience_ui.cjs`, `scripts/test_setting_io.py` |

## 全局角色卡与关系网定位

| 功能 | 代码 | 验证 |
|---|---|---|
| 全局角色卡数据、快照、图片 | `cards.py`: ensure/list_cards/save_card/delete_card/save_image/image_file；`server/_api.py`: /api/cards* | `scripts/test_cards.py` |
| 独立角色卡页与编辑弹窗 | `web/cards.js`: viewCharacterCards/openCardEditor；`web/core.js`: HOME_NAV、renderMain；`web/card-default.svg` | `scripts/test_cards.py` |
| 角色卡导入人物档案 | `web/records.js`: newCharacterDialog、recordFromCard、CARD_RECORD_FIELDS、viewRecords（createRecord）；`web/core.js`: COLLECTIONS.characters（hasTags）；`server/_api.py` + `media_store.adopt_file`: 导入的卡片图片按名复制到作品媒体 | `scripts/test_record_forms.cjs`、`scripts/test_cards.py` |
| 设定图像：带名称的设定图图库（头像也在其中） | `web/records.js`: recordEditor、recordImageList、recordGallery、settingImageFileDataUrl、recordFromProfile；`web/style.css`: .record-gallery*；`server/_api.py` + `media_store.adopt_file`: 角色卡图片复制 | `scripts/test_record_forms.cjs`、`scripts/test_record_media_ui.cjs`、`scripts/test_cards.py` |
| 关系网：多图列表、画布、条目关系网页 | `web/networks.js`: viewNetworks/netCanvas/netRecordSection/netCreateCentered；`web/records.js`: recordRelations | `scripts/test_networks.py`、`scripts/test_networks_ui.cjs` |
| 思维图谱（独立）：二维四边拼图、长按取下、吸附、自定义类型、任意顶层积木内设定、积木/积木组关联 | `web/thoughtmap.js`: viewThoughtmap/thoughtCanvas/thoughtBlockDialog/thoughtFindSnap；后端 `thoughtmap.py` | `scripts/test_thoughtmap.py`、`scripts/test_thoughtmap_ui.cjs` |
| AI 助手查看 / 操作思维图谱（含整轮撤销） | `assistant.py`: thought_* 动作、`workspace_map`、`undo`；`defaults.agent.base_prompt` | `scripts/test_assistant.py` |
| 旧关系校验、势力投影、迁移只做一次 | `relations.py`: normalize；`store/_repository.py`: save('relations')；`networks.py`: migrate_relations；`server/_api.py`: /api/state、/api/collections/relations | `scripts/test_relations.py`、`scripts/test_networks.py` |
| 按条目渲染关系网连线 | `context.py`: render_record_relations（读 `networks.record_links`）、render_record_selection、render_worldmap、build_user_message | `scripts/test_relations.py`、`scripts/test_networks.py`、`app/selftest.py` |

角色卡全局布局：`DATA_DIR/cards.json`、`DATA_DIR/card_images/`、`DATA_DIR/card_backups/`。旧关系快照位于当前小说数据目录 `relation_backups/`；新关系网存 `networks.json`，思维图谱存 `thoughtmap.json`。浏览器验收截图默认生成到系统临时目录，不写 validation 目录。

## 作品库封面、章节卡片与全书导出

| 功能 | 代码 | 验证 |
|---|---|---|
| 竖版作品卡片、默认封面、右键菜单 | `web/core.js`: viewHome、novelCoverHue、defaultNovelCover、novelCoverSource、novelMenuItems；`web/style.css` | 浏览器验收截图 |
| 进出作品与切换页面的动效 | `web/core.js`: rememberZoomSource、zoomGeometry、holdMainForZoom、playZoomEnter、playZoomExit、playFadeOut、contentKey、viewFadeWanted、fadeSwap、cancelZoomExit；`web/index.html`: `<main class="app-main">`；`web/style.css`: .app-main.zoom-enter、.zoom-hold（zoom-under/zoom-fade/zoom-exit）、nh-zoom-in/out（缩放）、nh-zoom-in-fade/nh-zoom-out-fade（同步淡入淡出）、nh-fade-out、.sidebar-handle（层级压在定格层之上）、nh-dialog-in、nh-drawer-in、nh-pop-in、.swap-fade、#nav.nav-swap | `scripts/test_motion.cjs`、浏览器验收截图 |
| 封面存储与读取 | `store/_novels.py`: save_novel_cover、novel_cover_file；`media.py`: decode_image；`server/_api.py`: /api/novels/cover* | `scripts/test_novel_covers.py`、`scripts/test_setting_io.py` |
| 章节竖栏与拖动柄 | `web/manuscript.js`: chapterRail、rail-list；`web/style.css`: .manuscript-rail | `scripts/test_manuscript_ui.cjs`、浏览器验收截图 |
| 全书 TXT / Markdown / Word 导出 | `project/_book.py`: export_book、_docx_parts、_write_unique；`server/_api.py`: /api/book/export | `scripts/test_book_export.py`、`scripts/test_setting_io.py` |
| 章节顺序与目录过滤 | `project/_outputs.py`: list_chapters；`project/_book.py`: _chapter_records | `scripts/test_chapters.py`、`scripts/test_book_export.py` |
| 侧栏 / 列表收起 | `web/core.js`: sidebarCollapsed、applySidebarState、setSidebarCollapsed、applyAppearance；`web/index.html`: #sidebar-handle；`web/workstation.js`: ws-rail-handle；`web/manuscript.js`: manuscript-rail-handle；`web/style.css`: --sidebar-w / --rail-w / --agent-w、.edge-handle | 浏览器验收截图 |
| 手动新建章节 | `web/manuscript.js`: createChapter；`project/_outputs.py`: create_chapter；`server/_api.py`: /api/chapters/new | `scripts/test_chapters.py`、`scripts/test_setting_io.py` |
| 稿件处理三栏与栏宽 | `web/manuscript.js`: viewManuscript（.manuscript-page）、assistantPanel；`web/core.js`: applyAppearance；`web/config.js`: appearance-fields；`web/style.css`: --rail-w / --agent-w、.manuscript-editor | `scripts/test_manuscript_ui.cjs`、浏览器验收截图 |
| 取景与裁剪 | `web/core.js`: coverCropFit、cropImage（共用取景器）、cropCoverImage（封面 720×960）、cropPortraitImage（人物头像 / 设定图 600×800）；`web/style.css`: .cover-crop* | `scripts/test_cover_crop_ui.cjs`、浏览器验收截图 |

## 设定选项卡 / 目录与分组排序、恢复

- `web/records.js`: `viewRecords()` 在 `state.ui[coll].openTabs` 中维护当前打开的设定选项卡，并以 `openNovel` 在切换作品时重置；「设定目录」窗口列出当前栏目全部设定，提供分类索引、搜索、拖动排序（写回集合 `items`）、打开为选项卡和「其他设定」多选。`closeRecordTab()` 在删除条目时同步关闭它的页签；`normalizeTabs()` 负责过滤失效 id 与重新打开外部入口选中的条目。`recordStrip` / `recordStripButton` 继续用于人物背包和地图区域的选择器。
- `recordGroupsEditor` 提供拖动、键盘排序及右侧删除；`moveRecordGroup`、`removeRecordGroup`、`restoreRecordGroup` 保存完整节点与顺序，`recordEditSession` / `removedRecordGroups` 管理仅本页可用的恢复记录。
- `web/core.js::renderMain` 在小说或视图变化时清理临时恢复；`web/views.js::viewInventory/viewWorld` 保留背包和地图原有数据操作，并复用选择器/地图信息分组编辑。
- Markdown 正文：`records.js::markdownEditor()` 以 `blockSelection` / `dragAnchor` 处理跨块选择（鼠标跨块拖动、Shift+点击、块边界 Shift+↑ / ↓、Ctrl+A），`deleteSelectedBlocks()` 删除整段选中块，`.md-block-selected` 高亮，`copy` / `cut` 写出选中块的 Markdown；纯函数 `mdBlocksToText()` 仍负责序列化。
- 整屏图谱：`renderMain()` 对 `networks` / `thoughtmap` 启用 `main-bleed`，`viewNetworks()` / `viewThoughtmap()` 不再调用 `pageHead()`；`.net-page` / `.thought-page` 在 CSS 里高度 100%、去掉边框和圆角，画布和左栏各自滚动。
- 自动测试：`scripts/test_record_forms.cjs` 验证数据与恢复范围，`scripts/test_record_tabs.cjs` 验证页签关闭、标题备注与目录 / 多行选择接线，`scripts/test_record_layout_ui.cjs` 用临时作品库验证全部常规栏目、目录与选项卡、真实拖动、键盘操作、多选、恢复/退出/刷新以及背包和地图。截图生成在系统临时目录，不写项目 validation 目录。

## 工作站流式生成与章节落盘定位

| 功能 | 实现 | 回归 |
|---|---|---|
| 流式返回（start/delta/done/error） | `server/_generation.py`: `_workstation_stream`、`_stream_*`；`ai.py`: `chat_stream`（SSE，非 SSE 上游退回整包） | `scripts/test_workstation_stream.py` |
| 工作站助手流式显示、生成中不锁界面 | `web/workstation.js`: `agentStreaming`、`paintStep`、`agentSteps`、`updateAgentFeed`、`revealAnswer`、`state.ui.generating`；`web/core.js::renderNav` 生成指示点 | `scripts/test_workstation_ui.cjs` |
| 完整写作落成新章节 | `server/_generation.py`: `_wants_chapter`、`_chapter_title`；`project/_outputs.py`: `write_auto_chapter`、`next_chapter_number` | `scripts/test_workstation_stream.py` |
| 章节栏与「来自对话」 | `web/manuscript.js`: `chapterRail`、`loadChapter`；来源索引 `state.json` 的 `workstation.chapters` | `scripts/test_manuscript_ui.cjs`、`scripts/test_workstation_stream.py` |
| 基础提示词 + 模式任务提示词 | `prompts.py`: `AGENT_BASE_PROMPT`、`base_prompt`；`context.py::assemble_mode` | `app/selftest.py`、`scripts/test_language_settings.py` |
| 模式选择弹窗、模型在输入栏右侧 | `web/workstation.js`: `openModePicker`、`wsModelMenu`；`web/config.js`: `currentModels`（「设置 → 模型」只维护模型清单） | `scripts/test_settings_ui.cjs` |
