# 架构说明

本文档描述 Novel-Helper 的代码结构、包边界、行为约束与结构迁移记录。结构变更必须同步更新本文档。

## 1. 设计原则

- **职责单一**：每个软件包只承担一类职责，包名即职责。
- **边界清晰**：包之间原则上只通过对方 `__init__.py` 暴露的公共 API 交互，不直接 import 内部模块；已知例外见本文件第 3 节。
- **对外最小暴露**：包级公共 API 由 `__all__` 显式声明；独立保留模块使用不以下划线开头的名称提供公开符号，内部实现以 `_` 前缀标识私有。
- **行为稳定**：结构重构只搬移与重组，不改变对外行为、数据格式与接口签名。
- **无循环依赖**：包依赖关系为有向无环图，新增依赖需在本文档记录。

## 2. 目标包结构

以下为 v2610.2 任务 1 的目标结构；P0 基线以及 P1 `store`、P2 `project`、P3 `server` 包迁移和 P4 收尾均已实施。历史标题公共别名已按计划落实，最终源码与 EXE 回归结果见验收记录。基线、拆分粒度、迁移映射和最终验收记录见 `docs/restructure/`。

```
app/novelhelper/
  __init__.py          # 版本/模块公开入口（兼容导出）
  _version.py          # 集中定义包版本常量
  store/               # JSON 数据、默认值、迁移、工作区路径与备份
    __init__.py        # 保持 novelhelper.store 公共 API
    _paths.py          # 路径锚点与集合常量
    _names.py          # ID/栏目名称助手
    _defaults.py       # 默认配置与集合
    _localized.py      # 内置预设的首次语言本地化与落盘
    _repository.py     # JSON 读写与记录清理
    _novels.py         # 作品库元数据、小说配置与生命周期
    _directories.py   # 从配置解析工作区/日志目录
    _bootstrap.py      # 初始化与既有配置迁移
    _layout.py         # v2 设定布局迁移与 equipment → items 合并
    _collections.py    # 集合枚举/schema 查询
    _backup.py         # 数据备份
  project/             # 导入导出、文本处理、稿件与文件操作
    __init__.py        # 保持 novelhelper.project 公共 API
    _paths.py          # 项目内路径约束与基础文本读写
    _parsers.py        # Markdown、记忆与地图解析
    _imports.py        # 导入转换、校验与记录合并
    _exports.py        # JSON/文本清理与导出
    _text.py           # 正文处理与纯文本操作
    _outputs.py        # 正文、计划、转换文件与章节列表
    _browse.py         # 导入源、工作区列表与磁盘浏览
  server/              # HTTP 生命周期、API 路由与请求编排
    __init__.py        # 保持 novelhelper.server 公共 API
    _state.py          # 请求体上限、生成锁与共享状态
    _helpers.py        # API 就绪、surface 校验、选择与 JSON 助手
    _base.py           # HTTP 基础响应、分派、异常边界和静态资源
    _api.py            # API 路由 mixin
    _records.py        # 导入、自动归类和集合搬运 mixin
    _generation.py     # AI 与工作站生成 mixin
    _revision.py       # 润色修订 Agent 的流式接口与会话读取
    _language.py       # 语言持久化、首次判定与损坏配置恢复
    _handler.py        # Handler 组合及 serve 生命周期
  agent/               # 可复用 Agent 工具包（与小说业务无关）
    __init__.py        # 公共导出
    segments.py        # 段落切分、稳定 ID/哈希、文档重建
    jsonio.py          # 结构化输出容错解析
    llm.py             # 结构化模型调用（JSON 修复、用量统计）
    diff.py            # 字符级 diff、改动量、字符区间
    rounds.py          # 软/硬轮次、无进展与震荡检测
    sessions.py        # 通用会话 JSON 存储（原子写入）
    events.py          # 进度事件与告警
  revision/            # 小说润色修订业务层
    __init__.py        # RevisionEngine / RevisionError
    engine.py          # 状态机：计划、样例、批量、审核、确认、回滚、增量
    card.py            # 需求卡、最多 1 个带选项的追问、直接接受
    summary.py         # 稳定摘要（只追加）
    plan.py            # 改稿计划校验、预算与样例段选择
    revise.py          # 局部改写、越界丢弃、漏段重试、哈希校验
    merge.py           # 合并与逐段 diff
    review.py          # 局部/一致性/全局审核
    prompts.py         # 三组固定提示词
    store.py           # 会话目录与可配置项
  ai.py                # 模型 API 适配，保持独立模块
  context.py           # 模型上下文组装，保持独立模块
  elements.py          # 设定元素树，保持独立模块
  networks.py          # 关系网（多变关系网 / 思维导图）集合规范化与旧关系迁移，保持独立模块
  thoughtmap.py        # 思维图谱（二维积木拼图）集合规范化，保持独立模块
  history.py           # 会话与历史，保持独立模块
  logger.py            # 日志，保持独立模块
  prompts.py           # 默认模式与提示词，保持独立模块
  providers.py         # 提供商目录，保持独立模块
  tool_prompts.py      # 内置工具提示词与调用参数（记忆压缩等），保持独立模块
  setting_gen.py       # AI 设定生成：目标目录、隐藏提示词、分块抽取、校验映射、事务写入与撤销，保持独立模块
  ports.py             # 端口配置迁移、校验、优先级解析与错误消息
  desktop.py           # pywebview 懒加载、窗口参数、ServerRuntime 与原生错误框
  app.py               # 应用入口：参数、服务启动、窗口/服务模式与清理
  web/                 # 前端资源（HTML/CSS/JS）
```

### v2610.3 作品库存储

- `DATA_DIR/config.json` 始终是全局配置，保存语言、服务端设置、全局 API 配置、首次引导状态和 `active_novel_id`；首次启动初始化空作品库，不实现旧版单本数据迁移。
- 小说数据位于 `DATA_DIR/novels/<novel_id>/`，小说元数据以 `novel.json` 为唯一来源；集合 `load/save` 根据全局活动小说 ID 动态解析，不在模块导入时缓存小说路径。
- 工作区位于 `PROJECT_ROOT/workspace/novels/<novel_id>/`。小说配置中的工作区路径是该小说工作区内的相对路径片段，解析后不得越界。
- 每本小说的 `config.json` 在创建时复制当时的全局配置作为初值，并按顶层配置项记录 `use_global` 与 `values`。`use_global=true` 时有效值取全局配置；否则取小说覆盖值。创建默认所有可继承项跟随全局；日志、语言、首次引导和活动小说选择仍由全局配置管理。
- 历史索引和会话文件位于小说数据目录；全局日志目录仍由全局配置管理。删除小说时数据目录及工作区通过 Windows Shell 移入系统回收站；失败时保留数据并返回可读错误。元数据正常时以标题确认，元数据损坏时以小说 ID 确认。
- `store._layout` 在活动小说启动/打开时执行一次性 v2 布局迁移：补齐内置设定栏目并默认显示，将旧 `equipment` 记录按原 ID 合并进 `items`，同步人物装备指针与关系引用；迁移前在小说目录写入 `migration_backups/v2_<时间戳>/` 快照，迁移幂等。
- `server` 配置属于全局配置，不参与小说级覆盖；`_novels._GLOBAL_ONLY_KEYS` 会从小说配置中移除 `server`。端口解析只在 `ports` 中进行，HTTP 服务按解析结果绑定。

### v2611.1 设定体验与文件 I/O

