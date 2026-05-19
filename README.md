# VidCraftAI

VidCraftAI 是一个面向专业视频创作的 AI 制片桌面应用。项目目标不是只做传统剪辑器，而是覆盖从创意策划、脚本、分镜、视频生成、素材管理、时间线剪辑、审核协作到导出交付的完整视频生产生命周期。

当前实现已经从基础脚本/分镜链路升级为系列短剧创作工作台：具备 Electron 桌面壳、React 工作台、SQLite 本地数据层、AI 厂商配置、健康检查、世界观 Bible、角色库、角色参考图生成与锁定、单集规划、脚本连续性备注、脚本流式生成、脚本版本控制和三方合并、分镜流式生成、角色绑定分镜、视频任务提交与轮询、生成视频下载入库、视频候选确认入时间线、本地素材导入、拖拽式基础时间线、审核评论流转、协作事件账本、Remotion composition 映射和 FFmpeg 多轨基础导出。

## 核心原则

- **运行时数据约束**：运行时不展示假项目、假素材、假模型、假视频任务或假 AI 响应。
- **空状态**：没有项目、没有 API Key、没有素材、没有任务时，只展示空状态和配置入口。
- **本地优先**：项目数据保存在本地 SQLite，大文件保存在项目目录；云同步只作为后续扩展边界。
- **AI 可配置**：AI 厂商、Base URL、API Key、模型 ID、能力类型都由设置页配置。
- **修改可追溯**：世界观、角色、单集规划、脚本和分镜的手动或 AI 修改都会写入版本记录。
- **角色一致性优先**：角色参考图可以由 AI 生成或手动上传；角色锁定后，含人脸且要求一致性的镜头必须引用锁定角色版本和参考图。
- **确认后推进**：世界观、单集规划、脚本等关键节点支持版本确认，后续生成优先读取已确认内容。
- **失败可追踪**：AI 调用、视频生成、素材导入、导出任务失败时记录错误，不吞错、不伪装成功。

## 技术栈

- 桌面运行时：Electron
- 前端：React + TypeScript + Vite
- 主进程构建：electron-vite
- 本地数据库：SQLite，使用 `better-sqlite3`
- 图标：lucide-react
- 测试：Vitest
- 渲染导出：FFmpeg concat / filter_complex 基础导出，Remotion composition 映射

## 项目结构

```text
.
├── electron/                  # Electron 主进程、数据库、AI、媒体服务
│   ├── ai.ts                  # AI provider 调用、健康检查、脚本/分镜/视频任务
│   ├── crypto.ts              # API Key 加密/解密
│   ├── db.ts                  # SQLite 打开与迁移
│   ├── main.ts                # Electron 窗口与 IPC 注册
│   ├── media.ts               # 本地素材导入、FFmpeg 基础导出
│   ├── preload.ts             # 安全 IPC 桥
│   └── repository.ts          # 数据仓储层
├── shared/
│   ├── ipc.ts                 # IPC channel 常量
│   ├── providerCatalog.ts     # 厂商直达入口、默认 Base URL 和费用说明
│   └── types.ts               # 前后端共享类型
├── src/
│   ├── main.tsx               # React 工作台
│   ├── remotion/              # Remotion 时间线 composition
│   ├── styles.css             # UI 样式
│   └── vite-env.d.ts          # Renderer 类型扩展
├── tests/                     # 运行时数据、provider、媒体、UI 状态测试
├── package.json
├── electron.vite.config.ts
├── vite.config.ts
└── tsconfig.json
```

## 项目架构总览

VidCraftAI 当前采用 Electron 本地优先架构。Renderer 负责交互和状态展示，主进程负责数据库、文件系统、AI 请求、素材导入和导出任务。共享类型和 IPC channel 是前后端契约边界，所有会触达系统能力的操作都必须经由 preload 暴露的安全 API。

