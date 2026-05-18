import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Archive,
  BookOpen,
  Boxes,
  Clapperboard,
  Download,
  FileText,
  Film,
  FolderPlus,
  KeyRound,
  MessageSquare,
  Loader2,
  Play,
  Settings,
  Sparkles,
  Upload,
  Video
} from "lucide-react";
import type {
  AICapability,
  AIModelConfig,
  AIProviderConfig,
  AppState,
  Asset,
  Project,
  ProjectWorkspace,
  ProviderKind,
  ReviewComment,
  SaveModelInput,
  SaveProviderInput,
  StoryboardScene,
  Timeline,
  VideoGenerationJob
} from "../shared/types";
import { getProviderKindMetadata, providerCatalog } from "../shared/providerCatalog";
import "./styles.css";

const capabilities: AICapability[] = ["text", "image", "video", "speech", "music", "transcription", "visionAnalysis"];
const providerKinds: ProviderKind[] = Object.keys(providerCatalog) as ProviderKind[];

function api() {
  if (!window.vidcraft) throw new Error("Electron IPC 未就绪。");
  return window.vidcraft;
}

function App() {
  if (!window.vidcraft) {
    return (
      <main className="browserGuard">
        <section className="panel">
          <h1>请在 VidCraftAI 桌面端运行</h1>
          <p>当前页面没有 Electron 安全 IPC 桥，不能访问数据库、文件系统和 AI 配置。为避免产生假状态，浏览器预览不会启用产品功能。</p>
        </section>
      </main>
    );
  }

  const [state, setState] = useState<AppState>({ projects: [], providers: [], models: [] });
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<ProjectWorkspace | null>(null);
  const [activeView, setActiveView] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = async () => {
    const appState = await api().getAppState();
    setState(appState);
    if (!activeProjectId && appState.projects[0]) setActiveProjectId(appState.projects[0].id);
  };

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!activeProjectId) {
      setWorkspace(null);
      return;
    }
    api().getProjectWorkspace(activeProjectId).then(setWorkspace).catch((error) => setNotice(String(error)));
  }, [activeProjectId]);

  const textModels = useMemo(() => state.models.filter((model) => model.capability === "text" && model.enabled), [state.models]);
  const videoModels = useMemo(() => state.models.filter((model) => model.capability === "video" && model.enabled), [state.models]);

  const selectedProject = state.projects.find((project) => project.id === activeProjectId) ?? null;

  return (
    <main className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brandMark"><Clapperboard size={22} /></div>
          <div>
            <strong>VidCraftAI</strong>
            <span>AI 视频制片工作台</span>
          </div>
        </div>
        <nav>
          {[
            ["overview", "项目总览", Boxes],
            ["guide", "使用说明", BookOpen],
            ["script", "策划脚本", FileText],
            ["storyboard", "分镜视频", Video],
            ["timeline", "时间线", Film],
            ["settings", "AI 设置", Settings]
          ].map(([key, label, Icon]) => (
            <button className={activeView === key ? "active" : ""} key={key as string} onClick={() => setActiveView(key as string)}>
              <Icon size={18} /> {label as string}
            </button>
          ))}
        </nav>
        <section className="projectList">
          <div className="sectionTitle">项目</div>
          {state.projects.length === 0 ? (
            <p className="muted">尚未创建项目。</p>
          ) : state.projects.map((project) => (
            <button key={project.id} className={project.id === activeProjectId ? "project activeProject" : "project"} onClick={() => setActiveProjectId(project.id)}>
              <strong>{project.name}</strong>
              <span>{project.targetPlatform} · {project.aspectRatio}</span>
            </button>
          ))}
        </section>
      </aside>
      <section className="content">
        <header className="topbar">
          <div>
            <h1>{selectedProject ? selectedProject.name : "创建第一个项目"}</h1>
            <p>{selectedProject ? `${selectedProject.rootPath} · ${selectedProject.frameRate}fps` : "没有项目时不显示任何示例内容。"}</p>
          </div>
          <button className="primary" onClick={() => setActiveView("overview")}><FolderPlus size={18} /> 新建项目</button>
        </header>
        {notice && <div className="notice" onClick={() => setNotice(null)}>{notice}</div>}
        {loading ? <Loading /> : (
          <>
            {activeView === "overview" && <Overview state={state} workspace={workspace} onCreated={async (project) => { await refresh(); setActiveProjectId(project.id); }} />}
            {activeView === "guide" && <AppGuide />}
            {activeView === "settings" && <SettingsView providers={state.providers} models={state.models} onChanged={refresh} />}
            {activeView === "script" && <ScriptView workspace={workspace} providers={state.providers} textModels={textModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "storyboard" && <StoryboardView workspace={workspace} providers={state.providers} textModels={textModels} videoModels={videoModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "timeline" && <TimelineView workspace={workspace} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
          </>
        )}
      </section>
    </main>
  );
}

function Loading() {
  return <div className="center"><Loader2 className="spin" /> 正在读取本地数据库...</div>;
}

function AppGuide() {
  return (
    <div className="gridTwo">
      <section className="panel wide introPanel">
        <div className="introHeader">
          <div>
            <h2><BookOpen size={20} /> 应用使用说明</h2>
            <p className="muted">VidCraftAI 是面向本地项目资产管理、AI 生成编排和视频导出任务的桌面制片工作台。建议先完成应用级配置，再进入单个视频项目开展创作。</p>
          </div>
        </div>
        <div className="workflowGuide" aria-label="应用工作流">
          <GuideStep index="1" title="创建项目" body="在项目总览中选择父级目录，填写项目名称、画幅、帧率和目标平台，应用会建立项目工作区。" />
          <GuideStep index="2" title="配置 AI 厂商" body="在 AI 设置中选择厂商，检查官网、控制台、价格入口和 Base URL，填写 API Key 后执行连通性测试。" />
          <GuideStep index="3" title="添加模型" body="为脚本、分镜、视频、语音或转写等能力分别配置模型 ID，并按实际能力启用。" />
          <GuideStep index="4" title="生成策划脚本" body="进入策划脚本页，选择 text 模型，填写主题、受众、平台、风格和约束后生成内容。" />
          <GuideStep index="5" title="生成分镜视频" body="进入分镜视频页，先拆解分镜，再为单个分镜选择 video 模型创建视频生成任务。" />
          <GuideStep index="6" title="整理素材与导出" body="在时间线页导入素材、查看任务和审核状态，选择输出路径后创建导出任务。" />
        </div>
      </section>
      <section className="panel">
        <h2>推荐配置顺序</h2>
        <ol className="guideList">
          <li>先保存至少一个 AI 厂商，并完成连通性测试。</li>
          <li>再分别添加 text 和 video 能力模型。</li>
          <li>创建视频项目后，从策划脚本页开始工作。</li>
          <li>视频任务完成后进入时间线页管理素材和导出。</li>
        </ol>
      </section>
      <section className="panel">
        <h2>费用与账号</h2>
        <p className="muted">应用会保存厂商入口和费用说明，具体价格、余额、账单和额度以对应厂商控制台为准。建议在创建视频任务前先确认账号额度和模型计费规则。</p>
      </section>
    </div>
  );
}

function Overview({ state, workspace, onCreated }: { state: AppState; workspace: ProjectWorkspace | null; onCreated(project: Project): void }) {
  const [form, setForm] = useState({ name: "", rootPath: "", aspectRatio: "16:9", frameRate: 30, targetPlatform: "抖音/视频号" });
  const [busy, setBusy] = useState(false);
  const chooseDirectory = async () => {
    const result = await api().chooseDirectory();
    if (!result.canceled && result.path) {
      setForm({ ...form, rootPath: result.path });
    }
  };
  const create = async () => {
    setBusy(true);
    try {
      const project = await api().createProject(form);
      onCreated(project);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2>新建项目</h2>
        <p className="muted">项目会创建在你指定的本地目录，并建立 assets、exports、logs 子目录。</p>
        <label>项目名称<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>父级目录
          <div className="inputAction">
            <input value={form.rootPath} readOnly placeholder="请选择项目父级目录" />
            <button type="button" onClick={chooseDirectory}>选择目录</button>
          </div>
        </label>
        <div className="row">
          <label>画幅<select value={form.aspectRatio} onChange={(event) => setForm({ ...form, aspectRatio: event.target.value })}><option>16:9</option><option>9:16</option><option>1:1</option></select></label>
          <label>帧率<input type="number" value={form.frameRate} onChange={(event) => setForm({ ...form, frameRate: Number(event.target.value) })} /></label>
        </div>
        <label>目标平台<input value={form.targetPlatform} onChange={(event) => setForm({ ...form, targetPlatform: event.target.value })} /></label>
        <button className="primary" disabled={busy || !form.name || !form.rootPath} onClick={create}>{busy ? <Loader2 className="spin" size={18} /> : <FolderPlus size={18} />} 创建项目</button>
      </section>
      <section className="panel">
        <h2>当前工作区</h2>
        {!workspace ? <EmptyState title="没有打开项目" body="创建或选择项目后才会读取脚本、分镜、素材和任务。" /> : (
          <div className="stats">
            <Stat label="脚本" value={workspace.scripts.length} />
            <Stat label="分镜" value={workspace.scenes.length} />
            <Stat label="素材" value={workspace.assets.length} />
            <Stat label="视频任务" value={workspace.videoJobs.length} />
            <Stat label="AI 厂商" value={state.providers.length} />
            <Stat label="模型配置" value={state.models.length} />
          </div>
        )}
      </section>
    </div>
  );
}

function GuideStep({ index, title, body }: { index: string; title: string; body: string }) {
  return (
    <article className="guideStep">
      <span>{index}</span>
      <div>
        <strong>{title}</strong>
        <p>{body}</p>
      </div>
    </article>
  );
}

function SettingsView({ providers, models, onChanged }: { providers: AIProviderConfig[]; models: AIModelConfig[]; onChanged(): void }) {
  const defaultProviderMetadata = getProviderKindMetadata("openai");
  const [provider, setProvider] = useState<SaveProviderInput>({
    name: "",
    kind: "openai",
    baseUrl: defaultProviderMetadata.defaultBaseUrl,
    officialUrl: defaultProviderMetadata.officialUrl,
    consoleUrl: defaultProviderMetadata.consoleUrl,
    pricingUrl: defaultProviderMetadata.pricingUrl,
    billingNotes: defaultProviderMetadata.billingNotes,
    apiKey: "",
    capabilities: ["text", "video"],
    enabled: true
  });
  const [model, setModel] = useState<SaveModelInput>({ providerId: "", modelId: "", capability: "text", defaultParams: {}, enabled: true });
  const [busy, setBusy] = useState<string | null>(null);
  const selectedMetadata = getProviderKindMetadata(provider.kind);
  const changeProviderKind = (kind: ProviderKind) => {
    const metadata = getProviderKindMetadata(kind);
    setProvider({
      ...provider,
      kind,
      name: provider.name || metadata.displayName,
      baseUrl: metadata.defaultBaseUrl,
      officialUrl: metadata.officialUrl,
      consoleUrl: metadata.consoleUrl,
      pricingUrl: metadata.pricingUrl,
      billingNotes: metadata.billingNotes
    });
  };
  const saveProvider = async () => {
    setBusy("provider");
    try {
      await api().saveProvider(provider);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const saveModel = async () => {
    setBusy("model");
    try {
      await api().saveModel(model);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const test = async (providerId: string) => {
    setBusy(providerId);
    try {
      await api().testProvider(providerId);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><KeyRound size={20} /> AI 厂商</h2>
        <label>名称<input value={provider.name} onChange={(event) => setProvider({ ...provider, name: event.target.value })} placeholder="OpenAI 主账号" /></label>
        <label>厂商<select value={provider.kind} onChange={(event) => changeProviderKind(event.target.value as ProviderKind)}>{providerKinds.map((kind) => <option key={kind} value={kind}>{providerCatalog[kind].displayName} · {kind}</option>)}</select></label>
        <div className="providerMetaBox">
          <strong>{selectedMetadata.displayName}</strong>
          <p>{selectedMetadata.billingNotes}</p>
          <div className="linkRow">
            <ExternalLink href={provider.officialUrl ?? selectedMetadata.officialUrl} label="官网" />
            <ExternalLink href={provider.consoleUrl ?? selectedMetadata.consoleUrl} label="控制台" />
            <ExternalLink href={provider.pricingUrl ?? selectedMetadata.pricingUrl} label="价格/计费" />
          </div>
        </div>
        <label>Base URL<input value={provider.baseUrl} onChange={(event) => setProvider({ ...provider, baseUrl: event.target.value })} /></label>
        <label>官网直达<input value={provider.officialUrl ?? ""} onChange={(event) => setProvider({ ...provider, officialUrl: event.target.value || null })} placeholder="https://..." /></label>
        <label>控制台直达<input value={provider.consoleUrl ?? ""} onChange={(event) => setProvider({ ...provider, consoleUrl: event.target.value || null })} placeholder="https://..." /></label>
        <label>价格/计费直达<input value={provider.pricingUrl ?? ""} onChange={(event) => setProvider({ ...provider, pricingUrl: event.target.value || null })} placeholder="https://..." /></label>
        <label>费用说明<textarea value={provider.billingNotes ?? ""} onChange={(event) => setProvider({ ...provider, billingNotes: event.target.value || null })} /></label>
        <label>API Key<input type="password" value={provider.apiKey ?? ""} onChange={(event) => setProvider({ ...provider, apiKey: event.target.value })} /></label>
        <div className="chips">{capabilities.map((capability) => <button key={capability} className={provider.capabilities.includes(capability) ? "chip selected" : "chip"} onClick={() => setProvider({ ...provider, capabilities: toggle(provider.capabilities, capability) })}>{capability}</button>)}</div>
        <button className="primary" disabled={busy === "provider" || !provider.name || !provider.baseUrl} onClick={saveProvider}>保存厂商</button>
      </section>
      <section className="panel">
        <h2>模型配置</h2>
        {providers.length === 0 ? <EmptyState title="没有 AI 厂商" body="先保存厂商配置，再添加模型。" /> : (
          <>
            <label>厂商<select value={model.providerId} onChange={(event) => setModel({ ...model, providerId: event.target.value })}><option value="">选择厂商</option>{providers.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <label>模型 ID<input value={model.modelId} onChange={(event) => setModel({ ...model, modelId: event.target.value })} placeholder="gpt-5.2 / sora-2 / fal-ai/..." /></label>
            <label>能力<select value={model.capability} onChange={(event) => setModel({ ...model, capability: event.target.value as AICapability })}>{capabilities.map((capability) => <option key={capability}>{capability}</option>)}</select></label>
            <div className="row">
              <label>最大时长<input type="number" value={model.maxDurationSeconds ?? ""} onChange={(event) => setModel({ ...model, maxDurationSeconds: event.target.value ? Number(event.target.value) : null })} /></label>
              <label>最大分辨率<input value={model.maxResolution ?? ""} onChange={(event) => setModel({ ...model, maxResolution: event.target.value })} placeholder="1080p" /></label>
            </div>
            <button className="primary" disabled={busy === "model" || !model.providerId || !model.modelId} onClick={saveModel}>保存模型</button>
          </>
        )}
      </section>
      <section className="panel wide">
        <h2>已配置厂商</h2>
        {providers.length === 0 ? <EmptyState title="空状态" body="当前还没有配置AI厂商" /> : (
          <div className="providerGrid">
            {providers.map((item) => <ProviderCard item={item} busy={busy === item.id} onTest={() => test(item.id)} key={item.id} />)}
          </div>
        )}
        <h2>已配置模型</h2>
        {models.length === 0 ? <p className="muted">尚未配置模型。</p> : <div className="table">{models.map((item) => <div className="tableRow" key={item.id}><strong>{item.modelId}</strong><span>{item.capability}</span><span>{item.enabled ? "启用" : "停用"}</span></div>)}</div>}
      </section>
    </div>
  );
}

function ProviderCard({ item, busy, onTest }: { item: AIProviderConfig; busy: boolean; onTest(): void }) {
  const metadata = getProviderKindMetadata(item.kind);
  return (
    <article className="providerCard">
      <div className="providerCardHeader">
        <div>
          <strong>{item.name}</strong>
          <span>{metadata.displayName} · {item.kind}</span>
        </div>
        <button onClick={onTest}>{busy ? "测试中" : "连通性测试"}</button>
      </div>
      <dl>
        <dt>Base URL</dt><dd>{item.baseUrl}</dd>
        <dt>状态</dt><dd>{item.lastHealthStatus} · {item.lastHealthMessage ?? "未测试"}</dd>
      </dl>
      <p>{item.billingNotes ?? metadata.billingNotes}</p>
      <div className="linkRow">
        <ExternalLink href={item.officialUrl ?? metadata.officialUrl} label="官网" />
        <ExternalLink href={item.consoleUrl ?? metadata.consoleUrl} label="控制台" />
        <ExternalLink href={item.pricingUrl ?? metadata.pricingUrl} label="价格/计费" />
      </div>
    </article>
  );
}

function ExternalLink({ href, label }: { href: string | null | undefined; label: string }) {
  if (!href) return <span className="disabledLink">{label}未配置</span>;
  return <a href={href} target="_blank" rel="noreferrer">{label}</a>;
}

function ScriptView({ workspace, providers, textModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; textModels: AIModelConfig[]; onChanged(): void }) {
  const [brief, setBrief] = useState({ topic: "", audience: "", durationSeconds: 60, platform: "", style: "", constraints: "" });
  const [providerId, setProviderId] = useState("");
  const [modelConfigId, setModelConfigId] = useState("");
  const [busy, setBusy] = useState(false);
  const generate = async () => {
    if (!workspace) return;
    setBusy(true);
    try {
      await api().generateScript({ projectId: workspace.project.id, providerId, modelConfigId, brief: { ...brief, projectId: workspace.project.id } });
      await onChanged();
    } finally {
      setBusy(false);
    }
  };
  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能生成脚本。" />;
  if (textModels.length === 0) return <EmptyState title="未配置文本模型" body="请在 AI 设置中添加 text 模型。" />;
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><Sparkles size={20} /> 脚本生成</h2>
        <ProviderModelPicker providers={providers} models={textModels} providerId={providerId} modelId={modelConfigId} setProviderId={setProviderId} setModelId={setModelConfigId} />
        <label>主题<input value={brief.topic} onChange={(event) => setBrief({ ...brief, topic: event.target.value })} /></label>
        <label>受众<input value={brief.audience} onChange={(event) => setBrief({ ...brief, audience: event.target.value })} /></label>
        <div className="row">
          <label>时长<input type="number" value={brief.durationSeconds} onChange={(event) => setBrief({ ...brief, durationSeconds: Number(event.target.value) })} /></label>
          <label>平台<input value={brief.platform} onChange={(event) => setBrief({ ...brief, platform: event.target.value })} /></label>
        </div>
        <label>风格<input value={brief.style} onChange={(event) => setBrief({ ...brief, style: event.target.value })} /></label>
        <label>约束<textarea value={brief.constraints} onChange={(event) => setBrief({ ...brief, constraints: event.target.value })} /></label>
        <button className="primary" disabled={busy || !providerId || !modelConfigId || !brief.topic} onClick={generate}>{busy ? "调用中" : "生成脚本"}</button>
      </section>
      <section className="panel">
        <h2>脚本文档</h2>
        {workspace.scripts.length === 0 ? <EmptyState title="没有脚本" body="生成成功后， AI 返回内容会保存在这里。" /> : workspace.scripts.map((script) => <article className="document" key={script.id}><h3>{script.title}</h3><pre>{script.body}</pre></article>)}
      </section>
    </div>
  );
}

function StoryboardView({ workspace, providers, textModels, videoModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; textModels: AIModelConfig[]; videoModels: AIModelConfig[]; onChanged(): void }) {
  const [textProviderId, setTextProviderId] = useState("");
  const [textModelId, setTextModelId] = useState("");
  const [videoProviderId, setVideoProviderId] = useState("");
  const [videoModelId, setVideoModelId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目。" />;
  const generateStoryboard = async () => {
    const script = workspace.scripts[0];
    if (!script) return;
    setBusy("storyboard");
    try {
      await api().generateStoryboard({ projectId: workspace.project.id, providerId: textProviderId, modelConfigId: textModelId, scriptId: script.id });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const createVideoJob = async (sceneId: string) => {
    setBusy(sceneId);
    try {
      await api().createVideoJob({ projectId: workspace.project.id, sceneId, providerId: videoProviderId, modelConfigId: videoModelId });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack">
      <section className="panel">
        <h2>分镜生成</h2>
        {workspace.scripts.length === 0 ? <EmptyState title="没有脚本" body="先生成或导入脚本。" /> : textModels.length === 0 ? <EmptyState title="未配置文本模型" body="分镜拆解需要 text 模型。" /> : (
          <>
            <ProviderModelPicker providers={providers} models={textModels} providerId={textProviderId} modelId={textModelId} setProviderId={setTextProviderId} setModelId={setTextModelId} />
            <button className="primary" disabled={busy === "storyboard" || !textProviderId || !textModelId} onClick={generateStoryboard}>从最新脚本生成分镜</button>
          </>
        )}
      </section>
      <section className="panel">
        <h2>视频生成模型</h2>
        {videoModels.length === 0 ? <EmptyState title="未配置视频模型" body="请在 AI 设置中添加 video 模型；这里不会出现假视频按钮。" /> : <ProviderModelPicker providers={providers} models={videoModels} providerId={videoProviderId} modelId={videoModelId} setProviderId={setVideoProviderId} setModelId={setVideoModelId} />}
      </section>
      <section className="storyboard">
        {workspace.scenes.length === 0 ? <EmptyState title="没有分镜" body="分镜会来自 AI 输出并落库。" /> : workspace.scenes.map((scene) => (
          <article className="scene" key={scene.id}>
            <div><span>{scene.sceneNumber}</span><h3>{scene.title}</h3><p>{scene.description}</p></div>
            <dl><dt>景别</dt><dd>{scene.shotType}</dd><dt>运镜</dt><dd>{scene.cameraMove}</dd><dt>时长</dt><dd>{scene.durationSeconds}s</dd></dl>
            <pre>{scene.videoPrompt}</pre>
            <button disabled={!videoProviderId || !videoModelId || busy === scene.id} onClick={() => createVideoJob(scene.id)}><Play size={16} /> 生成视频任务</button>
          </article>
        ))}
      </section>
    </div>
  );
}

function TimelineView({ workspace, onChanged }: { workspace: ProjectWorkspace | null; onChanged(): void }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目。" />;
  const timelineComments = workspace.comments.filter((comment) => comment.targetType === "timeline");
  const completedJobs = workspace.videoJobs.filter((job) => job.status === "succeeded").length;
  const openComments = timelineComments.filter((comment) => comment.status === "open").length;
  const primaryTimeline = workspace.timelines[0] ?? null;
  const exportJobs = workspace.exportJobs ?? [];
  const importAssets = async () => {
    setBusy("import");
    try {
      const result = await api().chooseFiles();
      if (!result.canceled && result.paths.length > 0) {
        await api().importAssets({ projectId: workspace.project.id, filePaths: result.paths });
        await onChanged();
      }
    } finally {
      setBusy(null);
    }
  };
  const createExport = async () => {
    if (!primaryTimeline) return;
    setBusy("export");
    try {
      const defaultPath = `${workspace.project.rootPath}/exports/${workspace.project.name}.mp4`;
      const result = await api().chooseSaveFile(defaultPath);
      if (!result.canceled && result.path) {
        await api().createExportJob({
          projectId: workspace.project.id,
          timelineId: primaryTimeline.id,
          outputPath: result.path,
          format: "mp4"
        });
        await onChanged();
      }
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack">
      <section className="panel timelineHeader">
        <div>
          <h2>时间线与审核</h2>
          <p className="muted">只展示已落库的素材、视频任务、时间线和审核评论；没有后端 API 的能力保持禁用。</p>
        </div>
        <div className="actions">
          <button disabled={busy === "import"} onClick={importAssets}><Upload size={16} /> {busy === "import" ? "导入中" : "导入素材"}</button>
          <button disabled={busy === "export" || !primaryTimeline} onClick={createExport}><Download size={16} /> {busy === "export" ? "创建中" : "创建导出任务"}</button>
        </div>
      </section>

      <section className="panel">
        <h2>制作状态</h2>
        <div className="stats timelineStats">
          <Stat label="素材" value={workspace.assets.length} />
          <Stat label="视频任务" value={workspace.videoJobs.length} />
          <Stat label="已完成任务" value={completedJobs} />
          <Stat label="时间线" value={workspace.timelines.length} />
          <Stat label="审核评论" value={timelineComments.length} />
          <Stat label="未解决" value={openComments} />
          <Stat label="导出任务" value={exportJobs.length} />
        </div>
      </section>

      <section className="timelineGrid">
        <div className="panel">
          <h2><Film size={20} /> 视频任务轨道</h2>
          {workspace.videoJobs.length === 0 ? (
            <EmptyState title="没有视频任务" body="视频任务会从分镜页创建并写入本地数据库。" />
          ) : (
            <div className="timeline">
              {workspace.videoJobs.map((job) => (
                <TimelineClip key={job.id} job={job} scene={workspace.scenes.find((scene) => scene.id === job.sceneId) ?? null} />
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <h2><Archive size={20} /> 素材库</h2>
          {workspace.assets.length === 0 ? (
            <EmptyState title="没有素材" body="导入素材或生成视频成功后，才能进入剪辑和导出。" />
          ) : (
            <div className="assetList">
              {workspace.assets.map((asset) => <AssetItem asset={asset} key={asset.id} />)}
            </div>
          )}
        </div>
      </section>

      <section className="timelineGrid">
        <div className="panel">
          <h2>时间线配置</h2>
          {workspace.timelines.length === 0 ? (
            <EmptyState title="没有时间线" body="当前项目还没有保存剪辑轨道或渲染配置。" />
          ) : (
            <div className="timelineList">
              {workspace.timelines.map((timeline) => <TimelineCard key={timeline.id} timeline={timeline} />)}
            </div>
          )}
        </div>

        <div className="panel">
          <h2><Download size={20} /> 导出任务</h2>
          {exportJobs.length === 0 ? (
            <EmptyState title="没有导出任务" body="创建导出任务后会显示 FFmpeg 检测结果和失败日志。" />
          ) : (
            <div className="exportList">
              {exportJobs.map((job) => <ExportJobItem key={job.id} job={job} />)}
            </div>
          )}
        </div>
      </section>
      <section className="panel">
        <h2><MessageSquare size={20} /> 审核评论</h2>
        {timelineComments.length === 0 ? (
          <EmptyState title="没有审核评论" body="时间线审核意见会在创建后显示在这里。" />
        ) : (
          <div className="commentList">
            {timelineComments.map((comment) => <ReviewCommentItem comment={comment} key={comment.id} />)}
          </div>
        )}
      </section>
    </div>
  );
}

function TimelineClip({ job, scene }: { job: VideoGenerationJob; scene: StoryboardScene | null }) {
  return (
    <article className={`clip ${job.status}`}>
      <div>
        <strong>{scene ? `分镜 ${scene.sceneNumber}：${scene.title}` : `任务 ${job.id}`}</strong>
        <span>{statusLabel(job.status)} · {job.modelId} · {job.durationSeconds}s</span>
      </div>
      <div className="clipMeta">
        <span>{job.outputAssetId ? "已有输出素材" : "暂无输出素材"}</span>
        {job.errorLog && <span>{job.errorLog}</span>}
      </div>
    </article>
  );
}

function AssetItem({ asset }: { asset: Asset }) {
  return (
    <article className="assetItem">
      <div>
        <strong>{fileName(asset.filePath)}</strong>
        <span>{asset.type} · {asset.source}</span>
      </div>
      <p>{asset.filePath}</p>
      <span>{asset.license ?? "未记录许可"}</span>
    </article>
  );
}

function TimelineCard({ timeline }: { timeline: Timeline }) {
  const tracks = summarizeJsonArray(timeline.tracksJson, "轨道");
  const renderConfig = summarizeJsonObject(timeline.renderConfigJson);
  return (
    <article className="timelineCard">
      <h3>{timeline.name}</h3>
      <dl>
        <dt>轨道</dt><dd>{tracks}</dd>
        <dt>渲染</dt><dd>{renderConfig}</dd>
        <dt>更新</dt><dd>{formatDateTime(timeline.updatedAt)}</dd>
      </dl>
    </article>
  );
}

function ReviewCommentItem({ comment }: { comment: ReviewComment }) {
  return (
    <article className={`commentItem ${comment.status}`}>
      <div>
        <strong>{comment.status === "open" ? "待处理" : "已解决"}</strong>
        <span>{formatDateTime(comment.updatedAt)}</span>
      </div>
      <p>{comment.body}</p>
    </article>
  );
}

function ExportJobItem({ job }: { job: ProjectWorkspace["exportJobs"][number] }) {
  return (
    <article className={`exportItem ${job.status}`}>
      <div>
        <strong>{statusLabel(job.status)}</strong>
        <span>{job.format.toUpperCase()}</span>
      </div>
      <p>{job.outputPath}</p>
      {job.errorLog && <pre>{job.errorLog}</pre>}
    </article>
  );
}

function ProviderModelPicker({ providers, models, providerId, modelId, setProviderId, setModelId }: {
  providers: AIProviderConfig[];
  models: AIModelConfig[];
  providerId: string;
  modelId: string;
  setProviderId(value: string): void;
  setModelId(value: string): void;
}) {
  const visibleModels = providerId ? models.filter((model) => model.providerId === providerId) : models;
  return (
    <div className="row">
      <label>厂商<select value={providerId} onChange={(event) => { setProviderId(event.target.value); setModelId(""); }}><option value="">选择厂商</option>{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}</select></label>
      <label>模型<select value={modelId} onChange={(event) => setModelId(event.target.value)}><option value="">选择模型</option>{visibleModels.map((model) => <option key={model.id} value={model.id}>{model.modelId}</option>)}</select></label>
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return <div className="empty"><strong>{title}</strong><p>{body}</p></div>;
}

function Stat({ label, value }: { label: string; value: number }) {
  return <div className="stat"><span>{label}</span><strong>{value}</strong></div>;
}

function statusLabel(status: VideoGenerationJob["status"]) {
  const labels: Record<VideoGenerationJob["status"], string> = {
    queued: "排队中",
    running: "生成中",
    succeeded: "已完成",
    failed: "失败",
    cancelled: "已取消"
  };
  return labels[status];
}

function fileName(filePath: string) {
  const normalized = filePath.replaceAll("\\", "/");
  return normalized.split("/").filter(Boolean).at(-1) ?? filePath;
}

function summarizeJsonArray(json: string, label: string) {
  try {
    const value: unknown = JSON.parse(json);
    if (Array.isArray(value)) return `${value.length} 个${label}`;
    return `配置不是${label}数组`;
  } catch {
    return "配置解析失败";
  }
}

function summarizeJsonObject(json: string) {
  try {
    const value: unknown = JSON.parse(json);
    if (!value || typeof value !== "object" || Array.isArray(value)) return "配置不是对象";
    const keys = Object.keys(value);
    return keys.length === 0 ? "空配置" : keys.slice(0, 4).join("、");
  } catch {
    return "配置解析失败";
  }
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function toggle<T>(items: T[], item: T) {
  return items.includes(item) ? items.filter((value) => value !== item) : [...items, item];
}

createRoot(document.getElementById("root")!).render(<App />);
