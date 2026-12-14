# AGENTS.md — 维护 dsh-increasing-my-english

DSH 持久插件「英语精读」：把播客录音用百炼 `bl speech recognize` 转成分角色文稿，在右侧边栏阅读；
选中单词或句子按 Ctrl 查词并收进生词本；生词本会在后台空闲时对比全部文稿自动补全多义；
再在第三个视图「背记」里按掌握度做每日主动回忆；第四个视图「图谱」用只读关系图展示文稿↔单词、单词↔单词的联系（全部本地现算，无新数据文件）。
Host 半（Node）提供 agent 工具与同源 HTTP 接口，Client 半（浏览器）是手写 `window.__ModuleLoader__.load` bundle。

## 架构决策（不要推翻）

1. **零构建**：没有 TypeScript、没有打包器、没有运行时依赖。Host 用 ESM 多文件，Node 直接加载；
   `client.js` 必须保持单文件（`__ModuleLoader__` factory 拿不到相对 import），靠严格分区而不是拆文件。
2. **稳定标识不随包名改**：`.dsh-english/`、`/dsh-english/api`、`x-english-practice` 请求头、
   工具名 `english_transcribe`/`english_vocab`、tab kind `english-reader`、locale NS `englishPractice`、
   patch 行 id `english-practice`。用户数据与既有行为依赖它们。
3. **数据格式冻结**（`version: 1`）：`vocab/vocabulary.json`、`transcripts/*.json`、`transcripts/.jobs/*.json`、
   `.dsh-english/{config.json,lookup-cache.json,pdfs/}`。只允许新增可选字段；损坏时备份为 `*.corrupt-<ts>`。
   背记新增独立文件 `.dsh-english/recall.json`（`version: 1`，掌握度 / 每日轮次进度），不改既有数据格式；
   生词本删词条后由背记读取时懒清理，不在 `vocab` 上加删除钩子。
   多义分析只给既有结构加可选字段：`meanings[].example`（语料例句）、`meanings[].source`（`cleanSource` 形状）、
   单词条目的 `entry.analysis`（`{version:1, at, status:'done'|'skipped'|'failed', fingerprint, contexts, transcripts, added, error?}`）；
   `lookup-cache.json` 复用既有 entry 结构存 `j:<key> -> {value, version, at}` 的通用 JSON 补全缓存。
4. **不迁移 Typert Remote API**（需要 TS 装饰器与代码生成产物），HTTP 路由靠同源校验加固。
5. **包名唯一**：`dsh-increasing-my-english`。改名必须同步四处：`package.json#name`、`cordis.patch.yml#name`、
   `client.js` 的 `PKG` 与 `window.__ModuleLoader__.load({ id })`（契约测试会守住）；桌面 profile 以 `link:` 安装本目录。
6. **跨项目共享库 = 一个工作区目录 + 全局开关**：开关在面板顶部工具栏（不是新视图），打开时把当前会话工作区写成共享根，
   之后所有项目以它为「有效根」。设置只存在用户目录的 `~/.dsh/english-practice.json`（`DSH_HOME` 优先，`version: 1`，
   `sharedRoot` 绝对路径或 null），**不接受工作区配置或客户端传入的任意路径**；关闭只把 `sharedRoot` 置 null，不删除/复制数据。

## 目录结构（目标态）

```
index.js            export name / inject / apply(ctx)：只做组装
host/config.js      默认配置、校验、合并
host/paths.js       工作区路径校验、安全删除、文件名分配、DomainError/fail 领域错误原语
host/json-store.js  原子写、损坏备份、串行写锁、vocab/cache 读写
host/text.js        实体解码、HTML/Markdown/TeX 清洗、段落切分、义项片段合并（collapseMeanings / mergeMeaningPair，被 vocab/senses 共用）
host/pdf.js         pdftotext -bbox 解析、行分组、PDF 渲染（poppler 预检）、PDF 页图读取（pdf.page）
host/transcript.js  文稿归一化、合并、列表、读取（transcripts.read）、导入、删除
host/asr.js         转写任务状态机、落盘、恢复、进程树取消
host/lookup.js      查词提示词、ds/bl 后端、结果归一化、缓存、整句翻译
host/vocab.js       词条规范化（唯一实现）、增删改查、原始 JSON 读取（vocab.read）、多义分析落盘（applyAnalysis）、Markdown 导出
host/senses.js      多义分析纯函数：语料切句/命中、上下文收集、提示词、模型结果归一化与义项合并、语料指纹
host/analysis.js    多义分析流水线 + 后台空闲调度（noteActivity / analyzeStale / tick / reset），注入 vocab/lookup/configLoader/resolveRoot
host/recall.js      背记：掌握度/复习间隔调度、每日轮次规划、进度读写（懒清理已删词条）
host/graph.js       图谱：文稿↔单词 / 单词↔单词关系图的纯构建（词形整词匹配、同句共现、同根同族、近义）与只读服务
host/env.js         环境自检（bl / poppler / 工作区）、唯一子进程 runner（StringDecoder、进程树 kill）
host/library.js     跨项目共享库：全局设置读写、有效根解析、状态/目录探测
host/api.js         action 分发表 + HTTP 网关（校验、限流、错误码、脱敏）、有效根组装
host/tools.js       两个 agent 工具的注册、schema、render
client.js           单文件浏览器 bundle（见下方分区）
locale/{zh,en}.json 插件页展示元数据（meta.title / meta.description），不是运行时 i18n
icon.svg            插件页图标
assets/             文档图片（npm 包内也收录，保证 README 在 npm 页面不裂图）
tests/              node --test（零依赖）
```