```mermaid
flowchart TB
  user["创作者 / 审核者"]
  renderer["Renderer: React 工作台\nsrc/main.tsx\nsrc/styles.css"]
  preload["Preload 安全桥\nelectron/preload.ts"]
  ipc["IPC Channel 契约\nshared/ipc.ts"]
  main["Electron 主进程\nelectron/main.ts"]
  repo["Repository 数据仓储\nelectron/repository.ts"]
  db["SQLite 本地数据库\nbetter-sqlite3"]
  ai["AI Service\nelectron/ai.ts"]
  media["Media Service\nelectron/media.ts"]
  crypto["safeStorage 加密\nelectron/crypto.ts"]
  types["共享类型\nshared/types.ts"]
  catalog["Provider Catalog\nshared/providerCatalog.ts"]
  fs["项目目录\nassets / exports / logs"]
  providers["外部 AI 厂商\nOpenAI-compatible / Runway / fal / 国内厂商 / local / custom"]
  ffmpeg["FFmpeg\nconcat / filter_complex"]
  remotion["Remotion Composition\nsrc/remotion/TimelineComposition.tsx"]

  user --> renderer
  renderer --> preload
  preload --> ipc
  ipc --> main
  main --> repo
  repo --> db
  main --> ai
  main --> media
  main --> crypto
  ai --> providers
  ai --> repo
  ai --> fs
  media --> fs
  media --> ffmpeg
  renderer -. 类型约束 .-> types
  main -. 类型约束 .-> types
  ai --> catalog
  renderer -. 时间线映射 .-> remotion
```

### 分层职责

| 层级 | 主要文件 | 职责 |
| --- | --- | --- |
| UI 工作台 | `src/main.tsx`、`src/styles.css` | 左侧创作导航、左下角全局设置、世界观、角色库、单集规划、脚本、分镜、时间线、审核、同步配置。 |
| 安全桥 | `electron/preload.ts`、`shared/ipc.ts` | 暴露白名单 IPC API，隔离 Renderer 和系统能力。 |
| 主进程编排 | `electron/main.ts` | 注册 IPC、创建窗口、连接 Repository、AIService、MediaService、SyncService。 |
| 数据仓储 | `electron/repository.ts`、`electron/db.ts` | SQLite 迁移、CRUD、版本记录、三方合并、协作事件、时间线编辑、导出任务状态。 |
| AI 能力层 | `electron/ai.ts`、`shared/providerCatalog.ts` | Provider 健康检查、模型同步、文本/图片/视频任务调用、角色参考图和视频结果下载入库。 |
| 媒体导出层 | `electron/media.ts`、`src/remotion/` | 本地素材导入、素材哈希、FFmpeg concat/filter_complex 导出、Remotion composition 映射。 |
| 共享契约 | `shared/types.ts` | 前后端共享的数据结构、输入类型、状态枚举和 `VidCraftApi` 接口。 |
| 测试 | `tests/` | 运行时约束、仓储、媒体导出、同步协作、UI 状态和 provider 行为测试。 |

### 数据关系图

```mermaid
erDiagram
  projects ||--o{ production_briefs : has
  projects ||--o{ series_bibles : has
  series_bibles ||--o{ series_bible_versions : versions
  projects ||--o{ character_profiles : has
  character_profiles ||--o{ character_versions : versions
  projects ||--o{ episodes : has
  episodes ||--o{ episode_versions : versions
  projects ||--o{ continuity_ledgers : has
  continuity_ledgers ||--o{ continuity_ledger_versions : versions
  projects ||--o{ scripts : has
  scripts ||--o{ script_versions : versions
  scripts ||--o{ storyboard_scenes : produces
  storyboard_scenes ||--o{ storyboard_scene_versions : versions
  storyboard_scenes ||--o{ video_generation_jobs : creates
  projects ||--o{ assets : stores
  projects ||--o{ timelines : has
  timelines ||--o{ export_jobs : exports
  projects ||--o{ review_comments : reviews
  projects ||--o{ collaboration_members : members
  projects ||--o{ collaboration_events : event_log
  projects ||--o{ ai_providers : configures
  ai_providers ||--o{ ai_models : models
```

### 核心数据流图

```mermaid
flowchart LR
  brief["创意简报"] --> bible["世界观 Bible"]
  bible --> characters["角色库与参考图"]
  characters --> episodes["单集规划"]
  episodes --> script["脚本生成 / 修改 / 三方合并"]
  script --> scriptVersions["script_versions"]
  script --> storyboard["分镜生成 / 编辑 / 恢复"]
  storyboard --> sceneVersions["storyboard_scene_versions"]
  storyboard --> videoJobs["视频生成任务"]
  videoJobs --> generatedAssets["生成视频下载入库"]
  localAssets["本地素材导入"] --> assets["assets 素材库"]
  generatedAssets --> assets
  assets --> timeline["时间线编辑\n视频 / 音频 / 字幕 / 图片"]
  timeline --> comments["审核评论"]
  comments --> events["collaboration_events"]
  timeline --> exportJob["导出任务"]
  exportJob --> ffmpegPath{"时间线内容"}
  ffmpegPath -->|"纯视频"| concat["FFmpeg concat"]
  ffmpegPath -->|"音频 / 字幕 / 转场标记"| filter["FFmpeg filter_complex"]
  concat --> output["exports/final.mp4"]
  filter --> output
  timeline -. 映射 .-> remotionComp["Remotion TimelineComposition"]
```

