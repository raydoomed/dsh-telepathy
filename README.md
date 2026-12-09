<p align="center">
  <img src="assets/banner.svg" alt="心有灵犀 · dsh-telepathy" width="100%">
</p>

<p align="center"><code>dsh-telepathy</code> · DSH 输入框插件</p>

在 DSH 的输入框里，凭对用户的了解，猜你这句话想说什么、下一步要干什么，把那层意思先说出来。打一半停下来，输入框卡片顶部的页眉行浮出一条浅色预测；**Tab 接受，Esc 丢掉**，不打断手上的字。

默认场景是**全新安装的 DSH**：不依赖记忆插件、不建索引。它看三件事——你这一句已经打了什么、这段会话已经聊了什么、以及本机已有的长期记忆文件（有就读，没有就算了）。

## 它长什么样

<p align="center">
  <img src="assets/how-it-works.svg" alt="01 你在打字 → 02 它接上你没打完的那半句 → 03 按 Tab 落成你自己的话" width="100%">
</p>

## 它怎么猜

一次预测就是一次很短的模型调用：

- **草稿**：输入框里你正在写的那一句——它只是起点。模型要凭对你的了解（长期记忆）和这段会话，判断你这句话到底想说什么、接下来要干什么，再替你把那层意思说出来。
- **本会话对话**：宿主按 `sessions.get(id).deriveMessages()` 取最近 6 条，每条消息自带宿主记录的来源（`user`、`model`、`time-context`、`plugin:memory`、`runtime-context`、`heartbeat` 等）；只留 `user` 和 `model`，其余注入**整条丢弃**——按来源判断，不靠猜措辞。留下的消息再剥掉里面包裹的 `< … >` 块。你发的每条最多 400 字（保留开头和结尾），助手那条最多 200 字，按时间顺序编号（`1. 用户：…`、`2. 助手：…`）。
- **长期记忆**：本机有什么读什么，四种落盘形态都认，不要求你装某个特定的记忆插件。① `*.memory.md`（prime-memory 一类）：`~/.dsh/memory/memories/<type>/` 下所有类型目录，跳过 `retired`、`.disable` 与 `_index.md`；② 普通 Markdown：`MEMORY.md`、`memory.md` 以及任何 `memory/` 目录下的 `.md`，按块/条目拆开；③ JSONL：`*.jsonl`，取 `text`/`content`/`body`/`memory`/`note`/`value`/`summary` 字段；④ SQLite：`memory.db`、`ltm.db` 等，兼容 `memories`、`l1_records`、`memory_entries` 等表（只读打开、不写不锁）。默认在 `~/.dsh`、`~/.dsh/memory`、当前项目的 `.dsh/memory`、`.dsh-meow`、`.plugins/memory` 下找，也可以用 `config.memoryPaths` 额外指定目录。几路结果按正文去重后统一排序：12 个座位按场景分——`persona`、`user_communication`、`user_behavior`、`user_hobby`、`work_method`、`work_artifact`、`tool_experience`、`episodic` 各 1 条，`instruction`、`work_fact` 各 2 条；某类没有内容就空着，剩下的名额按最高优先级补满，同一类型最多 4 条；每条前面带 `[类型]`、单条最多 200 字，超了在最近的句读（。，；）处收尾，不硬切半个词。60 秒缓存一次。
- **插件自身的事实**：名字、记忆 12 行、会话 6 条、四种记忆来源、当前续写上限、当前模型——这几条由代码直接拼进提示词，不依赖记忆库。所以「记忆行数上限是」这类自指的草稿，它知道该往哪个方向接（模型强的时候直接补「12 行」，弱的时候至少补成「多少行」而不是空）。
- **提示词**：只有「了解这个人」和一条判断原则——凭对他的了解和这段会话，判断他正在写的这句话真正想表达什么，把那个意思说出来；写的是他的事、他的需要、他的决定，不是助手的回答；已经说完整就什么都不说。不写示例、不列禁令。
- **清洗**：只做形状与结构判断——压成单行、去首尾引号、去与草稿重叠的开头；整行括号旁白直接丢；预测只留第一句；超长按句读（。！？；，）截。内容对不对归模型，代码不拿词表或关键词筛。
空结果不会画提示。宿主不在线、模型抽风、超时 12 秒——一律安静失败，输入框和原生完全一样。

## 交互

| 操作 | 结果 |
| --- | --- |
| 停手约 2 秒（最低 1 秒，可在设置页改） | 请求一次预测，续写淡入输入框上沿 |
| `Tab`（焦点在输入框里） | 把续写接到草稿末尾（`inputActions.insertText`，可 undo），提示消失；输入框外的 Tab 照常移焦 |
| `Esc`（光标在输入框里） | 丢掉提示，不吞键，也不改草稿；光标在模型/权限等按钮上时，Esc 归按钮（例如先关模型菜单） |
| 继续打字 | 旧提示立刻消失，重新计时 |
| 点提示条 | 等同 `Tab` |
| 拼音合成期间（`compositionstart`–`compositionend`） | 不计时、不发请求；正在跑的那次直接取消，避免旧字上屏 |
| 草稿短于 4 字 / 以 `/` 开头 / 句中正在输入 `/` 命令 | 不发请求（把 Tab 让给命令菜单） |