`client.js` 分区与依赖方向（编号小的不得引用编号大的）：

```
§0 常量 / PKG / ID
§1 运行时 i18n（zh / en 字典，经 ctx.locale.register）
§2 styles
§3 纯函数（时间、格式化、高亮、数学公式、选区清洗、背记答案判定、义项展示合并、图谱布局/筛选/搜索）
§4 api 网关（唯一 fetch/poll/abort 出口）
§5 纯组件（弹窗、生词卡、PDF 页、按钮）
§6 hooks（usePolling / useSelectionLookup / useTranscript / useGraphCanvas）
§7 视图（转写面板、文稿、PDF、生词本、背记、图谱、环境自检卡）
§8 ReaderPanel 组装（含顶部「跨项目」开关与共享库警告条）
§9 注册（locale / sidebarRightTabs / slots / 会话头按钮）
```

## 开发回路

- 改 Host：DSH 重启后生效（桌面版退出重开；CLI/`dsh web` 重启进程）。
- 改 Client：刷新页面即可（bundle 按包解析，内容变化后页面重新拉取）。
- 改 `package.json` 的 `dsh` 清单或 `cordis.patch.yml`：需要重启 DSH。
- 自检：`npm run check`（`node --check` 两个入口 + `node --test` 自动发现 `tests/*.test.mjs`；需要 Node 20+）。
- README 开头的精简提示词与 `AGENT_ONBOARDING.md` / `AGENT_ONBOARDING.zh.md` 是对外契约：工具名、动作、命令、默认目录必须与实现一致；改这些时同步更新 `README.md`、`README.zh.md`、`AGENT_ONBOARDING.md`、`AGENT_ONBOARDING.zh.md`。

## 冻结契约（Host ↔ Client ↔ 工具）

### HTTP

`POST /dsh-english/api`，请求头 `content-type: application/json` + `x-english-practice: 1`。
鉴权：`webServer.register` 显式声明 `auth: 'required'`（DSH 0.3 起 WebServer 路由默认即要求登录）。浏览器同源 fetch 自动携带 DSH 登录 Cookie；桌面端经 `dsh-app://app` 转发时由主进程注入 `dsh-desktop-session` Cookie。无 DSH 会话凭据的直连由 DSH 返回 401，认证服务不可用返回 503（两者都是非 JSON 的 HTTP 响应，客户端按 HTTP 状态码给出提示）。在通过 DSH 鉴权之后，插件网关仍逐项校验：仅回环地址 + `x-english-practice` 请求头 + 会话必须在线；请求带 `Origin` 时必须为本地来源（`127.0.0.1` / `localhost` / `::1`），不校验 `Host`。请求体上限 32MB（各 action 另有上限），网关超时默认 60s、`transcripts.import` 300s（覆盖 pdftoppm 180s + pdftotext 120s，客户端预算必须同步）、`vocab.analyze` 180s（单批多词 × 模型超时）、`graph.overview` 30s，限流 30 req/s（突发 60）。

请求：`{ action: string, sessionId: string, payload: object }`

成功：`200 { ok: true, value: any }`
失败：`{ ok: false, code: string, message: string, params?: object }`
状态码：400 `http/*`、403 `http/forbidden|http/origin`、404 `*/not-found`、409 `session/unavailable|library/busy`、
413 `*/too-large`、429 `http/rate-limited`、500 `internal|library/settings-failed`（对外只回脱敏文案）。