## 架构设计

### 桌面层

Electron 主进程负责：

- 创建桌面窗口。
- 访问系统文件选择器。
- 管理本地 SQLite 数据库。
- 通过 `safeStorage` 加密保存 API Key。
- 执行素材导入、FFmpeg 导出、AI 远程调用等需要系统能力的任务。

Renderer 进程不能直接访问文件系统和数据库，只能通过 `preload.ts` 暴露的安全 IPC API 调用主进程能力。

### 数据层

项目数据保存在本地 SQLite。当前核心表包括：

- `projects`：项目元数据、根目录、画幅、帧率、目标平台。
- `production_briefs`：创意简报。
- `series_bibles`：系列世界观 Bible 当前态。
- `series_bible_versions`：世界观版本快照。
- `character_profiles`：角色档案当前态。
- `character_versions`：角色版本快照，包含参考图版本。
- `episodes`：单集规划当前态。
- `episode_versions`：单集规划版本快照。
- `continuity_ledgers`：兼容历史项目的连续性账本当前态，当前主流程以脚本文档中的连续性备注为准。
- `continuity_ledger_versions`：兼容历史项目的连续性账本版本快照。
- `scripts`：脚本文档。
- `script_versions`：脚本完整版本快照，记录来源、修改说明和使用的 AI 模型。
- `storyboard_scenes`：分镜镜头。
- `storyboard_scene_versions`：分镜镜头完整版本快照，记录生成和手动修改来源。
- `assets`：素材路径、哈希、类型、来源、元数据。
- `ai_providers`：AI 厂商配置。
- `ai_models`：模型配置和能力类型。
- `video_generation_jobs`：视频生成任务。
- `timelines`：时间线轨道和渲染配置。
- `review_comments`：审核评论。
- `project_sync_configs`：项目级云同步配置和最近一次同步结果。
- `collaboration_members`：项目协作者、角色和成员状态。
- `collaboration_events`：本地协作事件账本，后续可用于云端增量同步。
- `export_jobs`：导出任务和错误日志。

大文件不进入数据库。素材文件以路径引用，并记录 SHA-256 哈希和文件元数据。

### AI Provider 层

AI 能力按统一类型拆分：

- `text`
- `image`
- `video`
- `speech`
- `music`
- `transcription`
- `visionAnalysis`

当前支持的厂商类型：

- 国际厂商：`openai`、`replicate`、`fal`、`runway`
- 国内厂商：`kling`、`jimeng`、`tongyi`、`hunyuan`、`zhipu`、`deepseek`、`volcengine`
- 扩展厂商：`local`、`custom`

每个厂商类型都有一份可编辑元数据：

- 官网直达地址
- 控制台直达地址
- 价格/计费直达地址
- 默认 Base URL
- 费用说明

这些信息来自 `shared/providerCatalog.ts`，保存厂商配置时会写入 `ai_providers` 表。应用只保存入口和说明，不伪造余额、消费记录或账单流水；费用必须以厂商控制台和价格页为准。

国内厂商当前采用 HTTP 边界，不做假响应：

- 健康检查：`{baseUrl}/models`
- 文本生成：`{baseUrl}/chat/completions`
- 图片生成：`{baseUrl}/images/generations`
- 视频任务创建：`{baseUrl}/video/jobs`
- 视频任务轮询：`{baseUrl}/video/jobs/{remoteJobId}`

这意味着不同厂商只要提供 OpenAI 兼容文本接口或约定的视频任务接口，就可以通过设置页配置接入。若厂商 API 与该边界不同，需要新增对应 adapter，而不是在 UI 层硬编码。

图片生成结果支持解析 `b64_json` 或图片 URL。AI 生成的角色参考图会写入项目目录 `assets/characters/`，并登记到 `assets` 表。视频轮询成功后，如果远端响应包含可下载的视频 URL，系统会下载到 `assets/generated-videos/`，写入 `assets` 表，并回填 `video_generation_jobs.outputAssetId`。

### 媒体与导出层

`electron/media.ts` 当前实现：