请求是串行单飞的：你边想边打时，正在跑的那次**不打断**（往往只差几十毫秒就出结果），它跑完后立刻补发最新草稿；只有「草稿仍以我当时问的那句开头」时才会上屏，所以界面永远不会出现上一句的预测。

## 结构

```
src/shared/protocol.js    双端契约：路由前缀、上限、草稿清洗、续写清洗
src/shared/lexicon.js     记忆座位配额（纯数据）
src/host/index.js         cordis 入口（name / inject / apply）
src/host/routes.js        五条路由：status / predict / stream / ping / diag
src/host/predict.js       提示词 + 一次流式调用（纯函数，可单测）
src/host/predictor.js     选模型、降思考档、永不抛错的一次预测
src/host/http.js          JSON 读写、路由注册（重复注册时清掉自己的残留）
src/client/entry.js       客户端入口：注册 conversation.input.overlay
src/client/store.js       状态机：防抖、串行、接受
src/client/hint.js        提示条（只用主题 token，淡入）
src/client/session.js     取当前会话 id（仅用于挂载心跳，取不到就留空）
src/client/keys.js        捕获阶段的 Tab / Esc，只在提示可见时接管
scripts/build.mjs         esbuild：host→ESM，client→IIFE
```

`dist/` 是运行产物，随库提供（clone 下来即可安装）；`files` 只发布 `dist` 与文档。单测与冒烟是开发期工具，留在本机、不进库。

## 接口

| 路由 | 用途 |
| --- | --- |
| `GET /dsh-telepathy/status` | 插件版本、当前默认模型、客户端挂载次数 |
| `POST /dsh-telepathy/predict` | `{ draft, history?, model? }` → `{ prediction, ms, debug }` |
| `POST /dsh-telepathy/stream` | 同一件事的 SSE 版：`delta` 帧带部分文本，`done` 帧带最终结果 |
| `POST /dsh-telepathy/ping` | 客户端条目挂载心跳 |
| `GET /dsh-telepathy/diag` | 客户端上报的 `tab`/`accept` 事件，用于核对 Tab 是否真的接管 |

客户端优先走 `/stream`，边到边画；宿主或代理不支持流式时自动退回 `/predict`，两条路径都按设置页的「续写上限」截断，行为一致。

`model` 可以临时换一个模型做对比，例如 `{"model": "opencode-go/glm-5.3-flash"}`；不传则跟随 DSH 当前默认模型。

```bash
curl -s -X POST http://127.0.0.1:2616/dsh-telepathy/predict \
  -H 'Content-Type: application/json' \
  -d '{"draft":"把插件装到浏览器上","history":["今天在公司把插件调试了一遍"]}'
# {"prediction":"，再打开页面测试一下","ms":3631,"debug":{...}}
```

## 设置页

装好之后，打开 DSH 的 **设置**，里面会多一页 **心有灵犀**——所有参数都在那一页上，改完点保存，DSH 重新加载插件后生效。也可以直接写进插件的 cordis 配置：

```yaml
- insert:
    - id: dsh-telepathy
      name: dsh-telepathy
      config:
        model: opencode-go/claude-haiku-5-5
        memoryLimit: 12
        debounceMs: 2000
```

### 参数

| 参数 | 默认 | 作用 |
| --- | --- | --- |
| `model` | 空（跟随 DSH） | 用哪个模型预测；留空就是你 DSH 里配置的默认模型 |
| `memoryDb` | `~/.dsh/memory/memory.db` | SQLite 记忆库路径 |
| `memoryPaths` | 空 | 额外追加的记忆文件/目录 |
| `memoryLimit` | `12` | 每次送多少条记忆 |
| `memoryLineChars` | `200` | 每条记忆最多取多少字 |
| `memoryCacheMs` | `60000` | 记忆缓存多久 |
| `quota` | 见下 | 场景座位分配，例如 `persona1,work_fact2` |
| `conversationMessages` | `6` | 送最近几条会话 |
| `conversationMessageChars` | `400` | 每条会话最多多少字 |
| `minDraftChars` | `4` | 少于几个字不预测 |
| `maxDraftChars` | `4000` | 草稿超过多少字只取末尾 |
| `maxPredictionChars` | `120` | 续写最多显示多少字 |
| `historyMessages` | `3` | 本页刚说完的句子记几条 |
| `historyChars` | `200` | 每句最多多少字 |
| `callTimeoutMs` | `12000` | 一次模型调用多久没结果就放弃 |
| `maxTokens` | `0` | 生成上限；`0` = 按 `maxPredictionChars` 自动换算。**只在配置文件里可改，设置页不显示**：自动值已经够用，真要硬性封顶时再写这里 |
| `temperature` | `0.2` | 生成温度 |
| `debounceMs` | `2000` | 停手多久才发请求（毫秒），最低 1000 |