- 设定条目列表由 `recordStrip()` / `recordStripButton()` 渲染为编辑面板顶部横栏，`viewRecords()` 保留筛选与其他设定批量选择；人物背包与地图区域复用选择器，地图表格仍保留原有层级和拖放行为。常规设定横栏支持右键重命名与原生拖动排序，Alt + ← / → 走同一套顺序变更；顺序直接写回该集合的 `items`，沿用集合防抖保存。（v2612.3 起常规设定改为选项卡 + 目录，见下。）
- 左侧「设定」导航由 `renderNav()` 渲染，右键沿用通用 `contextMenu()` 重命名栏目；拖动按顶层栏目成块移动，带 `parent` 的子项跟随父项，顺序写入 `sections.order`，与设定管理页共用同一份配置。
- 稿件处理章节栏由 `manuscript.js::chapterBar()` 渲染，章节名可右键重命名，章节可拖动或用 Alt + ← / → 排序。章节顺序写入输出目录的 `.chapters.json`，`list_chapters()` 优先按该顺序返回；重命名只改文件名并保留原位置，新章节在已有显式顺序时置顶。
- `recordGroupsEditor()` 操作当前条目的 elements 数组，复用到常规设定和地图区域，支持 HTML 原生拖动及 Alt+方向键排序。拖动使用独立 MIME，避免被地图区域拖放误识别；排序不改字段值或模板定义。
- 快速删除前把完整节点、索引和展开状态保存在 `state.ui.recordEditSession`；恢复采用逐次逆序插入，遇到同名分组则保留恢复记录并提示。会话按活动小说和当前视图隔离，`renderMain()` 在视图/小说变化时清理；同页重绘、切换条目或页签保留会话。恢复记录与 WeakMap 展开状态不写 JSON，实际删除/恢复仍走原集合自动保存。

- `web/records.js` 的新建入口直接调用 `newRecord()`，经 `presetsOf(coll)` / `applyPreset()` 深拷贝栏目模板；已有条目不自动补模板。分类、标签、备注与补充正文留在内容页，通用编辑器仍保留元素树结构。
- 设定图像：`recordImageList()` 统一 `rec.images` 为 `{name, file}` 数组（按文件去重、兼容旧字符串），并把旧 `rec.avatar` / `rec.scene` 以「头像」「设定图」名称迁入图库；`recordFromProfile()` 把新建人物选择的头像 / 设定图写成带名称的图库图片。`recordEditor()` 的页签固定为「内容 / 设定图 / 关系网 / 更多」，头部不再单独显示头像；`recordGallery()` 在「设定图」页提供一个可多选上传、可移除、每张带名称输入框的图库；上传前 `settingImageFileDataUrl()` 在浏览器里等比压缩，之后调用现有 `/api/media/upload`，文件保存在 `data/novels/<id>/media`。头像与图库都不改正文。
- 角色卡图片：从卡库导入人物时，记录最初可能带着全局 `card_images/` 的文件名。`GET /api/media/<name>` 在作品 media 目录找不到时，会用 `cards.image_file()` 校验并读取全局图片，经 `media_store.adopt_file()` 按原名复制到当前作品 media 目录后再返回；`scripts/test_cards.py` 覆盖这一转移。这样角色卡导入、旧记录和刷新后的显示都不依赖卡库文件。
- 新小说按创建模式生成初始布局：简易只开启人物档案，普通开启人物档案 + 世界设定，专家保留内置栏目；七个子栏目仍可单独开启。旧小说 `_restore_sections()` 不变；前端显示只取栏目自己的 on，父子导航仅表示视觉层级。
- `server/_api.py::_workspace_file()` 处理 `{directory, filename, novel_id}` 新文件请求，也兼容原 path 请求；在解析真实路径后拒绝当前小说外的 workspace 路径。任意位置导出继续保留用户选择的外部路径语义。
- `GET /api/workspace/files` 只刷新文件元数据，`refreshWorkspaceFiles()` 不替换未保存集合；返回活动小说 ID，忽略切换小说后的迟到响应。
- 导入前 `backup_all()` 快照集合，失败恢复受影响集合及关系投影。文本覆盖通过同目录临时文件原子替换，旧版保留为 `.bak`；默认导出使用独占创建及编号，避免覆盖。
- 工作站本次模型写入 `override.model`；`selection.length_mode=unlimited` 明确禁用目标字数配置回填，旧客户端的 target_chars / strict_length 仍受支持。

### v2611.1 关系网与全局角色卡

- `relations` 集合保持小说级数据格式；`relations.normalize()` 支持可选 warnings 输出，普通保存丢弃无效边且去重；strict=True 的直接校验接口仍可用于严格检查。读取旧坏数据时 `/api/state` 返回 relation_discarded 提示数量。
- `store/_repository.py::save('relations')` 在锁内保存关系及势力成员投影，写前将原文件快照到该小说 `relation_backups/<唯一标识>/`；任一步失败恢复两份原始文件，不依赖可能失败的集合写入函数。
- （v2612.2 起已下线，`web/relations.js` 已删除，改由 `web/networks.js` 接管；以下为当时的实现记录）`web/relations.js` 共享目录、布局、绘制、选择器和直接关联列表。`viewRelations()` 注册为 relations 页面，与集合名共享标识但分别由路由/集合 API 分派；条目内绘制固定一层，页面绘制所有匹配节点（含孤立节点）。关联编辑窗口以左右双方面板加中间箭头呈现，类别与目标列表只读取当前可见的设定栏目；连线右键菜单复用同一套编辑/删除逻辑。关系网默认不选中节点并显示全部连线标签；点击节点聚焦，点击空白或重置回到全部预览。关联保存先 flushPendingSaves，再即时请求，不依赖关系防抖保存。
- `context.render_record_relations(db, collection, rec)` 只渲染对端名称及关联元数据；详细选择、旧选择和地图区域渲染均在各条目块内追加。`render_selected_relations()` 保留兼容入口并返回空文本。
- `cards.py` 使用全局 DATA_DIR，独立于 COLLECTIONS 和小说路径解析；服务启动幂等创建空 cards.json，GET/POST 专用接口提供卡片及图片服务。`store.load_all()`、设定导航和 AI 拼装不会枚举角色卡。
- 全局图片存于 `card_images/<随机文件名>`，JSON 只存引用；限制 2 MB 的 PNG/JPEG/WebP，拒绝 SVG/data URL 持久化和路径文件名。默认图为 web/card-default.svg，现有 web 资源打包规则已覆盖新增 JS/SVG。
- 全局卡片修改前快照到 `card_backups/<唯一标识>/cards.json`；JSON 与图片通过同目录临时文件原子替换，保存失败删除新上传图片。保留旧图片使历史快照可恢复，删除小说只触碰小说命名空间。

### v2612.1 角色卡导入人物档案

- 人物档案的「新建人物」先由 `web/records.js::newCharacterDialog` 询问来源：空白创建，或从 `/api/cards` 读取全局角色卡选择一张。导入只是前端复制，不新增 API、不改数据格式，随后沿用现有防抖保存写入当前小说。
- `recordFromCard()` 复制姓名、简介、备注与标签；性别、年龄、身份按模板字段名填入，中英文首次启动生成的模板名都识别。模板缺少对应字段时，值写入「其他 / 补充描述」，不丢数据。
- 导入是单向复制：记录不保存 card_id，也不与角色卡同步；角色卡本身仍是全局数据，不进入 AI 拼装。人物档案集合启用 `hasTags`，导入的标签可在编辑器里继续增删，并按标签筛选。

### v2612.1 作品库封面、章节卡片与全书导出