- 从系统文件选择器获取文件路径。
- 读取文件 stat。
- 计算 SHA-256。
- 推断素材类型：视频、图片、音频、字幕或文档。
- 写入 `assets` 表。
- 创建导出任务。
- 检查 FFmpeg 是否可用。
- 读取主时间线视频轨。
- 按 clip 起始时间生成 FFmpeg concat 列表。
- 支持读取视频片段的入点、出点和时长信息。
- 时间线包含音频、字幕或转场标记时，切换到 FFmpeg `filter_complex` 重新编码路径。
- 支持基础视频拼接、音频延迟混音和字幕文件烧录。
- 调用 FFmpeg 输出视频文件。
- FFmpeg 缺失时将导出任务持久化为 `failed`，并记录错误。

当前导出已经可以把主视频轨中的视频素材按时间线顺序拼接输出，并读取片段入点、出点和时长信息。时间线包含音频、字幕或转场标记时，会走 `filter_complex` 重新编码路径，完成基础多轨视频拼接、音频延迟混音和字幕文件烧录。Remotion 层提供 `TimelineComposition`，用于把时间线 clip 映射成 Remotion `Sequence` / `Video` / `Audio` / `Img` / 字幕组件。后续还需要把 Remotion renderer 接入 Electron 主进程，生成中间视频或最终视频。

## 完整工作流

```mermaid
flowchart TD
  start["新项目 tab 创建或导入项目"] --> provider["配置 AI 厂商和模型"]
  provider --> bible["维护世界观 Bible"]
  bible --> character["维护角色库"]
  character --> reference{"角色参考图来源"}
  reference -->|"AI 生成"| aiImage["调用 image 模型生成参考图"]
  reference -->|"手动上传"| uploadRef["导入本地参考图"]
  aiImage --> lock["锁定角色身份"]
  uploadRef --> lock
  lock --> episode["维护单集规划"]
  episode --> script["生成脚本和连续性备注"]
  script --> scriptReview{"脚本是否需要修改"}
  scriptReview -->|"手动修改"| scriptManual["保存 manual 版本"]
  scriptReview -->|"AI 修改"| scriptAI["保存 ai_revision 版本"]
  scriptReview -->|"版本冲突"| scriptMerge["三方合并为 merge 版本"]
  scriptReview -->|"确认"| scriptConfirm["确认脚本版本"]
  scriptManual --> scriptConfirm
  scriptAI --> scriptConfirm
  scriptMerge --> scriptConfirm
  scriptConfirm --> storyboard["生成分镜"]
  storyboard --> sceneEdit["编辑分镜和角色绑定"]
  sceneEdit --> faceCheck{"含人脸且要求一致性"}
  faceCheck -->|"是"| lockedCheck{"角色已锁定参考图"}
  faceCheck -->|"否"| createVideo["创建视频生成任务"]
  lockedCheck -->|"否"| lock
  lockedCheck -->|"是"| createVideo
  createVideo --> poll["轮询远程视频结果"]
  poll --> videoOk{"生成成功且有视频 URL"}
  videoOk -->|"否"| errorLog["记录失败原因"]
  videoOk -->|"是"| download["下载视频并写入 assets"]
  download --> candidate["确认候选进入时间线"]
  candidate --> importAssets["导入本地素材"]
  importAssets --> editTimeline["时间线编辑\n拖拽 / 裁切 / 音量 / 转场标记 / 预览"]
  editTimeline --> review["审核评论创建 / 定位 / 解决"]
  review --> export["创建导出任务"]
  export --> render{"渲染路径"}
  render -->|"纯视频"| concat["FFmpeg concat"]
  render -->|"音频 / 字幕 / 转场标记"| filter["FFmpeg filter_complex"]
  concat --> done["导出交付"]
  filter --> done
```

### 1. 创建项目

用户在左侧第一个 `新项目` tab 中选择父级目录，输入项目名称、画幅、帧率和目标平台。

创建后会生成本地项目目录：

```text
项目目录/
├── assets/
├── exports/
└── logs/
```

同时在 SQLite 中创建项目记录和默认主时间线。

也可以在 `新项目` tab 中导入已有项目目录。导入只登记本地项目根目录，并补齐 `assets`、`exports`、`logs` 子目录和默认主时间线；不会扫描目录生成素材记录，也不会伪造脚本、分镜或任务。

`新项目` tab 支持选填“引入剧本”。选择 `.txt`、`.md`、`.fountain` 等可读取文本剧本，并选择一个 `text` 模型后，创建或导入项目会自动解析剧本，生成世界观 Bible、角色库、单集规划和脚本初稿。

