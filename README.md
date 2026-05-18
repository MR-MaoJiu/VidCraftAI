# VidCraftAI

VidCraftAI 是一个面向专业视频创作的 AI 制片桌面应用。项目目标不是只做传统剪辑器，而是覆盖从创意策划、脚本、分镜、视频生成、素材管理、时间线剪辑、审核协作到导出交付的完整视频生产生命周期。

当前实现为第一阶段工程底座，已经具备 Electron 桌面壳、React 工作台、SQLite 本地数据层、AI 厂商配置、真实健康检查、脚本/分镜生成入口、视频生成任务抽象、本地素材导入和导出任务基础。

## 核心原则

- **禁止 mock 数据**：运行时不展示假项目、假素材、假模型、假视频任务或假 AI 响应。
- **真实空状态**：没有项目、没有 API Key、没有素材、没有任务时，只展示空状态和配置入口。
- **本地优先**：项目数据保存在本地 SQLite，大文件保存在项目目录；云同步只作为后续扩展边界。
- **AI 可配置**：AI 厂商、Base URL、API Key、模型 ID、能力类型都由设置页配置。
- **失败可追踪**：AI 调用、视频生成、素材导入、导出任务失败时记录真实错误，不吞错、不伪装成功。

## 技术栈

- 桌面运行时：Electron
- 前端：React + TypeScript + Vite
- 主进程构建：electron-vite
- 本地数据库：SQLite，使用 `better-sqlite3`
- 图标：lucide-react
- 测试：Vitest
- 后续渲染目标：Remotion + FFmpeg

## 项目结构

```text
.
├── electron/                  # Electron 主进程、数据库、AI、媒体服务
│   ├── ai.ts                  # AI provider 调用、健康检查、脚本/分镜/视频任务
│   ├── crypto.ts              # API Key 加密/解密
│   ├── db.ts                  # SQLite 打开与迁移
│   ├── main.ts                # Electron 窗口与 IPC 注册
│   ├── media.ts               # 本地素材导入、FFmpeg 导出任务检查
│   ├── preload.ts             # 安全 IPC 桥
│   └── repository.ts          # 数据仓储层
├── shared/
│   ├── ipc.ts                 # IPC channel 常量
│   ├── providerCatalog.ts     # 厂商直达入口、默认 Base URL 和费用说明
│   └── types.ts               # 前后端共享类型
├── src/
│   ├── main.tsx               # React 工作台
│   ├── styles.css             # UI 样式
│   └── vite-env.d.ts          # Renderer 类型扩展
├── tests/                     # 无 mock 策略、provider、媒体、UI 状态测试
├── package.json
├── electron.vite.config.ts
├── vite.config.ts
└── tsconfig.json
```

## 架构设计

### 桌面层

Electron 主进程负责：

- 创建桌面窗口。
- 访问系统文件选择器。
- 管理本地 SQLite 数据库。
- 通过 `safeStorage` 加密保存 API Key。
- 执行素材导入、FFmpeg 检查、AI 远程调用等需要系统能力的任务。

Renderer 进程不能直接访问文件系统和数据库，只能通过 `preload.ts` 暴露的安全 IPC API 调用主进程能力。

### 数据层

项目数据保存在本地 SQLite。当前核心表包括：

- `projects`：项目元数据、根目录、画幅、帧率、目标平台。
- `production_briefs`：创意简报。
- `scripts`：脚本文档。
- `storyboard_scenes`：分镜镜头。
- `assets`：真实素材路径、哈希、类型、来源、元数据。
- `ai_providers`：AI 厂商配置。
- `ai_models`：模型配置和能力类型。
- `video_generation_jobs`：视频生成任务。
- `timelines`：时间线轨道和渲染配置。
- `review_comments`：审核评论。
- `export_jobs`：导出任务和错误日志。

大文件不进入数据库。素材文件以真实路径引用，并记录 SHA-256 哈希和文件元数据。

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
- 国内厂商：`kling`、`jimeng`、`tongyi`、`hunyuan`、`zhipu`、`volcengine`
- 扩展厂商：`local`、`custom`

每个厂商类型都有一份可编辑元数据：

- 官网直达地址
- 控制台直达地址
- 价格/计费直达地址
- 默认 Base URL
- 费用说明

这些信息来自 `shared/providerCatalog.ts`，保存厂商配置时会写入 `ai_providers` 表。应用只保存入口和说明，不伪造余额、消费记录或账单流水；真实费用必须以厂商控制台和价格页为准。

国内厂商当前采用真实 HTTP 边界，不做假响应：

- 健康检查：`{baseUrl}/models`
- 文本生成：`{baseUrl}/chat/completions`
- 视频任务创建：`{baseUrl}/video/jobs`
- 视频任务轮询：`{baseUrl}/video/jobs/{remoteJobId}`

这意味着不同厂商只要提供 OpenAI 兼容文本接口或约定的视频任务接口，就可以通过设置页配置接入。若厂商 API 与该边界不同，需要新增对应 adapter，而不是在 UI 层硬编码。

### 媒体与导出层

`electron/media.ts` 当前实现：

- 从系统文件选择器获取真实文件路径。
- 读取文件 stat。
- 计算 SHA-256。
- 推断素材类型：视频、图片、音频、字幕或文档。
- 写入 `assets` 表。
- 创建导出任务。
- 检查 FFmpeg 是否可用。
- FFmpeg 缺失时将导出任务持久化为 `failed`，并记录真实错误。