- 作品卡片改成竖版封面；封面未设置时由 `web/core.js::defaultNovelCover` 按小说 ID + 标题生成确定性的 SVG 渐变与几何图形，不落地任何文件。设置封面时 `store.save_novel_cover` 把图片写到该小说数据目录 `cover-<8位十六进制>.<png|jpg|webp>`，`novel.json` 只记录文件名；替换会清理旧文件，删除小说时随数据目录一起进入回收站。
- 图片校验集中在 `novelhelper/media.py::decode_image`，角色卡与作品封面共用 PNG/JPEG/WebP 头校验、2 MB 上限和独立错误提示（作品封面在前端取景后输出 720×960 JPEG 再上传，很容易落在上限内）。封面通过 `GET /api/novels/cover/<novel_id>/<filename>` 提供，文件名必须与元数据一致，非法或越权名称返回 404。
- 稿件处理的章节栏默认收起（`chapterCollapsed` 未保存时视为 true），展开后是竖版卡片网格；长标题用 3 行截断，卡片本身没有 `draggable`，只有左上角拖动柄会发起排序。顺序仍写 `.chapters.json`。
- 全书导出 `project/_book.py` 只合并输出目录顶层的 `.md`/`.txt` 章节，顺序来自 `list_chapters()`（含 `.chapters.json` 顺序）；TXT/Markdown 由纯文本函数生成，DOCX 用标准库 `zipfile` 直接写最小 OOXML（不用 python-docx），自动生成书名页、章标题、首行缩进与分页，文件名按书名生成并自动编号。

### v2612.1 AI 工作站改为设定操作助手

工作站从「按模式生成正文」改成「按动作操作设定库」，链路只有一条：

    web/workstation.js  runWorkstation()
      → POST /api/assistant/stream          逐帧返回 ndjson：start / step / delta / done
      → server/_assistant.py               加生成锁，读会话上下文
      → assistant.run()                    模型 ↔ 动作循环（最多 8 轮、每轮最多 12 个动作）
      → assistant._execute()               list / read / create / update / delete / chapters
      → store.load + store.save            直接改集合文件，与界面手工编辑走同一套存储
      → assistant_journal.json             每轮记录改动前快照，供整轮回滚

要点：

* **没有模式**：系统提示词只有一套（defaults.agent.base_prompt），末尾拼上当前设定库地图（栏目 + 条数 + 已有名字）。data/modes.json 保留，只服务于稿件处理的润色参数。
* **动作协议**：模型每轮回一个 JSON 对象——要么 {actions:[…]} 继续操作，要么 {reply:…} 收尾。服务端把执行结果作为下一条 user 消息回灌，所以模型可以「查 → 改 → 复查」。解析失败时把原文当答复，不会卡死。
* **可回滚**：撤销日志按轮存快照（kind = create / update / delete），回滚时逆序还原；只记这一轮真正执行过的动作，失败的动作不写日志。
* **不写历史会话的正文**：会话仍存在 data/history/（history.append_turn），meta 里带 steps、	urn_id、undoable 与 changes，界面据此画动作轨迹与撤销按钮。
* **停止**：用户点「停止」或断开连接时，should_stop 让循环在下一轮开始前收手，已执行的改动仍可撤销。


### v2612.1 设置弹窗与界面主题

- 设置从「右侧一个页面」改成「弹窗」：`openSettings()` 只做两件事——拉一次全局配置（`refreshConfigMeta()`）、打开 `openSettingsDialog()`；`go('settings')` 与 `renderMain()` 里的 `settings: viewAI` 一并删除，所以关掉弹窗后主区仍是原来那一页，`state.view` 全程不变。弹窗沿用 `modal()` 的 Esc、Tab 循环与关闭后焦点归还（`returnFocus` 记在 `modal()` 里，关掉时还给齿轮）。
- 分类是纯数据：`settingsTabs()` 返回 `{id, label, icon, build}`，`openSettingsDialog()` 只负责左侧 `role="tablist"` + 右侧 `role="tabpanel"` 的骨架与键盘（↑/↓/Home/End，roving tabindex），每个 `settingsPaneXxx(pane, refresh)` 自己往面板里塞卡片；需要重画时调用 `refresh()`（只重画右侧，不动弹窗）。分类与标签键由 `scripts/test_settings_dialog_ui.cjs` 守着：新分类必须给出 `settings.tab_*` 的两份翻译。
- 弹窗尺寸固定（`--dlg-w: 880px` / `--dlg-h: 720px`，各自 `min(…, 100vh - 64px)` 兜住小窗口）：分类之间的内容长短不同（「外观」比「关于」长一倍），如果让高度跟着内容走，换分类时窗口会一涨一缩。现在 `.settings-body` 用 `flex: 1 1 auto; min-height: 0` 顶满剩余高度，装不下的部分只由 `.settings-pane` 自己滚，页脚与左侧分类钉住不动。
- 主题只认 `<html data-theme>`：`core.js::THEMES` 是唯一的主题清单，`themeValue()` 把 `config.appearance.theme` 收敛到清单里，`applyTheme()` 只写 `data-theme` 并同步 `localStorage` 镜像；`applyAppearance()` 在每次渲染前调用它，所以切主题立即生效。
- `themeValue()` 是三段取值：配置里认得出的主题 → 首帧镜像 → 白天。中间那段不是冗余：主题是**全局偏好**，一旦内存里的配置暂时缺席（还没加载完，或某条流程清掉了 `state.db`），只看配置就会以为用户选了白天，整页变白，还会把这个「白天」写回镜像——刷新也回不来。`state.db` 同时装着小说侧集合与全局配置，所以任何「回到书架」的流程都只能用 `releaseNovelData()`（保留 `config`，再向 `/api/state` 要一次无小说时的全局状态），绝不能把 `state.db` 整个置空；测试里既有断言禁止 `state.db = null`，也有运行时检查（删掉当前打开的小说后主题、栏宽、镜像都不许变）。
- 配色全部收敛成 CSS 变量：`[data-theme="light"]` 定义白天那一组，`[data-theme="dark"]` / `[data-theme="winter"]` / `[data-theme="gold"]` 只覆盖颜色类变量（圆角、缓动、栏宽这些结构值共用）。测试会比对各主题的颜色变量名是否完全一致——新加一个变量却忘给某套主题值会直接失败。另有断言禁止选择器里出现字面色，例外只有三类：白字压在实心色块上（`color: #fff`）、关系图节点圆里的深色文字、主题选择器的小样（它必须显示另一套主题的颜色）。
- 图形颜色单独一个令牌 `--glyph`（切换过渡里的那枚图形取它，不套用强调色）：这样图标颜色是每套主题的设计决定——白天蓝、冬雪霜蓝、黑金金——而不用挤在 `--accent` 上。黑金（`gold`）的另一层用途是验证实心按钮：它的 `--accent-solid` 是暗金，切过去「新建小说」这类按钮应当变暗金，白字对比度仍然够（5.0:1）。
- 主题选择按钮跟着**当前**主题走，预览只放在左边那一小格里：按钮**不**挂 `data-theme`（否则一排按钮各亮各的，浅色界面上像贴了几块黑贴纸），背景 / 文字 / 选中框都取当前主题的令牌；那小格才挂目标主题的 `data-theme`，背景用 `linear-gradient(135deg, var(--bg) 0 58%, var(--panel) 58% 100%)` 显示「页面色 + 卡片色」，上面再压一枚这套主题自己的图形（`color: var(--glyph)`，缩到 17px、描边加粗到 3，否则细线在这个尺寸下看不清）。按钮的身份另用 `data-theme-id`，避免和调色板选择器混用。
- 黑夜模式把 `--accent` 调亮当文字/链接色用，实心按钮另用 `--accent-solid`（危险按钮同理用 `--danger-strong`），否则白字压在亮蓝上只有 2.4:1 的对比度；黑夜下正文对比度 19.3:1、主按钮 5.7:1。
- 首帧不闪白：`index.html` 在 `<head>` 里读 `localStorage['novelhelper.theme']` 先挂 `data-theme`，等 `config.json` 到手再由 `applyTheme()` 校正。`localStorage` 只是镜像，`config.json` 才是唯一来源。
- 切换有过渡（`switchTheme()` → `playThemeTransition(from, to)`），只做「A 关场 → B 开场」，绝不枚举主题对：过渡层里有两个图形槽位——`theme-transition-glyph-out`（挂 `data-glyph` + 来源主题的 `data-theme`，用 A 的颜色收场）与 `theme-transition-glyph-in`（挂目标图形的 `data-glyph`，用目标的颜色登场）；遮罩层本身挂目标主题的 `data-theme`，于是遮罩底色＝目标的 `--bg`。关场 / 开场规则按 `data-glyph` 绑定（每枚图形一组 keyframes），规则数是 O(图形数)，加主题只需登记一个 `glyph` 名字，需要新图形才加两组 keyframes。
- 时间线约 2.7 秒，分三段：① 淡入 620ms，遮罩与图形**一起**淡入（图形不能一出现就已经在动，那样像「闪一下再抖」）；② 淡入结束后旧图形才播「关场」620ms，收场的最后一刻 `applySwitch()` 换主题（遮罩早盖满，看不见），新图形紧接着播「开场」520ms；③ 遮罩与图形一起淡出 900ms，约 2700ms 拆层。三个必须记住的细节：① 节点插入后要 `void layer.offsetWidth` 强制一次布局再挂 `show`，否则浏览器把「新增节点 + 改成不透明」算进同一帧，没有起始值就没有过渡，遮罩会瞬间盖满；② 关场 / 开场**不要**按 `data-phase` 挂选择器——切阶段时规则失效、动画被移除，图形会弹回不透明（踩过一次）。现在的做法是：每个槽位的动画规则只写一条（不带阶段），起跑时间用 `animation-delay` 排在 `--theme-fade-in` / `calc(--theme-fade-in + --theme-close)` 上，延迟期间靠 `animation-fill-mode: both` 顶住 0% 那一帧——旧图形因此在淡入阶段保持原样、新图形在关场结束前一直透明。③ 关场用 `ease-in-out`、开场用 `--ease-out`：关场紧接着淡入结束才开始，如果套全站那个陡峭的 `--ease-out`，图形会在头一百毫秒里被「抽」走。另有两条细节：SVG 里的 `<g>` 默认绕 viewBox 左上角缩放（光芒会往角落塌），必须显式 `transform-box: view-box; transform-origin: 50% 50%`；太阳那枚图形不再整枚旋转（`rotate(110deg)` 叠上光芒缩放像一团乱转的刺），改成光芒收进圆盘、圆盘收小熄灭，只有光芒自身卷 24°。`prefers-reduced-motion` 直接换、不留层。

