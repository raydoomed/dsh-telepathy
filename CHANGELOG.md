# Changelog

## 0.1.2 — 2026-12-08

提交复审后的修正与收尾：

- `Tab` 只在输入框（编辑器）里接管：卡片上的模型、权限等按钮按 `Tab` 照常移焦；插入失败时不再吞键，把 `Tab` 还给浏览器
- 拼音合成一开始就取消在飞请求并清掉旧提示，合成结束才重新计时；合成中的按键（含 `KeyCode 229`）一律不接管
- 非流式兜底（`/predict`）改用设置页的「续写上限」，不再固定 120 字，与流式路径一致
- 输入框卡片被主题（如 claude style）替换后，`padding-top` 让位会重新补上，不再只重试前 2 秒
- `/status` 在宿主没有可用模型时返回 `model: null`、`memoryLines: 0`，不再 500；状态芯片显示「状态读取中」而不是误报离线
- 状态芯片的 tooltip 只放版本、模型与记忆条数，操作提示留在胶囊本身
- 状态轮询只在版本、模型、记忆条数或设置真的变化时才重画：每 3 秒的相同回包不再触发重渲染
- 设置页不再显示「生成上限」：它已经是 `0` = 按续写字数自动换算，页面上只留用户真正需要调的那几个旋钮

## 0.1.1 — 2026-12-06

面板元数据修复：`package.json` 的 `exports` 补上 `./package.json`。此前清单读不到，插件列表里只能显示包名，`icon` 与 `description` 都不生效。

全部参数进配置：18 个参数（模型、记忆条数与来源、会话条数、草稿阈值、超时、token、温度、防抖等）都有 `Config` 字段与默认值，不再写死在代码里。

设置页：DSH 设置里新增「心有灵犀」一页，参数可读可改，保存写进 profile 的 cordis 补丁；没有设置服务时页面自动降级为只读提示。

请求频率：停手阈值默认 2000ms（设置页可改，最低 1000ms，低于 1000 的旧配置在读取时抬到 1000）；删掉「增长闸门」——每次停够时长就问一次，不再因为只多打了几个字而沉默；拼音合成期间不计时。

## 0.1.0 — 2026-12-05

首个版本，包含：

- 在输入框上沿给出「下一句会说什么」的浅色续写，`Tab` 接受（可 undo）、`Esc` 丢弃；点击提示条等同 `Tab`
- 预测目标是**猜你想说什么**：结合本会话对话、长期记忆与手写偏好，先理解草稿背后的意思，再补内容
- 本会话对话：由宿主 `deriveMessages()` 读最近 6 条 user/assistant 消息
- 长期记忆：本机有什么读什么。`*.memory.md`（全部类型目录、跳过 `retired`/`.disable`/`_index`）、普通 `MEMORY.md`/`memory.md`/`memory/` 下的 Markdown、`*.jsonl`（`text`/`content`/`body` 等字段）、SQLite（`memory.db`/`ltm.db`，兼容 `memories`、`l1_records`、`memory_entries` 表）；默认在 `~/.dsh`、`~/.dsh/memory`、项目内 `.dsh/memory`/`.dsh-meow`/`.plugins/memory` 下找，可用 `config.memoryPaths` 追加目录。`persona`/`user_communication`/`user_behavior`/`user_hobby`/`work_method`/`work_artifact`/`tool_experience`/`episodic` 各 1 条，`instruction`/`work_fact` 各 2 条保底（12 个座位），空桶让位、按优先级补满，同类最多 4 条；`config.memoryLimit` 可调，每条带 `[类型]` 前缀
- 记忆数据库：只读打开 `~/.dsh/memory` 下的 `.db`（支持 `dsh-memory` 的 `memories` 表、prime-memory 的 `l1_records`、以及其他插件的 `memory_entries` 一类表），可用 `config.memoryDb` 指定单个库；与 Markdown 结果按正文去重
- 插件自身事实：名字、记忆 12 行、会话 6 条、三种记忆来源、续写上限、当前模型，由代码直接拼进提示词（不依赖记忆库），自指类草稿也能往正确方向接
- 单次调用超时 12 秒；超时或模型报错一律安静失败，不画提示
- 手写偏好：`config.profile`，最多 8 行
- 使用 DSH 当前配置的模型；不做快模型兜底
- 串行单飞：思考中继续打字不会浪费上一次请求，结果只对得上当前草稿才上屏
- 输入框左侧常驻状态胶囊：`心有灵犀 · 待命 / 在想 / 离线`
- 宿主侧五个只读路由：`/dsh-telepathy/status`、`/predict`、`/stream`（SSE）、`/ping`（挂载心跳）、`/diag`
