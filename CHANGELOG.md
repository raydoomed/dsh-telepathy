# Changelog

## 0.1.1 — 2026-12-06

面板元数据修复：`package.json` 的 `exports` 补上 `./package.json`。此前清单读不到，插件列表里只能显示包名，`icon` 与 `description` 都不生效。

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