错误码（新增码必须实现方与消费方同时加）：

```
http/method http/forbidden http/origin http/bad-json http/too-large http/rate-limited internal
session/unavailable action/unknown config/invalid path/invalid path/outside-workspace
bl/missing bl/not-authenticated bl/failed
pdf/poppler-missing pdf/render-failed pdf/too-large
transcript/not-found transcript/invalid-name transcript/invalid-format transcript/empty
import/unsupported-format import/too-large import/empty
lookup/failed vocab/invalid-entry vocab/not-found job/not-found job/failed
analysis/disabled
recall/invalid recall/not-found
library/invalid library/unavailable library/busy library/settings-failed
```

客户端另用两个只用于本地化提示的 HTTP 状态兜底码：401 `http/unauthorized`、503 `http/unavailable`（由 DSH 鉴权层直接返回，不是插件 JSON 错误码）。

### actions

| action | payload | value |
|---|---|---|
| `transcripts.list` | `{}` | `[{file,title,audio,createdAt,durationMs,speakers[],segments,model,imported?,pdf?}]` |
| `transcripts.read` | `{file}` | `{text}`：原始文稿 JSON 文本；文件名继续走 `validateBaseFileName` |
| `vocab.read` | `{}` | `{text}` 或 `{text:null}`：原始 `vocab/vocabulary.json` 文本 |
| `pdf.page` | `{path}` | `{data}`：base64 PNG；只允许 `.dsh-english/pdfs/<uuid>/page-<n>.png` 且做工作区包含校验 |
| `transcripts.merge` | `{file}` | `{file,before,after,changed}` |
| `transcripts.import` | `{name, content?, contentBase64?}` | `{file,segments,pages}` |
| `transcripts.delete` | `{file}` | `{file,deleted}` |
| `recordings.list` | `{}` | `[{name,path}]` |
| `browse.list` | `{path}` | `{kind:'dir'|'file',dir,files:[{name,path}]}` |
| `models.list` | `{}` | `{models[],defaultModel,fallbackModel}` |
| `lookup` | `{kind:'word'|'sentence', text, sentence?}` | `{ok,kind,text,ipa?,meanings?,family?,etymology?,sentenceZh?,translation?,cached}`（失败 `{ok:false,message}`） |
| `vocab.add` | `{kind, word?, text?, ipa?, meanings?, sentence?, sentenceZh?, family?, etymology?, translation?, source?}` | `{duplicate,id,entry}` |
| `vocab.remove` | `{ids[]}` | `{removed}` |
| `vocab.enrich` | `{id}` | `{entry}` |
| `vocab.analyze`（新增） | `{id?, limit?}` | `{analyzed,updated,added,skipped,failed,remaining,entries[]}`：对比全部文稿补全多义；`id` 强制分析该词，缺省分析一批过期词；后台空闲时自动运行 |
| `recall.overview`（新增） | `{}` | 今日背记总览：`{date,config,summary,items[],words[],history[]}`（字段见 `host/recall.js`） |
| `recall.grade`（新增） | `{entryId, grade:'again'\|'hard'\|'good'\|'easy', mode?:'en-zh'\|'zh-en'}` | 与 `recall.overview` 相同形状（作答后的新总览）；同一轮同词重试覆盖当天 result |
| `recall.reset`（新增） | `{entryId?, all?}` | 与 `recall.overview` 相同形状（重置单个单词 / 全部进度后的新总览） |
| `graph.overview`（新增） | `{}` | 只读关系图：`{version,generatedAt,summary,nodes[],links[]}`（字段见 `host/graph.js`）；不写盘、不调模型；`appears`=文稿↔单词（`count` 为整词出现次数、`origin`/`sample`），`cooccur`=同句共现，`morph`=同根/同族，`sense`=共享中文义项片段 |
| `transcribe` | `{audio, speakers?, model?, language?}` | `{jobId,transcript}` |
| `job` | `{id}` | `{jobId,state:'queued'|'running'|'done'|'failed',transcript?,error?,warnings?,segments?,speakers?,durationMs?,heartbeatAt?}`；未知 id 直接 404 + `job/not-found` |
| `env.check`（新增） | `{}` | `{workspace:{root,writable,transcripts,vocab,recordings}, bl:{present,version?,authenticated?,message?}, pdf:{present,tool,message?}, library:{enabled,root,workspaceRoot,usingShared,settingsPath,exists,writable?,directories?,warnings[]}, warnings:string[]}` |
| `library.status` | `{}` | 与 `env.check#library` 相同（不 probe 时不带 `writable`/`directories`）；库缺失不报错 |
| `library.set` | `{enabled:boolean}` | 写后最新的 library 状态；启用时共享根 = 当前会话工作区；有活动转写任务时 409 `library/busy` |