`项目总览` tab 不再承载新建或导入表单，只展示当前选中项目的回填信息和工作区统计。项目总览也提供“引入剧本到当前项目”，用于在项目已存在后再次解析新的剧本文本并写入当前项目。所有剧本解析结果仍然只是草稿资产，用户可以继续在世界观、角色库、单集规划和策划脚本中手动修改或用 AI 修改后再确认版本。

左侧项目列表支持右键操作：

- 置顶或取消置顶项目，置顶项目会优先显示。
- 删除项目，只移除本地数据库项目记录，保留项目目录。
- 删除并清空文件，移除项目记录并递归删除该项目根目录，执行前会二次确认。

### 2. 配置 AI 厂商

在左下角“设置”菜单的“AI 设置”tab 中配置：

- 厂商类型
- Base URL
- 官网、控制台、价格/计费直达地址
- 费用说明
- API Key
- 模型列表通过厂商接口或专用 adapter 同步，不让用户手动选择能力标签

连通性测试会发起 HTTP 请求。没有 Key、Base URL 错误、网络失败或厂商返回错误都会显示失败信息。

模型同步规则：

- OpenAI、DeepSeek、智谱、通义、腾讯混元、火山方舟、本地兼容服务和自定义兼容厂商使用 OpenAI-compatible `/models` 接口。
- Replicate 使用官方 `/models` 接口。
- Runway、fal.ai、可灵等没有稳定通用模型列表或列表接口不兼容的厂商，使用应用内厂商 adapter 写入常用模型。
- 通义、腾讯混元、智谱、火山方舟等兼容厂商优先请求 `/models`；如果厂商还有 `/models` 不稳定返回的生成模型，会把接口结果与应用内 adapter 合并。
- DeepSeek 内置补充 `deepseek-v4-flash`、`deepseek-v4-pro` 文本模型，并保留 `deepseek-chat`、`deepseek-reasoner` 兼容名，便于 `/models` 不可用时仍能配置剧本解析和脚本生成链路。
- 智谱会内置补充 `glm-image`、`cogview-4`、`cogview-4-250304`、`cogview-3-flash`、`cogvideox-3`、`cogvideox-flash` 等图片和视频生成模型，避免 `/models` 只返回文本模型时创作链路缺少 image/video 能力。
- 同步后的模型会自动推断 `text`、`video`、`image`、`speech`、`transcription` 等能力；脚本页默认选择可用 `text` 模型，视频页默认选择可用 `video` 模型。

### 3. 维护世界观 Bible

世界观页用于维护系列级创作约束，包括：

- 标题
- 一句话设定
- 类型
- 世界规则
- 视觉风格
- 叙事语气
- 限制与禁忌

用户可以手动编辑，也可以选择 `text` 模型进行 AI 修改。每次保存都会写入 `series_bible_versions`。用户确认某个版本后，后续脚本生成会读取已确认世界观。

### 4. 维护角色库与角色参考图

角色库用于维护角色档案，包括：

- 名称、类型、年龄、性别、身份
- 外貌、服装、性格、说话方式
- 目标、行为习惯、人物关系
- 正向提示词、负向提示词

角色支持三类操作：

- 手动编辑角色档案。
- 使用 `text` 模型 AI 修改角色档案。
- 使用 `image` 模型 AI 生成角色参考图，或手动上传本地图片作为参考图。

角色参考图生成成功后会自动写入素材库并绑定到角色。用户点击“锁定身份”后，角色进入 `locked` 状态。后续含人脸且要求一致性的镜头必须绑定已锁定角色，否则不能创建视频生成任务。

如果替换参考图，角色会回到草稿状态，需要重新锁定。历史视频任务仍保留当时使用的角色版本和参考图记录。

### 5. 单集规划

单集规划页用于维护多集短剧结构。每集包含：

- 集数和标题
- 本集目标
- 承接前情
- 登场角色
- 新增角色说明
- 关键事件
- 冲突点
- 结尾状态
- 后续影响

单集规划支持手动编辑、AI 修改和版本确认。脚本生成时可以绑定某一集，AI 会读取该集规划、世界观和角色库，并在脚本文档中沉淀角色、道具、地点和线索的连续性备注。

### 6. 生成策划与脚本

用户输入主题、受众、时长、平台、风格和约束。

系统使用已配置的 `text` 模型流式生成脚本，生成过程会在脚本页实时输出。完成后结果写入 `scripts` 表，并同步写入 `script_versions` 第 1 版。没有文本模型时不允许生成，也不会返回示例脚本。

脚本生成上下文包括：

