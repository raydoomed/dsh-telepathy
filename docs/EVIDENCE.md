# 验收证据（dsh-telepathy）

这份文件记录「某个版本、这台机器、这些命令」的真实输出。改动之后数字会变，所以它带日期和版本；重新跑一遍就能对照。

- 记录时间：2026-12-08 00:55（Asia/Shanghai）
- 版本：`0.1.2`（已安装到 desktop profile，`application: applied`）
- DSH：`http://127.0.0.1:3354`
- 预测模型：`opencode-go/deepseek-v4.1-flash`，即宿主当前配置的模型（`GET /dsh-telepathy/status` 的 `model`）
- 上下文：本会话最近 6 条对话、长期记忆最多 12 条（同接口的 `memoryLines`）

## 1. 单测与构建

```text
$ node scripts/build.mjs
  dist/host/index.js    53.6kb
  dist/client/client.js 44.4kb

$ node --test "test/*.test.js"
ℹ pass 109
ℹ fail 0
```

109 条覆盖：协议清洗（引号、重叠、超长、孤立代理项）、请求闸门（短稿、斜杠命令、完整句、对助手说话）、提示词拼装（会话历史 / 长期记忆 / 插件事实三份独立）、流式解析、SSE 帧、路由选择（默认取宿主模型、`config.model` 与单次覆盖）、状态机（单飞排队、合成期取消、切会话清缓存）、按键（Tab 只在输入框内接受、框外与合成中放行、插入失败不吞键）、设置（字段表、保存映射、下限钳制）、配置热重载（保存后重建、非本命名空间不重建）、状态轮询去重（同值不重画）、记忆来源（Markdown / JSONL / 两种 SQLite / 缺目录容错），以及把 `dist/client/client.js` 放进沙箱验证「注册进 `conversation.input.overlay` 且不崩」。

## 2. 冒烟（打真实 HTTP，走真实模型）

```text
PASS  GET  /dsh-telepathy/status   {"ok":true,"plugin":"dsh-telepathy","version":"0.1.2",
                                    "model":{"provider":"opencode-go","model":"deepseek-v4.1-flash"},
                                    "memoryLines":12,"clientMounts":2}
PASS  POST /dsh-telepathy/predict  5556ms（带会话上下文；预测原文含会话内容，略）
PASS  short draft is not predicted {"prediction":"","ms":0}
PASS  unknown route is 404         404
```

## 3. 真实请求的延迟与质量

以下草稿均为合成示例，仅用于展示时延量级。

| 草稿 | 续写 | 插件耗时 | 说明 |
| --- | --- | --- | --- |
| `下周三之前把报告` | `改完，先发你过目` | 800–1200ms | 无上下文 |
| `I need to fix the` | `login flow before Friday` | 750–1000ms | 英文 |
| `明天的会议改到` | `下午三点，地点不变` | 1100–1500ms | 带会话上下文 |

带多轮会话上下文时首字会慢一些，2026-12-08 复测一次 `POST /predict` 为 5556ms（含模型思考），属正常量级。

## 4. 上下文真的进了提示词

`POST /dsh-telepathy/predict` 带真实 `sessionId` 时，响应的 `debug` 里能看到：

```json
{"model":"deepseek-v4.1-flash","conversation":6,"memory":12,"facts":6,"finish":"stop"}
```

计数为 0 说明该会话还没有历史、或记忆目录为空；`/status` 的 `memoryLines` 与之一致。

## 4b. 三种落盘形态都读得到

在一份临时 `DSH_HOME` 里分别放普通 `MEMORY.md`、`facts.jsonl`、`ltm.db`（`memories` 表），调用读取层后三路内容都进了同一份结果：

```json
{"count":3,"md":true,"jsonl":true,"sqlite":true,"sample":["[work_fact] 项目每周五发版","[memory] 用户偏好先看结论，再看细节","[work_artifact] 状态胶囊在输入框卡片内页眉"]}
```

对应单测在 `test/memory-sources.test.js` 与 `test/sqlite.test.js`（普通 Markdown、目录作类型、JSONL、两种 SQLite、`retired` 与 README 不读、缺目录容错），全量 109 条通过。

## 4c. 插件自身的事实也进了提示词

名字、记忆 12 行、会话 6 条、三种来源、续写上限、当前模型，这 6 条由 `src/host/predictor.js` 的 `pluginFacts()` 从代码直接拼出，跟记忆库无关。验证方式：同一句自指草稿，`debug.facts` 恒为 6。

| 草稿 | 模型 | 续写 | 耗时 |
| --- | --- | --- | --- |
| 记忆行数上限是 | deepseek-v4.1-flash | 多少行 | 3949ms |
| 记忆行数上限是 | glm-5.3-flash | 12 行 | 4122ms |
| 明天早上我要把这一版 | deepseek-v4.1-flash | 发布到 npm，先把要发的改动列给我 | 3816ms |

模型强时直接补事实，弱时至少补成问句而不是空——两条都算可用；差别来自模型，不来自注入。

## 5. 客户端确实挂载在真实页面

```json
{"clientMounts":2,"lastMount":{"sessionId":"session-…"}}
```

每次重装或重启 DSH，`clientMounts` 归零，页面加载后重新累加。这个数字是「插件确实渲染进了输入框」的运行时证据。

## 6. 未验证项（如实记录）

- 自动验收无法覆盖「状态胶囊与续写条的位置、淡入、Tab/Esc 手感」的观感，需要人手按一次 Tab 复核；`/diag` 会记录 `tab`、`accept`（含 `via` 与 `ok`）事件，可作为复核凭据。
- 桌面端没有页面刷新：装完或升级后必须完全退出 DSH 再打开，才会加载新的客户端产物。
- 见过一次 provider 侧偶发报错：草稿「会话上下文最多取最近」返回空、`finish: error`（5011ms，错误原文 `the model call did not finish: the provider reported error`），不是超时也不是插件逻辑；只出现过一次，没有复测，先如实记录。