### v2612.1 稿件处理三栏与栏宽设置

- 稿件处理由「页面头 + 顶部章节栏 + 卡片」改为整屏三栏：`#main.main-bleed` 取消内边距并禁止外层滚动，`.manuscript-page` 用横向 flex 摆出 `.manuscript-rail`（章节竖栏）、`.manuscript-editor`（正文）、`.manuscript-agent`（AI 面板）。三栏各自滚动，滚轮只影响指针所在的那一栏；正文 `textarea` 无边框、无圆角、`overflow-y: auto`，高亮层 `manuscript-edit-layer` 的 padding 与字号必须与它保持一致。
- 章节列表 `chapterRail()` 沿用原 `chapterBar()` 的数据与拖拽/改名/「来自对话」逻辑，只是容器换成竖栏：`rail-head`（标题、计数、「+」）与 `rail-list`（每条一行）。`ui.chapterCollapsed` 仍记在稿件草稿里。
- 三处可收起的左栏共用一套边缘把手：`#sidebar-handle`（fixed）、`.ws-rail-handle`（工作站对话列表）、`.manuscript-rail-handle`（章节列表），视觉由 `.edge-handle` 统一；展开时 `left: calc(<列宽> - 把手宽/2)` 骑在列表右缘，收起时停在正文左缘并向下错开半个把手，避免与侧栏把手重叠。垂直居中用 `margin-top` 而不是 `transform`：全局 `button:active` 的 `scale(.96)` 会覆盖 `transform`，按下瞬间会跳位、`click` 落空。
- 栏宽不再写死：`config.appearance.sidebar_width/rail_width/agent_width`（默认 226/248/372）由 `core.js::applyAppearance()` 写入 `--sidebar-w`、`--rail-w`、`--agent-w`；「设置 → 外观」可直接改（设置是全局唯一一份，只写全局配置）。窄屏另有 `min(var(--rail-w), 38vw)` 之类的兜底，手动值只作为上限。
- AI 面板标题取词改为「AI 辅助 / AI assist」（`revision.panel_title`），不再出现「润色修订 Agent」；面板不再提供高度握把（整列高度 + 独立滚动），宽度由上一条的栏宽设置控制。

### v2612.1 侧栏收起、手写章节与封面取景

- 侧栏收起是纯前端偏好：`web/core.js::applySidebarState` 给 `body` 加 `sidebar-collapsed`，收起时隐藏 `#sidebar`。收起与展开共用一个 `#sidebar-handle` 按钮：`left` 由 `--sidebar-w` 推导，展开时左移半个把手宽度、骑在侧栏右缘并向外突出一半，收起时 `left: 0` 停在窗口左缘，图标与 `aria-label` 随状态翻转；选择写 `localStorage`（`novelhelper.sidebar-collapsed`），不进入小说数据或 `state.json`。窄屏只覆盖 `--sidebar-w`，把手位置自动跟随。
- 稿件处理章节栏的「+」调用 `POST /api/chapters/new` → `project.create_chapter`：新建空白 `.txt` 后重写 `.chapters.json`，把新章节固定到末尾。没有显式顺序时先记录当前顺序再追加，避免按 mtime 排序把新章顶到最前；AI 生成章节仍沿用 `write_chapter` 的置顶行为。
- 写作模式顺序在前端 `web/core.js::orderWriteModes` 统一为「draft → outline → logic → brainstorm」，内置模式按固定名次排序，自定义模式保持原相对顺序排在其后；`prompts.DEFAULT_MODES` 同步调整，新小说从源头就是同一顺序。模式页与工作站共用该排序。
- AI 辅助面板高度由 `--agent-h` 控制（默认 `clamp(420px, calc(100vh - 320px), 900px)`，保证输入栏落在首屏），正文栏 `min-height` 跟随同一变量使两栏等高；面板底部 `.manuscript-agent-resizer` 用 Pointer Events 拖动改高度（底边跟随指针，向下拖变高；键盘 ↑/↓、双击复位），像素值存进 `state.json` 的 `textPanel.assistantHeight`。窄屏（≤1180px）上下堆叠时改用 50vh 起始。
- 封面取景在浏览器内完成：`web/core.js::coverCropFit` 是纯函数，按「铺满取景框」的最小比例乘 zoom 计算图片位置，并把平移量夹紧到不露白边的区间，同时给出取景框对应的原图矩形；`cropImage(file, options)` 用 canvas 按该矩形输出 JPEG（先铺白底处理透明 PNG）。同一个取景器被两处复用：`cropCoverImage()` 走封面那组尺寸（框 252×336、输出 720×960），`cropPortraitImage()` 走人物头像 / 设定图那组（框 216×288、输出 600×800，都是 3:4，跟档案里的缩略图一致）；框的尺寸写在 `options.stage` 上并落到元素的行内样式（CSS 里的 252×336 只是封面默认值），标题 / 说明 / 按钮文案也从 `options` 传入。取景弹窗单独挂在 `#overlay-root` 上，不经过 `modal()` 的清空逻辑，因此不会把下层的「编辑信息」「新建人物」关掉；Esc 只关取景层，取消时 `cropPortraitImage` 返回 `null`，调用方保持原来那张图。