- 已确认世界观
- 角色库
- 绑定单集规划
- 用户输入的创作简报

脚本文档以 Markdown 字符串保存，并在工作台中通过受限 Markdown 阅读器展示：

- 支持标题、段落、列表、引用和代码块。
- 不直接把 AI 输出当 HTML 注入，避免脚本文档带来渲染安全风险。
- 生成中断或厂商不支持流式时，会降级为一次性写入可读内容。

脚本支持两类修改：

- 手动修改：在编辑模式中修改标题和 Markdown 正文，保存后生成新的 `manual` 版本。
- AI 修改：输入修改要求并选择文本模型，AI 输出完整新版脚本，保存后生成新的 `ai_revision` 版本。

版本历史可查看每次修改来源、时间、说明和与当前脚本的基础差异，也可以恢复旧版本。恢复旧版本不会覆盖历史，而是追加新的 `restore` 版本。

脚本支持三方合并。用户选择 base、local、remote 三个版本后，系统会按标题和正文行生成合并预览；单边修改会自动合并，双边同时修改同一行会写入 `<<<<<<< LOCAL` / `=======` / `>>>>>>> REMOTE` 冲突标记。用户处理冲突后可以应用为新的 `merge` 版本。

脚本版本可以被确认。分镜生成只允许基于已确认脚本，避免临时草稿被误带入后续视频生成链路。

### 7. 生成分镜

系统基于已确认脚本调用 `text` 模型，并把脚本正文中的连续性备注作为分镜拆解约束，要求返回 JSON 分镜数组。生成过程会通过流式事件把模型输出实时展示出来，完整 JSON 校验通过后才写入数据库。

每个分镜包含：

- 镜头编号
- 标题
- 画面描述
- 景别
- 运镜
- 时长
- 视频生成 prompt
- 音频 prompt
- 绑定角色 ID
- 是否包含角色人脸
- 是否要求角色一致性

分镜写入 `storyboard_scenes` 表，并为每个镜头写入 `storyboard_scene_versions` 初版。每个分镜都可以手动编辑标题、描述、景别、运镜、时长、视频提示词和音频提示词；保存后会追加新的 `manual` 版本，并写入协作事件账本。

分镜卡片可以展开版本历史，查看历史版本与当前分镜在标题、描述、景别、运镜、时长、视频提示词、音频提示词和角色绑定上的差异。用户可以恢复某个旧版本，恢复不会覆盖历史，而是追加新的 `restore` 版本。

编辑分镜时可以手动绑定角色、标记是否包含人脸、是否需要角色一致性。创建视频任务前会校验：

- 含人脸且要求一致性的镜头必须绑定至少一个角色。
- 绑定角色必须已锁定参考图。
- 使用的视频模型必须声明支持参考图：模型默认参数中设置 `supportsReferenceImages=true`。

### 8. 创建视频生成任务

用户选择已配置的 `video` 模型，对单个分镜创建视频生成任务。

系统会：

- 读取分镜 prompt。
- 创建 `video_generation_jobs` 记录。
- 调用远程视频 API。
- 保存远程任务 ID。
- 轮询时读取远程状态。
- 远端成功且返回视频 URL 时，下载视频文件并写入素材库。

创建视频任务时，分镜卡片会显示提交中动效；该动效只表示本地正在提交或等待远端响应，不伪造远端百分比。缺少 API Key、Base URL、模型配置或远程任务 ID 时会失败并记录错误。

### 10. 导入素材

用户在时间线页选择本地素材文件。

系统会读取文件，写入：

- 绝对路径
- 文件类型
- SHA-256
- 文件大小
- 创建和修改时间
- 导入时间

不会复制或生成假素材。

### 11. 时间线与审核

时间线页展示落库数据：

- 素材数量
- 视频任务数量
- 已完成任务数量
- 时间线数量
- 审核评论数量
- 导出任务数量

时间线页可以对视频任务执行：

- 轮询视频任务结果。
- 在成功且已下载输出素材后，确认视频候选进入主时间线。
- 从素材库把视频、音频、字幕或图片素材加入对应时间线轨道。
- 调整片段标题、起点、时长、入点、出点、音量和转场标记。
- 拖拽片段改变起点。
- 选中片段后预览视频、音频或图片；音频片段显示轻量波形条。
- 删除时间线片段。

确认候选会把输出素材追加到 `timelines.tracksJson` 的主视频轨中，不会生成假 clip。素材手动加入时间线、片段裁切、排序和删除都会写回 `timelines.tracksJson`，并记录 `timelineUpdated` 协作事件。