后续完整导出应接入 Remotion 组合时间线，再调用 FFmpeg 编码输出。

## 完整工作流

### 1. 创建项目

用户在项目总览中选择父级目录，输入项目名称、画幅、帧率和目标平台。

创建后会生成真实本地项目目录：

```text
项目目录/
├── assets/
├── exports/
└── logs/
```

同时在 SQLite 中创建项目记录和默认主时间线。

### 2. 配置 AI 厂商

在 AI 设置页配置：

- 厂商类型
- Base URL
- 官网、控制台、价格/计费直达地址
- 费用说明
- API Key
- 支持能力
- 模型 ID
- 模型能力类型
- 最大时长、分辨率、价格元数据等可选信息

连通性测试会发起真实 HTTP 请求。没有 Key、Base URL 错误、网络失败或厂商返回错误都会显示真实失败信息。

### 3. 生成策划与脚本

用户输入主题、受众、时长、平台、风格和约束。

系统使用已配置的 `text` 模型生成脚本，结果写入 `scripts` 表。没有文本模型时不允许生成，也不会返回示例脚本。

### 4. 生成分镜

系统基于最新脚本调用 `text` 模型，要求返回 JSON 分镜数组。

每个分镜包含：

- 镜头编号
- 标题
- 画面描述
- 景别
- 运镜
- 时长
- 视频生成 prompt
- 音频 prompt

分镜写入 `storyboard_scenes` 表。

### 5. 创建视频生成任务

用户选择已配置的 `video` 模型，对单个分镜创建视频生成任务。

系统会：

- 读取真实分镜 prompt。
- 创建 `video_generation_jobs` 记录。
- 调用真实远程视频 API。
- 保存远程任务 ID。
- 轮询时读取真实远程状态。

缺少 API Key、Base URL、模型配置或远程任务 ID 时会失败并记录错误。

### 6. 导入真实素材

用户在时间线页选择本地素材文件。

系统会真实读取文件，写入：

- 绝对路径
- 文件类型
- SHA-256
- 文件大小
- 创建和修改时间
- 导入时间

不会复制或生成假素材。

### 7. 时间线与审核

时间线页展示真实落库数据：

- 素材数量
- 视频任务数量
- 已完成任务数量
- 时间线数量
- 审核评论数量
- 导出任务数量

审核评论只展示真实存在的 timeline 评论。没有评论时展示空状态。

### 8. 创建导出任务

用户选择保存路径后，系统创建真实导出任务。

当前阶段会先检测 FFmpeg：

- FFmpeg 可用：导出任务保持可继续执行的基础状态。
- FFmpeg 不可用：任务落库为 `failed`，记录真实错误。

后续阶段应补齐 Remotion 组合渲染、FFmpeg 编码和导出产物管理。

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
npm rebuild better-sqlite3
npm test
```

如果要启动 Electron 桌面应用：

```bash
npx electron-rebuild -f -w better-sqlite3
npm run dev
```

如果出现 `NODE_MODULE_VERSION` 不匹配，按当前目标环境重新执行对应 rebuild。

## 测试覆盖

当前测试覆盖：

- 初始真实空状态。
- 视频模型必须来自真实 provider 配置。
- 国内厂商类型扩展。
- 国内厂商缺少 Key/Base URL 时失败且不发起 mock 请求。
- 本地素材导入读取真实文件 stat 并计算 SHA-256。
- FFmpeg 缺失时导出任务持久化失败状态。
- 时间线与审核 UI 的真实状态约束。

## 当前已完成能力

- Electron 桌面应用骨架。
- React 工作台。
- SQLite 本地数据模型。
- Git 管理和初始提交。
- AI 厂商和模型设置页。
- API Key 加密保存。
- 国际与国内 AI 厂商类型。
- Provider 真实健康检查。
- OpenAI-compatible 文本生成。
- 脚本生成。
- 分镜生成。
- 视频生成任务抽象。
- 本地素材导入。
- 导出任务基础。
- 时间线、素材、导出和审核的真实状态展示。

## 尚未完成能力

- 完整时间线拖拽剪辑。
- 视频生成结果下载并自动入库。
- 字幕、旁白、音频轨和转场编辑。
- Remotion 时间线组合。
- FFmpeg 完整导出。
- 云同步和多人协作。
- 审核评论创建、定位、解决状态流转。
- 本地模型工作流配置，例如 ComfyUI/Diffusers/Wan/HunyuanVideo。
- 各国内厂商的非兼容专用 API adapter。

## 后续路线

1. 补齐素材导入 UI 的进度、错误反馈和批量结果展示。
2. 实现视频生成任务轮询、结果下载和 `Asset` 自动关联。
3. 实现可编辑多轨时间线数据结构和 UI 交互。
4. 接入 Remotion，把时间线状态转成可渲染 composition。
5. 接入 FFmpeg，完成真实 MP4 导出。
6. 增加审核评论创建和状态流转。
7. 增加云同步后端和团队权限模型。
8. 为可灵、即梦、通义万相、腾讯混元、智谱、火山等厂商补充专用 adapter。

## 工程约束

- 不在运行时代码中引入 mock API 或假响应。
- 不在 UI 中展示假项目、假任务、假素材或假模型。
- 新增 AI 能力必须经过 provider/model 配置。
- 新增文件系统能力必须走 Electron 主进程 IPC。
- 新增数据库字段必须同步类型定义、迁移逻辑和测试。
- 不格式化无关代码。