### v2612.1 工作站页内对话列表

- 对话记录从全局侧栏移入 AI 工作站页面：`web/workstation.js::viewWorkstation` 用 `.agent-layout` 把对话列表（`agentConversations`，`<aside id="agent-conversations">`）和对话主体并排摆放；列表来自 `state.ui.wsHistory`（`GET /api/history`），切换仍走 `POST /api/history/current`，不新增 API 或数据文件。
- 列表的展开状态记在 `localStorage`（`novelhelper.ws-conversations-collapsed`），与侧栏偏好一样不进入小说数据；收起/展开由列表右缘的 `.ws-rail-handle` 边缘把手负责，只重绘工作站。窄屏（≤820px）改为顶部横向卡片条，不遮挡输入栏。
- 切换按钮曾在 `wsSwitching` 为真时调用 `go('writer')`，列表因此被画成 `disabled` 且之后没有重绘，表现为「选中一条后再也点不动」。现在先清标记再重绘，并在入口处用 `wsSwitching` 防止并发切换；成功后焦点回到当前条目。
- `loadCurrentSession` 在客户端没有 `current_session` 时沿用 `/api/history` 返回的服务端 `current`，保证列表始终有一条高亮，不再出现「有列表但没有当前对话」的状态。

### v2612.3 设定页体验：选项卡 / 目录、多行选择与整屏图谱

- 标题与身份备注：`core.js` 新增 `recordBaseName()` / `recordTagText()`，`recordName()` 仍供选择器、确认框与无障碍标签使用（含备注括号）。设定页的 `recordStripButton()`、选项卡、设定目录、人物背包标题，以及 `netCatalog()` / `thoughtCatalog()` 的节点标题都改用基础名称；关系网节点与思维图谱设定块不再显示身份备注括号，目录行用 `.record-title-tag` 小标签展示备注。
- 设定页顶部：`viewRecords()` 用 `state.ui[coll].openTabs` 保存当前栏目打开的选项卡，`state.ui[coll].openNovel` 在切换作品时重置；关闭的页签可从「设定目录」窗口重新打开，目录包含分类索引、搜索、原生拖动排序（写回集合 `items`）与「其他设定」多选。原来的全量横栏、搜索和分类筛选收进目录。`closeRecordTab()` 在删除条目时同步移除页签；撤销删除会由 `normalizeTabs()` 重新打开。`record-tabbar` 使用 `.record-tab` / `.record-tab-close`，可键盘左右切换、Home/End 与删除键关闭。
- Markdown 跨块选择：仍是一块一个 contenteditable，但新增整块选择状态（`blockSelection` / `dragAnchor` / `lastBlock`）。鼠标跨块拖动、Shift+点击、块边界上的 Shift+↑ / ↓、Ctrl+A 进入多块选择；`Backspace` / `Delete` 删除整段选中的块（跳过 `hr` 作落点），`Escape` 清除，`copy` / `cut` 写入选中块的 Markdown。视觉用 `.md-block-selected`；块内原生选区不变，空行退格仍走 `mdBackspacePlan()`。
- 整屏图谱：`renderMain()` 把 `networks` / `thoughtmap` 也标记为 `main-bleed`；两个视图去掉 `pageHead()`，CSS 让 `.net-page` / `.thought-page` 以 `height:100%` 填满右侧主区并去掉内层边框、圆角和外层内边距。新建入口保留在左栏的 `+` 与空状态中。
- 文档：需求归档目录不再维护，`docs/requirements/` 已从仓库删除；版本历史以 `CHANGELOG.md` 和本文件为准。

### v2612.3 AI 工作站：发送资料、预览、异常格式与回复显示

- 发送资料：`server/_assistant.py::_assistant_input()` 把本轮 `selection` 经 `context.build_user_message(..., include_prompt=False)` 拼成用户消息（设定条目、世界地图、附加文件与补充说明），再追加「用户提问」；会话仍只保存用户的原始提问。预览与正式请求共用这一函数和 `_assistant_history()`（过滤旧版含 DSML / 工具标签的答复，不改磁盘）。`/api/assistant/preview` 返回 `{system, history, user}`，前端预览改走该接口；旧 `/api/ai/preview` 保留给其他生成流程。
- 异常格式：`assistant._model_json()` 只接受合法 JSON——有 `actions` 时必须是 `{tool: 非空字符串}` 的列表，回答时必须有非空 `reply` / `text`，并拒绝 DSML / XML 工具标签；`run()` 每次用户请求最多自动补一次格式纠正，只重发当前模型调用，已执行的动作与观察不变。仍有未完成改动时失败返回 `assistant.partial_failure`，不破坏撤销记录。`ai._extract_content()` 在只有 `reasoning_content` 没有正文时抛出 `EmptyResponse`，不再把推理当回答。
- 回复显示：`streamAssistant()` 只处理 `step` / `done` / `error` 帧；成功后由 `revealAnswer()` 在 `#main .agent-feed` 的最后一轮回答上按字素逐字显示（`prefers-reduced-motion`、页面不可见或历史消息直接显示全文），`updateAgentFeed()` 在追加前判断是否跟随底部，用户向上翻阅后暂停滚动。`agentSteps()` 只列成功步骤：生成中展开，正文出现后按轮折叠为 `<details>` 摘要（展开状态记 `state.ui.wsOpenSteps`）。
- 窄屏与设定页：`compactSidebar`（≤700px）临时收起侧栏且不覆盖用户偏好，工作站对话列表用 `.writer-main` 的容器查询改为紧凑布局；思维图谱 `.thought-info` 固定高度并内部滚动，避免选中积木时画布位移，思维图谱支持 Ctrl / ⌘ 单击取下积木。首次引导切换步骤后聚焦当前语言 / 服务商选择框；设定管理移除未实现的「一键归类」按钮与对应 i18n key。

### v2612.2 关系网（多变关系网）与思维图谱（积木拼图）

关系网与思维图谱是两套独立功能，数据、视图、画布实现与样式都不共用；只共享 `core.js` 里的通用控件（`h`、`modal`、`contextMenu` 等）。

**关系网（取代旧版单图关系网）**