审核评论支持在时间线页创建、定位和解决。评论会记录作者、正文、定位信息和状态；定位操作会写入协作事件，方便后续云同步或多人协作层消费。

### 12. 云同步与多人协作

左下角“设置”菜单的“协作同步”tab 提供项目级同步配置、协作者目录和协作事件账本。

当前阶段遵循本地优先策略：

- 没有同步端点时，不展示“已云端同步”状态。
- 添加成员、导入素材、时间线编辑、创建导出任务、审核评论创建、审核评论定位和审核评论解决等协作行为会先写入本地事件账本。
- 脚本生成、手动修改、AI 修改和版本恢复会写入版本表，并同步记录脚本协作事件。
- 分镜手动修改和版本恢复会写入版本表，并同步记录分镜协作事件。
- 配置同步端点并启用后，用户可以手动发起同步请求。
- 同步请求失败会记录 `failed` 状态和错误信息；只有远端端点成功返回时才记录 `ok`。

审核评论状态流转已开放基础 UI，并使用以下数据结构：

- 评论作者：`authorMemberId`
- 时间线或文档定位：`locatorJson`
- 解决人和解决时间：`resolvedByMemberId`、`resolvedAt`
- 协作事件目标：`reviewComment`

### 13. 创建导出任务

用户选择保存路径后，系统创建导出任务，并尝试执行基础 FFmpeg 导出。

当前阶段会先检测 FFmpeg，并读取主时间线的视频轨：

- FFmpeg 可用且时间线中存在视频素材：按 clip 起始时间拼接导出到用户选择的路径。
- 视频片段设置了入点和出点时，concat 列表会写入 `inpoint` / `outpoint`。
- FFmpeg 不可用：任务落库为 `failed`，记录错误。
- 时间线为空、clip 缺少素材或素材文件缺失：任务落库为 `failed`，记录错误。

当前导出策略：

- 纯视频轨：使用 concat demuxer 和 `-c copy` 快速输出。
- 包含音频轨、字幕轨或转场标记：使用 `filter_complex` 重新编码，当前支持视频 concat、音频 `adelay` + `amix`、字幕文件 `subtitles` 烧录。

后续阶段应补齐 Remotion renderer、转场视觉效果、字幕文本轨、音频 ducking、音频波形分析和更完整的编码参数管理。

## 开发运行

安装依赖：

```bash
npm install
```

开发模式：

```bash
npm run dev
```

类型检查：

```bash
npm run typecheck
```

测试：

```bash
npm test
```

构建：

```bash
npm run build
```

## better-sqlite3 ABI 注意事项

`better-sqlite3` 是原生模块。Node 测试环境和 Electron 运行环境使用的 ABI 可能不同。

如果要跑 Node/Vitest 测试：

```bash
npm test
```

如果要启动 Electron 桌面应用：

```bash
npm run dev
```

项目脚本会在 `npm test` 前执行 `npm rebuild better-sqlite3`，在 `npm run dev` 和 `npm run build` 前执行 `electron-rebuild -f -w better-sqlite3`。如果手动切换过运行环境后仍出现 `NODE_MODULE_VERSION` 不匹配，可以单独执行：

```bash
npm run rebuild:node
npm run rebuild:electron
```

## 测试覆盖

当前测试覆盖：

- 初始空状态。
- 视频模型必须来自 provider 配置。
- 国内厂商类型扩展。
- 国内厂商缺少 Key/Base URL 时失败且不发起匿名请求。
- 图片模型生成角色参考图后写入文件并绑定角色。
- 角色参考图锁定后允许含人脸镜头创建视频任务。
- 未锁定角色不能创建需要人脸一致性的镜头视频任务。
- 成功视频候选有输出素材后可以确认进入时间线。
- 素材可以加入时间线，并支持片段裁切、排序字段更新和删除。
- 脚本版本三方合并会生成冲突预览，并可应用为 `merge` 版本。
- 本地素材导入读取文件 stat 并计算 SHA-256。
- FFmpeg 缺失时导出任务持久化失败状态。
- FFmpeg 基础 concat 导出会按时间线视频轨调用命令，并写入片段入点和出点。
- 时间线包含音频轨时会走 FFmpeg `filter_complex` 多轨渲染路径。
- 时间线与审核 UI 的状态约束。
- 分镜版本恢复会追加 `restore` 版本。
- 审核评论可以创建、定位、解决并写入协作事件。

## 当前已完成能力

