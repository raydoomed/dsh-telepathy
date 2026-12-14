# 验证记录

本文件只记实机跑过的结果，不记计划。记录时间 2026-12-14 22:55（基线 2026-12-09 15:36），对应 `dsh-telepathy` 0.1.4；第 1 节是 0.1.4 的本机实测，第 2–5 节的实机探针仍是 0.1.3 的记录，0.1.4 没有重跑。

运行环境：

- DSH Web：`http://127.0.0.1:9212`
- 插件安装方式：工作区 link（`D:\AI project\DSH\dsh-telepathy`）
- 模型：`opencode-go / deepseek-v4.1-flash`
- 上下文：会话 6 条、长期记忆 12 行（`/status` 回读一致）

## 1. 构建与测试

```
node scripts/build.mjs
  dist\host\index.js   55.0kb
  dist\client\client.js 47.4kb

node --test --experimental-test-isolation=none 'test/*.test.js'
  pass 132  fail 0
```

覆盖：双端契约与续写清洗（`protocol`）、草稿看门与气泡渲染（`render`）、上下文读取与截断（`context`、`history`）、按来源过滤注入（`context`）、记忆读取四形态（`memory-sources`、`sqlite`）、配置与热配置（`config`、`hot-config`）、路由与状态（`route`、`status`）、客户端 store/按键/设置页（`store`、`keys`、`settings`）、bundle 入口（`bundle`）、提示词结构与来源标签（`predict`）。

## 2. 实机冒烟

```json
{"version":"0.1.3","memoryLines":12,"model":{"provider":"opencode-go","model":"deepseek-v4.1-flash"}}
```

`POST /dsh-telepathy/predict`（真实 `sessionId`）：

| 草稿 | 续写 | 插件耗时 | 上下文 |
| --- | --- | --- | --- |
| `下周三之前把报告` | `发我一份` | 6022ms | 会话 5 / 记忆 12 / 事实 6 |
| `明天的会议改到` | `下午，具体几点我确认了再告诉你` | 7028ms | 同上 |
| `我先把日志` | `看一眼，你那边先把文档和版本对齐，等我这边确认了再发布。` | 6337ms | 同上 |
| `这个提示条的字号是不是` | `太小了，是不是该调大一点` | 6010ms | 同上 |

带多轮上下文时首字会慢，6–7 秒属正常量级（含模型思考）。

## 3. 上下文真的进了提示词

`POST /dsh-telepathy/predict` 带真实 `sessionId` 时，响应的 `debug`：

```json
{"model":"deepseek-v4.1-flash","conversation":5,"memory":12,"facts":6,"finish":"stop"}
```

计数为 0 说明该会话还没有历史、或记忆目录为空；`conversation` 会把相邻同角色的消息合并，所以不是恒为 6。`/status` 的 `memoryLines` 与 `debug.memory` 一致。

## 3b. 按来源过滤注入消息

本机会话里同一条 `user` 消息可能带着宿主注入块（`<system-reminder>`、`<relevant-memories>`、时间戳行）。读取层按 `message.source.kind` 过滤：只留 `user` 与 `model`，其余整条丢弃；读不到来源标记时退化为剥尖括号块。探针在 `test/context.test.js`（user/model 保留、`plugin:memory`/`runtime-context`/`time-context` 丢弃）。

## 4. 三种落盘形态都读得到

在一份临时 `DSH_HOME` 里分别放普通 `MEMORY.md`、`facts.jsonl`、`ltm.db`（`memories` 表），调用读取层后三路内容都进了同一份结果：

```json
{"count":3,"md":true,"jsonl":true,"sqlite":true,"sample":["[work_fact] 项目每周五发版","[memory] 用户偏好先看结论，再看细节","[work_artifact] 状态胶囊在输入框卡片内页眉"]}
```

对应单测在 `test/memory-sources.test.js` 与 `test/sqlite.test.js`（普通 Markdown、目录作类型、JSONL、两种 SQLite、`retired` 与 README 不读、缺目录容错），含在全量 132 条里。

## 4b. 插件自身的事实也进了提示词

名字、记忆 12 行、会话 6 条、三种来源、续写上限、当前模型，这 6 条由 `src/host/predictor.js` 的 `pluginFacts()` 从代码直接拼出，跟记忆库无关。验证方式：同一句自指草稿，`debug.facts` 恒为 6（`test/predict.test.js` 断言 facts 段存在）。

## 5. 客户端挂载怎么判断

`clientMounts` 是页面侧插件的一次性心跳计数：每页只发一次，页面比宿主先起来时那次心跳会发到旧宿主上，所以它对「现在是否挂着」没有判据力，不能拿来当开关看。

真正判据是呈现层：输入框上方出现气泡/行内提示，Tab 能接、Esc 能丢。`/diag` 里 `tab`、`accept`（含 `via`、`ok`）事件可作为复核凭据。2026-12-09 重装后 `/status` 为 `version 0.1.3`、`clientMounts 0`，而同一页面的预测与气泡正常，就是这条的区别。

## 6. 未验证项（如实记录）

- 自动验收无法覆盖「气泡位置、淡入、Tab/Esc 手感」的观感，需要人手按一次 Tab 复核。
- 桌面端没有页面刷新：装完或升级后，界面侧要重新加载页面才会拿到新的客户端产物；宿主侧重装即换。
- 见过一次 provider 侧偶发报错：草稿「会话上下文最多取最近」返回空、`finish: error`（5011ms，错误原文 `the model call did not finish: the provider reported error`），不是超时也不是插件逻辑；只出现过一次，没有复测，先如实记录。