- 集合 `networks`（`store/_paths.py: COLLECTIONS`，默认 `{"version":1,"active":"","relations_migrated":false,"graphs":[]}`）：一个作品有多张命名关系网，每张是 `{id, name, nodes[], edges[]}`。节点 `{id, kind: "record"|"text", x, y}`：`record` 节点引用设定（`collection` + `recordId`），`text` 节点只有 `title` + `text` 且属于这张图；连线 `{id, from, to, type, directed, note}` 只引用同图节点 id。节点位置就是画布坐标，随图保存。
- `novelhelper/networks.py::normalize()` 只做结构规范化：重复节点 / 连线 id 去重，丢掉端点不存在与自环的连线、重复的（同向同名的）连线，无向边按节点 id 排端点，坐标非有限值归零，`active` 指向不存在的图时回退到第一张。**不校验设定是否存在**：删设定不让画好的图塌掉，前端显示「已删除的条目」占位。`store/_collections.load_all()` 打开作品时规范化并回写；`/api/collections/networks` 的 GET/POST 同样规范化；结构非法返回 `net.invalid_data` 400。
- 旧单图关系网退役：`networks.migrate_relations()` 在作品首次打开时把 `relations` 里已有的边（含势力成员投影）转成一张普通关系网并按网格放好节点，然后置 `relations_migrated: true`；即使之后删掉这张图或修改旧 relations，也不会再迁移。没有旧关联时只置标记、不造空图。`relations.json` 仍留在磁盘上，`relations.py` 与 `store/_repository.py` 的维护逻辑保留，避免旧数据丢失；上一版未发布的开发构建写出的 `mindmap.json` 也会被 `read_legacy_mindmap()` 接到 `networks.json`。
- 前端 `web/networks.js` 自带 `netCatalog()`（设定条目 + 地图区域的目录）与 `netRefKey()`，不依赖已下线的 `relations.js`（该文件已删除）。`netStore()`/`netGraph()`、`netCreateGraph`/`netRenameGraph`/`netDuplicateGraph`/`netDeleteGraph`、`netAddRecordNode`/`netAddNoteNode`/`netRemoveNode`、`netSaveEdge`/`netFindEdge`、`netGraphsOfRecord()`、`netCanvas()`、`netOpenRecord()`、`viewNetworks()`、`netRecordSection()`、`netCreateCentered()`。画布 1000×620 viewBox、`pan + pos * zoom` 变换；节点拖动时连线实时重算路径，松手才 `touch('networks')`；连线模式先点起点再点终点，弹窗填关系名称、方向、备注；节点与连线右键菜单复用 `contextMenu()`，删除先 `confirmDialog()`。
- 视图 `networks` 挂在「设定」分组底部（`core.js` 的 `settingNav` 按钮，`renderMain` 映射 `viewNetworks`），左侧关系网列表（新建 / 重命名 / 复制 / 删除，可收起为边缘把手）+ 右侧画布，无内置旧图入口；`viewNetworks` 注册 `state.ui.leave`，离开页面立即 `flushPendingSaves()`。
- 条目的「关系网」页签（`records.tab_relations` 的文案改为「关系网 / Networks」）：`records.js::recordRelations` 挂 `netRecordSection(ref)`，列出 `netGraphsOfRecord(ref)`，`<select>` 切换，小画布 `netCanvas(graph, {focus: ref, compact: true})` 只画该条目与一跳邻居；「以此条目为中心新建关系网」= `netCreateCentered(ref)`：默认名 `<条目名>的关系网`、节点放在画布中心、设为当前图，仅此默认，不写 `center`/`basedOn` 字段。
- 样式（`style.css` 的 `.net-*`、`.record-networks`）：设定节点圆面用浅色底 + 深色字（颜色写在 JS 节点属性里，与旧关系网节点一致，不随主题变）；文字补充节点用虚线矩形并取主题变量 `--panel` / `--accent`。连线、标签与选中态走 `--canvas-*`；CSS 不新增字面色（`test_settings_dialog_ui.cjs` 拦截）。
- AI 上下文：`context.render_record_relations(db, collection, rec)` 改读 `networks.record_links()`，按关系网分组列出条目直接相连的节点（箭头 / 名称 / 类型 / 备注），不展开对端正文；旧 `relations` 只用作迁移来源。势力成员的编辑与投影逻辑未改。
- 测试：`scripts/test_networks.py`（规范化、规范化后的 HTTP 存取、旧关系迁移与只迁一次、`mindmap.json` 接入、删设定不拆图、按作品隔离、上下文连线）、`scripts/test_networks_ui.cjs`（数据操作、画布节点 / 连线 / 拖动、连线模式、右键删除、条目关系网页、页面列表 / 切换 / 重命名 / 复制 / 删除）。旧的 `test_relations_ui.cjs`、`test_relations_cards_ui.cjs` 随旧界面一起删除；后端 `test_relations.py` 保留并改为用新关系网验证上下文。

**思维图谱（独立模块，二维积木拼图）**

- 集合 `thoughtmap`（`thoughtmap.json`，默认 `{"version":3,"active":"","graphs":[]}`）：一个作品有多张命名图谱，每张 `{id, name, blocks[], chains[], edges[]}`。积木 `{id, type, title, text, x, y, collection, recordId, parent}`：`type` 是自由文本（内置 `event` / `scene` / `record` / `constraint` / `hint` / `note` 仅作预设）；`record` 引用设定（`collection` + `recordId`），`title` 永远为空（显示名与类别取自设定本身），`text` 只存当前图谱的补充。任何顶层积木都可以在 `parent` 里指向另一个顶层积木，从而容纳若干 `record` 子块，最多一层。
- 几何：顶层积木宽 240、基础高 104，每插入一条设定增长 50；`x`,`y` 是左上角。积木组 `chains[]` 只保存成员（`{id, blocks[]}`），不再有坐标；两组的相邻边贴合时合并成员。拼装优先级：左右拼装对齐上边，上下拼装对齐左边。`thoughtmap.BLOCK_W/BLOCK_H/CHILD_H/CHILD_GAP` 与前端常量同步。
- `novelhelper/thoughtmap.py::normalize()`：积木 / 积木组 / 关联结构收口（重复 id 去重、保留自定义类型、任何顶层积木可容纳 `record`、积木组只收顶层积木且一块只属一组、无人认领的顶层积木补一个确定性的 `tc_auto_*` 组、关联丢弃悬空 / 自环 / 重复，无向关联按端点排序，`active` 回退）；非法整体结构返回 `thought.invalid_data` 400。v1 卡片（`nodes/detail`）先升级为积木 / 单块组；v2 横向组再按 `chains[].x/y` 锚点与顺序换算成每块积木坐标（上边对齐），之后组内不再留 `x`/`y`；升级幂等。
- 前端 `web/thoughtmap.js` 完全独立（不复用 `networks.js` 的函数、画布或类名）：`thoughtStore()` / `thoughtUpgradeGraph()`（v1 / v2 升级）、`thoughtCatalog()` / `thoughtRecordMeta()`（设定名称与类别解析）、`thoughtAddBlock` / `thoughtRemoveBlock` / `thoughtRemoveChain` / `thoughtDetachBlock` / `thoughtDetachFromGroup` / `thoughtMergeGroups`、`thoughtFindSnap` / `thoughtApplySnap`（四边吸附候选与合并）、`thoughtShiftBottomBranch`（插入 / 移出设定后保持下方拼装）、`thoughtCreateGraph` / `thoughtDeleteGraph` / `thoughtRenameGraph` / `thoughtDuplicateGraph`、`thoughtSaveEdge` / `thoughtFindEdge`、`thoughtLayout()`（顶层积木、设定子块与组的包围盒）、`thoughtNewChain`、`thoughtBlockDialog` / `thoughtEditBlockDialog`（类型可自定义）、`thoughtCanvas()`、`viewThoughtmap()`。
- 画布：`thoughtBlockPath(w,h)` 画下边 / 右边凸出、上边 / 左边收进的四边拼图轮廓，`thoughtEdgePath(w,h,side)` 为四边候选高亮；`attachDrag` 统一处理整组拖动、长按（420ms）取下单块、移动时求候选与松手合并。组把手显示「积木组 N」，组末 `＋` 追加；关联线连接积木 / 子块 / 积木组，点线编辑、右键取消。插入设定入口只在右键菜单与详情面板，默认没有虚线插入行。颜色全部走主题变量（含 `kind-custom`），不新增字面色。
- 视图 `thoughtmap` 在 `NOVEL_NAV` 的写作分组（AI 工作站、稿件处理之后），`renderMain` 映射 `viewThoughtmap`；页面 = 左侧图谱列表（新建 / 重命名 / 复制 / 删除 / 收起）+ 右侧画布，空状态提供「新建思维图谱 / 添加积木」入口。
- AI 助手：`assistant.py` 新增 `thought_list` / `thought_read` / `thought_add_graph` / `thought_rename_graph` / `thought_delete_graph` / `thought_add_block` / `thought_update_block` / `thought_delete_block` / `thought_move_block` / `thought_link` / `thought_unlink`。类型先按内置 key / 当前语言标签归一，否则保留自定义文本；`thought_add_block` 支持 `chain` / `after` / `parent` / `x` / `y`，`parent` 可指向任意顶层积木；`thought_move_block` 会把积木放到目标附近。`workspace_map()` 在设定库地图后附上当前图谱摘要；读取动作输出积木组包围盒、积木、插入设定与关联；改动写入 `assistant_journal.json` 的 `{kind:"replace", coll:"thoughtmap", before}` 快照，`undo()` 按轮把整份 `thoughtmap` 写回。`defaults.agent.base_prompt` 中英同步列出这些动作与参数。
- 测试：`scripts/test_thoughtmap.py`（v1 / v2→v3 升级、结构化清洗、自定义类型、任意顶层积木容纳设定、块/组关联、HTTP 存取、按作品隔离、与关系网互不影响）、`scripts/test_thoughtmap_ui.cjs`（二维数据与四边吸附、长按取下、拖动、类型编辑、任意积木插入设定、右键删除、页面列表）、`scripts/test_assistant.py`（查看 / 操作思维图谱、自定义类型与坐标、整轮撤销，含设定与图谱同一轮撤销）。