- Electron 桌面应用骨架。
- React 工作台。
- SQLite 本地数据模型。
- Git 管理和初始提交。
- 新建项目和导入已有本地项目目录。
- 新项目 tab 独立承载创建、导入和创建时选填剧本解析。
- 项目总览展示当前项目回填、工作区统计，并支持引入剧本到当前项目。
- 引入剧本会同时生成世界观、角色库、单集规划和脚本初稿，脚本初稿自动进入 `scripts` 与 `script_versions`。
- AI 厂商和模型设置页。
- API Key 加密保存。
- 国际与国内 AI 厂商类型。
- Provider 健康检查。
- 世界观 Bible 手动保存、AI 修改、版本记录和版本确认。
- 角色库手动保存、AI 修改、版本记录。
- 角色参考图手动上传、AI 生成、素材入库和身份锁定。
- 单集规划手动保存、AI 修改、版本记录和版本确认。
- OpenAI-compatible 文本生成。
- OpenAI-compatible 图片生成。
- 脚本流式生成。
- 脚本生成读取世界观、角色库和单集规划，并在脚本中输出连续性备注。
- Markdown 脚本文档阅读。
- 脚本手动修改和 AI 修改。
- 脚本版本控制、基础差异查看、三方合并、版本恢复和版本确认。
- 分镜流式生成读取脚本中的连续性备注。
- 分镜手动编辑、角色绑定、人脸一致性标记和版本记录。
- 分镜版本差异查看和版本恢复。
- 视频生成任务抽象。
- 视频任务提交状态动效。
- 视频任务轮询。
- 视频生成结果下载并自动写入素材库。
- 视频候选确认进入时间线。
- 本地素材导入。
- 基础可编辑时间线：素材入轨、拖拽起点、片段起点、时长、入点、出点、音量、转场标记、预览和删除。
- Remotion 时间线 composition 映射。
- FFmpeg concat / filter_complex 基础多轨导出。
- 时间线、素材、导出和审核的状态展示。
- 审核评论创建、定位和解决状态流转。
- 云同步配置、手动同步请求和失败落库。
- 多人协作者目录。
- 本地协作事件账本。

## 尚未完成能力

- 时间线吸附、多选编辑、缩放、音频峰值波形和播放头同步预览。
- 字幕文本轨、旁白录制、音频 ducking 和转场视觉效果。
- Remotion renderer 主进程接入和产物管理。
- 完整 FFmpeg 转场、字幕文本轨、复杂音频混音和编码参数模板。
- 分镜版本冲突合并。
- 本地模型工作流配置，例如 ComfyUI/Diffusers/Wan/HunyuanVideo。
- 异步图片生成任务 adapter。
- 各国内厂商的非兼容专用 API adapter。
- 云同步后端的冲突解决和权限模型。

## 后续路线

1. 补齐素材导入 UI 的进度、错误反馈和批量结果展示。
2. 增加分镜多人冲突检测和按版本生成分镜。
3. 在现有基础时间线编辑上补齐吸附、多选、缩放、音频波形、字幕文本轨和播放头同步预览。
4. 接入 Remotion renderer，把现有 composition 输出为中间视频或最终视频。
5. 在现有 FFmpeg filter_complex 基础上补齐转场视觉效果、音频 ducking、字幕文本轨和编码模板。
6. 增强审核评论定位粒度、筛选、多人指派和审阅通知。
7. 增加云同步后端适配器、冲突解决策略和团队权限模型。
8. 为可灵、即梦、通义万相、腾讯混元、智谱、火山等厂商补充非兼容专用 adapter。
9. 增加 ComfyUI、Diffusers、Wan、HunyuanVideo 等本地生成工作流配置。

## 工程约束

- 不在运行时代码中引入假响应。
- 不在 UI 中展示假项目、假任务、假素材或假模型。
- 新增 AI 能力必须经过 provider 同步模型或专用厂商 adapter。
- 新增文件系统能力必须走 Electron 主进程 IPC。
- 新增数据库字段必须同步类型定义、迁移逻辑和测试。
- 任何会改变脚本文档内容的流程都必须写入 `script_versions`，不能只更新 `scripts` 当前态。
- 任何会改变分镜镜头内容的流程都必须写入 `storyboard_scene_versions`，不能只更新 `storyboard_scenes` 当前态。
- 新增协作行为必须先本地落库，再进入协作事件账本；不能用 UI 文案伪造云端同步成功。
- 导入项目只能登记本地目录，不扫描生成不存在的业务数据。
- 不格式化无关代码。