### agent 工具

- `english_transcribe { audio, speakers?, model?, language? }` → `{ok,jobId,transcript,segments,speakers,durationMs,model,warnings,state,error?}`；
  `audio` 相对当前工作区或已开启的共享库，也可绝对路径；失败必须带可操作信息（bl 缺失/未登录时给安装或登录命令）。
- 工具注册只接受静态 `timeoutMs`：注册时取默认值（`asr.toolTimeoutMinutes` 默认 32 分钟），工作区配置载入后更新已注册定义对象上的 `timeoutMs`（宿主每次调用读取该定义）。
- `english_vocab { action: list|lookup|add|update|enrich|analyze|remove|export, ... }`（读取/写入当前工作区或已开启的共享库）；
  `analyze`（`id?`）：对比当前工作区全部文稿里该单词的用法，把其它义项（带 `example`/`source` 证据）追加进词条并写回，返回 `{analyzed,updated,added,skipped,failed,remaining,entries}`。
  `output.schema` 必须覆盖 render 实际读取的 `result/words/sentences/removed/updated/analyzed/added/skipped/failed/remaining/entries/total/pending/path/duplicate`。

### 配置 `.dsh-english/config.json`

不存在时用默认值；未知/过时键忽略并由 `env.check` 提示。**不得**再接受可执行路径：
`bl`、`pdftoppm`、`pdftotext` 只能通过环境变量 `DSH_ENGLISH_BL` / `DSH_ENGLISH_PDFTOPPM` / `DSH_ENGLISH_PDFTOTEXT` 覆盖（绝对路径或纯命令名）。

```json
{
  "asr": { "model": "qwen-audio-3.1-asr-flash-filetrans", "fallbackModel": "fun-asr", "language": "en", "maxJobMinutes": 30, "pollIntervalSeconds": 2, "mergeGapMs": 4000, "toolTimeoutMinutes": 32 },
  "lookup": { "backend": "ds", "provider": null, "model": null, "timeoutMs": 20000 },
  "import": { "maxPdfPages": 120, "dpi": 100 },
  "dirs": { "recordings": "recordings", "transcripts": "transcripts" },
  "recall": { "newPerDay": 10, "dailyLimit": 30, "mode": "mix" },
  "analysis": { "enabled": true, "idleMinutes": 3, "batchWords": 2, "maxContexts": 6, "maxContextChars": 240, "timeoutMs": 30000, "retryMinutes": 10 }
}
```

`recall` 校验：`newPerDay` 整数 0–100（`0` = 只复习到期词）、`dailyLimit` 整数 1–200、`mode` 只能是 `mix` / `en-zh` / `zh-en`，非法值回退默认并给出 warning。`mode` 只是面板首次使用的默认值，用户在面板里切换后记在浏览器本地。

`analysis` 校验：`enabled` 布尔；`idleMinutes` 0.5–120（无插件请求多久后视为空闲）；`batchWords` 整数 1–20（每批最多几个词）；`maxContexts` 整数 1–12、`maxContextChars` 整数 60–1000（提示词里的上下文条数/长度）；`timeoutMs` 整数 5000–120000（单次模型调用超时）；`retryMinutes` 整数 1–1440（失败后多久重试）。非法值回退默认并给出 warning。

### 后台多义分析（行为契约）