**国际化**：`nav.networks`、`nav.thoughtmap` 与 `net.*`（85 个）、`thought.*`（113 个）、`assistant.thought_*` / `assistant.step_thought_*`（56 个）key 中英同步；`records.tab_relations` 文案改为「关系网 / Networks」。`test_localization.py` 的静态引用检查与 `test_i18n.cjs` 键对齐通过。另清理 16 个遗留人物元素标签（`hair_color` / `hair_eyes` / `hand_structure` / `hands_feet` / `orientation` 等）及 `_localized._KEYS` 对应映射，并精简设定栏目 / 集合及人物背包、世界地图、设定管理页说明；`_layout._refresh_section_descriptions()` 在打开已有作品时替换仍为旧默认值的说明，不覆盖自定义说明。

### v2610.3 桌面启动与端口

- `ports.normalize_server_config` 在启动时把旧配置迁移为 `server.port_mode`：无端口或旧默认端口（普通 8765 / 调试 8766）转为 `auto`，其他合法端口保留为 `fixed`；无效显式端口抛出 `PortConfigError`，不静默回退。
- 端口优先级为 `--port` > 全局固定端口 > 自动分配。自动模式绑定端口 0，从 `httpd.server_address[1]` 读取实际端口；`--port 0` 被明确拒绝。
- `desktop.ServerRuntime` 在守护线程中运行 HTTP 服务，`desktop.open_window` 在主线程调用 pywebview；窗口关闭后依次 `shutdown()`、`server_close()`、等待服务线程退出。
- 默认创建 `1280×800`、最小 `1024×720` 的可缩放窗口；`desktop.window_bounds` 按主屏工作区收缩并居中，启动位置和尺寸不持久化，最大化关闭后重启仍回到默认状态。
- 窗口先加载 `app/resources/splash.html` 开屏页，至少显示 1.2 秒并淡出后再导航到应用 URL；`desktop.splash_html` 将图标以 data URI 内联，避免依赖本地文件协议。
- 打包 EXE 使用窗口子系统（`console=False`），双击不出现控制台；`--no-window` 只启动服务，`--no-browser` 是兼容别名，`--check`/`--version` 不依赖 GUI，终端或 CI 重定向时仍可输出。统一图标同时用于 EXE、WinForms 窗口和网页 favicon。
- pywebview 在真正创建窗口时才导入。WebView2/pywebview 不可用时给出安装指引与日志提示，不回退浏览器；Windows 下同时尽力显示原生错误框。
- 服务绑定在 Windows 上关闭 `SO_REUSEADDR`，确保显式固定端口被占用时直接失败，而不是静默复用端口。

### 现状与配置交接（P0）

- 当前 `store`、`project` 与 `server` 均已拆成同名包，并保留旧包级导入入口。
- 当前本地用户配置文件为 `store.DATA_DIR / "config.json"`；默认源码路径为 `app/data/config.json`，`app/run.py --debug` 默认路径为 `app/debug/data/config.json`。运行时环境变量可改变数据目录，详见 P0 计划中的路径矩阵。
- 读写入口分别是 `store.load("config")` 和 `store.save("config", config)`；缺失/空白文件返回默认配置。非法 JSON 或非 UTF-8 目前会引发 `RuntimeError`。任务 1 保持该行为；任务 3.2 在 `server/_language.py` 实现语言字段读写与 K2 损坏配置处理（备份为 `config.json.bak-<时间戳>` 并记日志，随后按首次/默认配置继续），不另建语言配置文件。
- `config.language` 为任务 3.2 的用户语言字段；配置中无该字段即视为首次进入。启动时 `server.serve()` 将其应用到进程默认语言，`POST /api/settings/language` 写入并立即生效。损坏配置的备份与日志由 `server/_language.py` 负责，`store` 层的既有 `RuntimeError` 行为不变。
- `config.paths.data_dir` 当前未参与 `DATA_DIR` 路径计算；不应将其误当成用户数据迁移开关。

## 3. 计划职责

<!-- 任务 1 完成后补全：每个包的职责、公共 API 清单、依赖关系。格式示例：

### storage

- 职责：负责 JSON 数据的读写、校验与迁移。
- 公共 API：见 `docs/api/storage.md`。
- 依赖：无。
- 被依赖：services、routes。
-->

| 包/模块 | 计划职责 | 主要依赖 | 状态 |
|---|---|---|---|
| `store` | JSON 读写、默认数据、旧数据迁移、路径和备份 | `prompts`、`providers`、`elements`；包内按私有模块分层 | P1 已实施；接口见 `docs/api/store.md` |
| `project` | 工作区文件、导入/导出与文本处理 | `store`、`elements`、`context`；包内按私有模块分层 | P2 已实施；接口见 `docs/api/project.md` |
| `server` | HTTP 服务、静态资源和 API 编排 | `ai`、`context`、`history`、`logger`、`project`、`store` 等 | P3 已实施；接口见 `docs/api/server.md` |
| `ai`、`context`、`elements`、`history`、`logger`、`prompts`、`providers`、`tool_prompts` | 保留职责相对单一的模块，作为根包公开模块 | 依具体模块而定；依赖方向以迁移计划为准 | 已保留；符号基线见 `docs/restructure/public-api-baseline.md` |
| `setting_gen` | AI 设定生成：目标目录构建、隐藏系统提示词、按段落分块与修复重试、结果校验与确定性映射、事务写入与指纹撤销 | `store`、`logger`、`localization`；`server/_generation` 通过 `extract_records` / `validate_batch` / `write_batch` / `undo_last_batch` 调用 | v2610.3 任务 3 新增；接口见 `docs/api/server.md` 的 AI 设定生成接口 |
| `agent` | 可复用 Agent 工具包：段落索引、结构化 JSON、模型调用、diff、轮次收敛、会话存储与事件 | 仅标准库（默认模型调用入口 `ai` 通过构造函数注入） | 新增；不包含小说业务词，可被其他 Agent 复用 |
| `revision` | 润色修订业务：需求卡、稳定摘要、改稿计划、局部改写与合并校验、分层审核、状态机与回滚 | `agent`、`ai`、`store`、`logger`、`localization`；`server/_revision` 调用 `RevisionEngine.execute` | 新增；接口见 `docs/code-map.md` 与 `README` 的润色修订 Agent |
| `ports` | 端口配置迁移、显式端口校验、优先级解析与错误消息 | 仅标准库 | v2610.3 任务 4 新增；供 `store`、`server` 与 `app` 使用 |
| `desktop` | pywebview 懒加载、窗口参数、HTTP 服务线程与清理、Windows 错误框 | 标准库；仅在打开窗口时导入 pywebview | v2610.3 任务 4 新增 |
| `app` | CLI 参数、启动顺序、服务/窗口模式、失败退出与日志 | `desktop`、`ports`、`server`、`store`、`logger` | v2610.3 任务 4 调整；`--no-window` 为测试入口 |