`quota` 的默认值是 12 个场景座位：`persona1,user_communication1,user_behavior1,user_hobby1,instruction2,work_fact2,work_method1,work_artifact1,tool_experience1,episodic1`。某类没有内容就空着，剩下的名额按优先级补满，同一类型最多 4 条。

## 用哪个模型

**默认用你在 DSH 里配置的那个模型**（`agentDefaultModel.currentSelection()`），插件不替你换。你换模型，它就跟着换；`/dsh-telepathy/status` 的 `model` 字段就是它此刻会用的路由。

想固定换成另一个模型就填 `model`，比如 `opencode-go/claude-haiku-5-5`；单次请求也可以带 `{"model": "..."}` 做对比。优先级：单次请求 > `config.model` > 你的 DSH 默认。

首字延迟主要花在模型思考上。实测同一个草稿（带本会话上下文）：`deepseek-v4.1-flash` 2.0–3.5 秒；钉到 `opencode-go/claude-haiku-5-5` 可到 0.7–1.0 秒，但那是你的选择，不是插件的默认。

## 长期记忆

有记忆插件时，它会自己去读本机的落盘：`*.memory.md`、普通 `MEMORY.md`/`memory.md`、JSONL 日志，以及 `memory.db`/`ltm.db` 这类 SQLite（兼容 `memories`、`l1_records`、`memory_entries` 等表）。四种形态都不存在、或你没开记忆，那就没有可用的长期了解，插件只按当前会话与草稿来猜，不会编造你的偏好。

记忆作为独立段落进系统提示，只用来理解你想说什么，不会被复述进预测。`/status` 的 `memoryLines` 是实际生效的条数。

## 开发

```bash
pnpm install
pnpm run build     # dist/host/index.js + dist/client/client.js
```

改完源码要重新构建、重新安装：

```
pnpm run build
plugin_manager remove_bundle   dsh-telepathy
plugin_manager install_bundle  "<插件目录>"
```

客户端半边是懒加载 bundle，**完全退出 DSH 再打开**才会用上新代码（桌面端没有页面刷新）。

## 两个设计取舍

**为什么是浮条，不是行内幽灵字。** 行内幽灵字要写进编辑器自己的 DOM，而 DSH 插件规范禁止插件读写别的插件 DOM，客户端只能通过 slot 贡献界面。`conversation.input.overlay` 是官方斜杠菜单坐过的同一张椅子（`list` / `scope: session` / `replaceRisk: none`），条目能拿到 `useInput`、`useConversation`、`inputActions` 这套标准 props。

**为什么会话内容由宿主读、客户端只送会话 id。** 客户端拿不到宿主的事件流，也不该自己拼一份对话副本；宿主有 `sessions.get(id).deriveMessages()`，是官方给派生消息的入口，读到的就是这段会话真正说过的话。客户端只负责把当前会话 id 送上来，取不到 id 时退回「本页刚说完的句子」缓冲，两条路都不阻塞输入。

## 隐私与人格

- 提示词里不含任何示例，也不含真实对话原文；发给模型的只有三份上下文（本会话最近 6 条、长期记忆 12 条、
  本页 3 句）与当前草稿本身。
- 续写用的是 DSH 当前的模型（也可以在设置里指定一个），读的是这台机器上的记忆文件；它写出来的是**你这句话想表达的意思**——凭对你的了解替你把这层意思说清，而不是按字面往后接句子。形态上它会显示在输入框里、被 Tab 插入、随你的消息发出。插件不塑造第二人格，不以「第三方助手」身份说话，也不把判断过程念给你听。

## 已知限制

- 宿主若不给每条消息标来源（旧版本），注入只能靠剥尖括号块兜住，时钟行这类裸文本会漏进来。

- **首字延迟看模型**：你配置的模型会先思考，约 2–3.5 秒；想要更快就自己 `config.model` 钉一个。流式只让后半段更顺，不会让思考变快。
- 长期记忆只读本机落盘（`*.memory.md`、`MEMORY.md` 一类普通 Markdown、JSONL、`memory.db`/`ltm.db` 等 SQLite），不调记忆插件的工具、不建索引、不写库；换目录可用 `config.memoryDb` / `config.memoryPaths` 指定，认不出的格式静默跳过。
- 会话内容只覆盖当前会话最近 6 条消息（每条 400 字），更早的不进提示。
- 预测质量取决于模型：话已说完或本来就是发给助手的请求时，仍可能被多写一句；插件不靠关键词兜底，只靠提示词里那条判断原则，所以语言模型的抖动会直接体现出来。
- 这三道闸是启发式的：`帮我` 开头的半句话也不会预测，这是有意的取舍——宁可少提示，不要提示错。
- 状态胶囊与续写条在输入框卡片内的页眉行（`conversation.input.overlay` 锚点是卡片顶部的一条零高度带），不是编辑器内部的幽灵文本。

## 卸载

```
plugin_manager remove_bundle dsh-telepathy
```

## 更新日志

见 [CHANGELOG.md](./CHANGELOG.md)。