- 有效根 = 共享库目录（开关打开时）或当前会话工作区；活动按 `noteActivity(workspaceRoot, effectiveRoot)` 记到有效根，同时追踪 workspaceRoot。最近 `analysis.idleMinutes` 内无活动才算空闲；面板隐藏（`document.hidden`）或无请求即视为“未在使用插件”。
- 后台每 `15s` tick 一次：通过 `ctx.get('agents').list()` + `ctx.get('workingDirectory').get(session)` 枚举在线会话工作区，外加插件调用追踪过的 workspaceRoot；每个 workspaceRoot 经注入的 `resolveRoot` 映射到有效根并按有效根去重，再加载有效根的配置；共享库切换时 `analysis.reset()` 清空调度状态。只处理含 `vocab/vocabulary.json` 或 `.dsh-english/` 的目录（stub/headless 环境下 `get('agents')` 缺失则退化为仅追踪根）。
- 每轮最多处理一个工作区的一批（`analysis.batchWords`），批间有 20s 间隔；没有剩余过期词后 10 分钟内不再重扫。`analysis.enabled=false` 或 `lookup.backend=off` 时不跑。
- 过期判定：无 `entry.analysis`、`version` 不符、`fingerprint`（语料 + 词/词形 + 原始例句）变化；`failed` 需超过 `retryMinutes` 才重试。上下文 < 2 条时只写 `skipped`，不调用模型。
- 只追加/补证据，不覆盖已有 `zh`；最多保留 8 条释义；单条失败写 `failed` 后继续下一条，不抛出到网关。插件卸载或 agent 工具 AbortSignal 取消不会写成失败；HTTP 网关目前不向 handler 传递取消信号。
- **义项合并（展示与写入共用一条规则）**：把 `zh` 按 `；;，,、/` 切成片段；两条义项的片段集合互相覆盖（相等，或一条被另一条按整片段/子串包含）时视为同一条释义，保留更完整的写法并把缺失的 `example`/`source` 回填，绝不覆盖已有 `zh`。跨词性只在片段集合「严格包含」时合并（`v. 介入；干预；调停` 会吸收 `n. 干预；介入`），片段集合相等时保留两条（`n. 增加` / `v. 增加`）。实现只有一份：`host/text.js` 的 `collapseMeanings` / `mergeMeaningPair`，被 `normalizeMeanings`（写入）、`mergeSenses`（多义分析写入）、`vocabularyMarkdown`（导出）、`vocab.list`（工具返回）使用；`client.js` §3 有同规则的展示副本（词卡 / 背记卡 / 图谱详情 / 查词浮窗），只为折叠历史数据，不写盘。

## 测试

- 只使用 `node:test` + `node:assert/strict`，不引入依赖。
- 纯逻辑（text/pdf/transcript/vocab/json-store/paths/config/asr 状态机/recall 掌握度调度/senses 多义合并/analysis 空闲调度/graph 关系构建与截断）必须有单测。
- 图谱的上限与语义（MAX_WORDS / MAX_DOCUMENTS / MAX_SCAN_CHARS / MAX_APPEARS_PER_WORD / MAX_COOCCUR_PER_WORD、整词匹配、同句共现、同根停用词缀、近义片段）由 `tests/graph.test.mjs` 锁死；契约测试额外要求 `REQUIRED_GRAPH_KEYS`。
- 义项合并规则由 `tests/text.test.mjs`（collapseMeanings / mergeMeaningPair）、`tests/vocab.test.mjs`（normalizeMeanings 写入折叠）与 `tests/senses.test.mjs`（mergeSenses 折叠与幂等）锁死；客户端展示副本必须保持同样的规则（改规则时三处一起改：host/text.js、client.js §3、对应测试）。
- 跨项目共享库：`tests/library.test.mjs` 锁设置读写、损坏/非法值回退、缺失根与写入失败；`tests/library-integration.test.mjs` 锁 A/B 有效根、读取/写入、关闭回退、缺库错误与 `library/busy`；`tests/analysis.test.mjs` 锁有效根去重与 `reset()`。
- 契约测试：`client.js` 里出现的 action 名集合与 `host/api.js` 分发表一致；`client.js` 的 loader id 与 `package.json#name` 一致；`client.js` 的 zh / en 两套 i18n 字典必须完全等键，并包含 `REQUIRED_LIBRARY_KEYS`；发布元数据（`package.json`、`whalepicks.json`、CHANGELOG 当前版本区段）一致。

## 发布流程（维护者）

1. `npm run check` 全绿。
2. 统一版本：`package.json#version`、`whalepicks.json#version`、CHANGELOG（把 `[Unreleased]` 切成 `[X.Y.Z] - YYYY-MM-DD` 并更新 compare/tag 链接）；改名时同步 package.json、cordis.patch.yml、client.js 的 PKG 与 loader id、locale meta；`git commit`。
3. `git tag -a vX.Y.Z` → push → GitHub Release（附 `npm pack` 产物）。
4. `npm login` 后 `npm publish`；npm 页面会同步显示 README（`assets/` 已随包发布）。
5. 桌面 profile 由 Electron 独占：换名/换源走插件页（移除 → 添加），不要手工改 manifest，除非已备份。

## 非目标

- 不引入构建步骤、TypeScript、打包器或运行时依赖。
- 不改数据格式。
- 不把 HTTP 接口改成 Typert Remote。
- 不复制/移动共享库数据，不合并多个项目已有的文稿或生词本，不支持每个项目一个库或多个库并存。
- 不收集任何遥测。