`store`、`project` 与 `server` 均有接口说明。P1-P3 包内依赖如下；私有实现不反向导入所属包的 `__init__`：

| 模块 | 依赖 |
|---|---|
| `_paths` | 无 |
| `_names` | `_paths` |
| `_defaults` | `_names`、`_paths`、`ports`、`prompts`、`providers` |
| `_repository` | `_defaults`、`_names`、`_paths`、`elements` |
| `_localized` | `_defaults`、`_repository`、`localization` |
| `_directories` | `_paths`、`_repository` |
| `_collections` | `_names`、`_paths`、`_repository` |
| `_bootstrap` | `_defaults`、`_directories`、`_paths`、`_repository`、`ports`、`prompts`、`providers` |
| `_layout` | `_defaults`、`_names`、`_paths`、`_repository` |
| `_backup` | `_collections`、`_directories`、`_names`、`_repository` |
| `__init__` | 汇总导出，不承载业务实现 |

`project` 内部依赖：

| 模块 | 依赖 |
|---|---|
| `_paths` | `store` |
| `_parsers` | `store` |
| `_imports` | `_parsers`、`store` |
| `_exports` | `context`、`elements`、`store` |
| `_text` | 无 |
| `_outputs` | `_paths`、`_text`、`store` |
| `_browse` | `_paths`、`store` |
| `__init__` | 汇总导出，不承载业务实现 |

`server` 内部依赖：

| 模块 | 依赖 |
|---|---|
| `_state` | `threading` |
| `_helpers` | `ai`、`context` |
| `_base` | `_helpers`、`_state`、`ai`、`logger`、`store` |
| `_api` | `_helpers`、`_state`、`ai`、`context`、`history`、`logger`、`ports`、`project`、`prompts`、`providers`、`store` |
| `_records` | `elements`、`logger`、`project`、`store` |
| `_generation` | `_helpers`、`_state`、`ai`、`context`、`history`、`logger`、`project`、`prompts`、`providers`、`setting_gen`、`store`、`tool_prompts` |
| `_handler` | `_api`、`_base`、`_generation`、`_records`、`store` |
| `__init__` | `_handler`、`_state`；保留 `ai` 模块属性兼容 |

`server/_generation.py` 通过公开的 `history.title_from_prompt` 生成会话标题。该名称是原 `_title_from_prompt` 的公开别名，保留原签名与算法；`history` 内部调用仍可使用私有实现。API 索引记录了此模块级接口。`store._migrate_mode_kinds` 继续作为既有自检的兼容出口，不属于 `store.__all__`。

## 4. 豁免清单

以下内容不参与本次结构重构，明确保持原状：

| 路径 | 说明 |
|---|---|
| `app/run.py` 等启动入口 | v2610.2 重构期间不改；v2610.3 任务 4 已按桌面化与动态端口需求调整，见第 2 节 |
| `app/__init__.py` | 不修改 |
| `app/novelhelper/__init__.py` | 仅允许 re-export 公共 API 与声明 `__all__`，不含业务逻辑 |
| `app/novelhelper/web/` | 前端资源整体不动，任务 3.1、3.2 才修改文案与语言 UI |
| 静态资源、模板、配置文件目录 | 除非为适配 Python import 路径必须调整，且需在 PR 说明 |

## 5. 行为不变约束

以下为 v2610.2 结构重构期间的约束；后续版本的功能/启动改动以本文件、代码与 `CHANGELOG.md` 为准，并在此记录差异。

- 对外 URL 与路由；
- JSON 存储路径与格式；
- 配置项名称与默认值；
- 前端资源引用路径；
- 公共函数签名、返回结构与异常类型；
- 界面文案与默认提示词；
- 依赖版本。

## 6. 公共 API 约定

- 每个包的 `__init__.py` 使用 `__all__` 声明公共 API，并 re-export 对应实现；
- 内部模块与函数以 `_` 前缀标识，不写入 `__all__`；
- `docs/api/<package>.md` 只记录 `__all__` 中的内容，与 docstring 保持一致；
- 优先使用 `pdoc` 或 `mkdocstrings` 由 docstring 生成接口文档，PR 中附生成命令；
- 新增或删除公共 API 需在本文档“包职责”章节与对应 `docs/api/` 文件中同步更新。

## 7. 迁移记录

<!-- 任务 1 执行时逐批补充：旧路径 → 新路径、职责说明、对应 PR。格式示例：

| 旧路径 | 新路径 | 说明 | PR |
|---|---|---|---|
| `app/novelhelper/storage.py` | `app/novelhelper/storage/__init__.py` | JSON 存储拆分为包 | #12 |
-->

P1 将 `app/novelhelper/store.py` 拆分为 `store/` 包，原公共接口由 `store/__init__.py` re-export；P2 将 `app/novelhelper/project.py` 拆分为 `project/` 包，原公共接口由 `project/__init__.py` re-export；P3 将 `app/novelhelper/server.py` 拆分为 `server/` 包，保留 `MAX_BODY`、`Handler`、`serve` 与 `server.ai` 兼容属性；P4 将版本常量集中到 `_version.py`，由根 `__init__.py` 兼容导出。以上阶段仅调整代码组织和包内依赖边界，没有修改原业务处理流程；详细映射见 `docs/restructure/migration-map.md`。

旧版命令行工具（`app/tools/`）已移除。其中仍在使用的功能由根包模块承接，不改变对外行为：

| 旧路径 | 新落点 | 说明 |
|---|---|---|
| `app/tools/`（`writer.py`、`checker.py`、`fixer.py`、`idea_helper.py`、`md2txt.py`、`common.py`） | 已删除 | 命令行入口不再提供；`md2txt.py` 的文本处理已由 `project.md_to_txt` / `project.apply_text_op` 覆盖，写稿与处理类操作由「AI 工作站」与「稿件处理」页承接 |
| `app/tools/common.py` → `prompts.default_prompts()` / `prompts.TOOL_PROMPTS` | `tool_prompts` | 网页端仍在使用的内置工具提示词与调用参数改由该模块提供，`server/_generation.py` 的 `/api/ai/run` 直接调用 |
| `ai.tool_settings()`、`ai.chat()`、`context.assemble()` | 已删除 | 仅为旧命令行工具存在的兼容符号，删除后没有调用方；显式参数调用统一走 `ai.chat_settings()`，上下文组装统一走 `context.assemble_mode()` |
| `prompts.TOOL_PROMPTS`、`prompts.default_prompts()` 及 7 个旧工具提示词常量 | `tool_prompts` + 翻译表 | 提示词正式内容放在 `defaults.tool.*_prompt`（`zh-CN.yml` / `en-US.yml`），按当前语言取词；`tool_prompts` 内的常量只作缺词回退，与 `prompts.DEFAULT_MODES` 的做法一致 |

## 8. 变更流程

- 结构变更需单独 PR，PR 描述中说明动机、影响范围与迁移方式；
- 涉及包边界调整的变更需负责人 review；
- 变更合入后同步更新本文档第 2、3、7 节；
- 删除或重命名公共 API 需在 `CHANGELOG.md` 中记录。
