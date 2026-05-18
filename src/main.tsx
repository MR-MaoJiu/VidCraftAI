import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Archive,
  BookOpen,
  Boxes,
  Cloud,
  Clapperboard,
  Download,
  FileText,
  Film,
  FolderOpen,
  FolderPlus,
  History,
  KeyRound,
  MessageSquare,
  Loader2,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Sparkles,
  Upload,
  Users,
  Video
} from "lucide-react";
import type {
  AIModelConfig,
  AIProviderConfig,
  AppState,
  Asset,
  CollaborationRole,
  Project,
  ProjectWorkspace,
  ProviderKind,
  ReviewComment,
  SaveProviderInput,
  ScriptDocument,
  ScriptStreamEvent,
  ScriptVersion,
  StoryboardScene,
  StoryboardStreamEvent,
  SyncStatus,
  Timeline,
  VideoGenerationJob
} from "../shared/types";
import { getProviderKindMetadata, providerCatalog } from "../shared/providerCatalog";
import "./styles.css";

const providerKinds: ProviderKind[] = Object.keys(providerCatalog) as ProviderKind[];
const briefTemplates = [
  {
    name: "产品发布",
    brief: {
      topic: "面向中小团队的 AI 视频制片工作台发布短片",
      audience: "内容创作者、市场团队、创业公司负责人",
      durationSeconds: 60,
      platform: "抖音/视频号/B 站",
      style: "科技感、节奏紧凑、可信赖",
      constraints: "不要夸大功能；强调本地项目管理、AI 生成、素材整理、导出交付的完整流程；中文旁白。"
    }
  },
  {
    name: "品牌故事",
    brief: {
      topic: "一个独立创作者如何用 AI 把想法变成完整视频",
      audience: "短视频创作者、自由职业者、设计师",
      durationSeconds: 90,
      platform: "B 站/小红书",
      style: "温暖、纪实、轻剧情",
      constraints: "以真实工作流为主线，避免空泛口号；画面包含脚本、分镜、素材、时间线和导出过程。"
    }
  },
  {
    name: "教程讲解",
    brief: {
      topic: "3 分钟教会新用户配置 AI 厂商并生成第一支视频",
      audience: "第一次使用 VidCraftAI 的用户",
      durationSeconds: 180,
      platform: "B 站/知识教程",
      style: "清晰、步骤化、屏幕录制风格",
      constraints: "按步骤讲解：创建项目、配置厂商、同步模型、生成脚本、生成分镜、创建视频任务；不要使用不存在的按钮。"
    }
  }
] as const;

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
    if (["script", "storyboard", "settings"].includes(activeView)) {
      refresh().catch((error) => setNotice(String(error)));
    }
  }, [activeView]);

  useEffect(() => {
    if (!activeProjectId) {
      setWorkspace(null);
      return;
    }
    api().getProjectWorkspace(activeProjectId).then(setWorkspace).catch((error) => setNotice(String(error)));
  }, [activeProjectId]);

  const textModels = useMemo(() => state.models.filter((model) => model.capability === "text" && isEnabled(model.enabled)), [state.models]);
  const videoModels = useMemo(() => state.models.filter((model) => model.capability === "video" && isEnabled(model.enabled)), [state.models]);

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
            ["collaboration", "协作同步", Users],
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
            {activeView === "script" && <ScriptView workspace={workspace} providers={state.providers} models={state.models} textModels={textModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "storyboard" && <StoryboardView workspace={workspace} providers={state.providers} models={state.models} textModels={textModels} videoModels={videoModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "timeline" && <TimelineView workspace={workspace} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "collaboration" && <CollaborationView workspace={workspace} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
          </>
        )}
      </section>
    </main>
  );
}

function CollaborationView({ workspace, onChanged }: { workspace: ProjectWorkspace | null; onChanged(): void }) {
  const [config, setConfig] = useState({ endpointUrl: workspace?.syncConfig?.endpointUrl ?? "", authToken: "", enabled: Boolean(workspace?.syncConfig?.enabled) });
  const [member, setMember] = useState<{ displayName: string; email: string; role: CollaborationRole }>({ displayName: "", email: "", role: "editor" });
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setConfig({ endpointUrl: workspace?.syncConfig?.endpointUrl ?? "", authToken: "", enabled: Boolean(workspace?.syncConfig?.enabled) });
  }, [workspace?.project.id, workspace?.syncConfig?.endpointUrl, workspace?.syncConfig?.enabled]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能配置协作空间。" />;

  const saveConfig = async () => {
    setBusy("config");
    try {
      await api().saveProjectSyncConfig({
        projectId: workspace.project.id,
        endpointUrl: config.endpointUrl,
        authToken: config.authToken,
        enabled: config.enabled
      });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const addMember = async () => {
    setBusy("member");
    try {
      await api().addCollaborationMember({ projectId: workspace.project.id, ...member });
      setMember({ displayName: "", email: "", role: "editor" });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const runSync = async () => {
    setBusy("sync");
    try {
      await api().runProjectSync(workspace.project.id);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };

  const syncConfig = workspace.syncConfig;
  const syncStatus = syncConfig ? syncConfig.lastSyncStatus : "disabled";
  const pendingLocalEvents = workspace.collaborationEvents.filter((event) => event.action !== "syncCompleted").length;

  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><Cloud size={20} /> 云同步</h2>
        <p className="muted">云同步只在配置端点并手动执行后才会发起请求；本地协作事件会先落库，失败会保留错误信息。</p>
        <div className={`syncStatus ${syncStatus}`}>
          <strong>{syncStatusLabel(syncStatus)}</strong>
          <span>{syncConfig?.lastSyncMessage ?? "当前项目还没有云同步配置。"}</span>
        </div>
        <label>同步端点<input value={config.endpointUrl} onChange={(event) => setConfig({ ...config, endpointUrl: event.target.value })} placeholder="https://你的协作后端/sync" /></label>
        <label>访问令牌<input type="password" value={config.authToken} onChange={(event) => setConfig({ ...config, authToken: event.target.value })} placeholder="留空则沿用已保存令牌" /></label>
        <label className="checkboxLabel"><input type="checkbox" checked={config.enabled} onChange={(event) => setConfig({ ...config, enabled: event.target.checked })} /> 启用云同步</label>
        <div className="actions">
          <button className="primary" disabled={busy === "config" || (config.enabled && !config.endpointUrl)} onClick={saveConfig}>保存同步配置</button>
          <button disabled={busy === "sync" || !syncConfig?.enabled || !syncConfig.endpointUrl} onClick={runSync}><RefreshCw size={16} /> {busy === "sync" ? "同步中" : "手动同步"}</button>
        </div>
      </section>

      <section className="panel">
        <h2><Users size={20} /> 协作者</h2>
        <div className="row">
          <label>姓名<input value={member.displayName} onChange={(event) => setMember({ ...member, displayName: event.target.value })} /></label>
          <label>角色<select value={member.role} onChange={(event) => setMember({ ...member, role: event.target.value as CollaborationRole })}><option value="owner">owner</option><option value="editor">editor</option><option value="reviewer">reviewer</option><option value="viewer">viewer</option></select></label>
        </div>
        <label>邮箱<input value={member.email} onChange={(event) => setMember({ ...member, email: event.target.value })} /></label>
        <button className="primary" disabled={busy === "member" || !member.email} onClick={addMember}>添加协作者</button>
        {workspace.collaborators.length === 0 ? <EmptyState title="没有协作者" body="添加成员后只会写入本地协作者目录，云端状态以同步结果为准。" /> : (
          <div className="memberList">
            {workspace.collaborators.map((item) => (
              <article className="memberItem" key={item.id}>
                <div><strong>{item.displayName}</strong><span>{item.role}</span></div>
                <p>{item.email} · {item.status}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel wide">
        <h2>协作事件</h2>
        <div className="stats timelineStats">
          <Stat label="协作者" value={workspace.collaborators.length} />
          <Stat label="本地事件" value={workspace.collaborationEvents.length} />
          <Stat label="待确认事件" value={pendingLocalEvents} />
        </div>
        {workspace.collaborationEvents.length === 0 ? <EmptyState title="没有协作事件" body="成员、素材导入、导出任务和后续审核评论变更都会进入事件账本。" /> : (
          <div className="eventList">
            {workspace.collaborationEvents.map((event) => (
              <article className="eventItem" key={event.id}>
                <div><strong>{event.summary}</strong><span>{event.action}</span></div>
                <p>{event.targetType} · {formatDateTime(event.createdAt)}</p>
                {event.locatorJson && <code>{event.locatorJson}</code>}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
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
  const [importForm, setImportForm] = useState({ rootPath: "", name: "", aspectRatio: "16:9", frameRate: 30, targetPlatform: "未指定" });
  const [busy, setBusy] = useState<string | null>(null);
  const chooseDirectory = async () => {
    const result = await api().chooseDirectory();
    if (!result.canceled && result.path) {
      setForm({ ...form, rootPath: result.path });
    }
  };
  const chooseImportDirectory = async () => {
    const result = await api().chooseDirectory();
    if (!result.canceled && result.path) {
      setImportForm({ ...importForm, rootPath: result.path, name: importForm.name || fileName(result.path) });
    }
  };
  const create = async () => {
    setBusy("create");
    try {
      const project = await api().createProject(form);
      onCreated(project);
    } finally {
      setBusy(null);
    }
  };
  const importProject = async () => {
    setBusy("import");
    try {
      const project = await api().importProject(importForm);
      onCreated(project);
    } finally {
      setBusy(null);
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
        <button className="primary" disabled={busy === "create" || !form.name || !form.rootPath} onClick={create}>{busy === "create" ? <Loader2 className="spin" size={18} /> : <FolderPlus size={18} />} 创建项目</button>
      </section>
      <section className="panel">
        <h2>导入已有项目</h2>
        <p className="muted">选择已有项目根目录后只登记本地工作区，并补齐 assets、exports、logs 与默认时间线；不会扫描目录生成假素材。</p>
        <label>项目根目录
          <div className="inputAction">
            <input value={importForm.rootPath} readOnly placeholder="请选择已有项目目录" />
            <button type="button" onClick={chooseImportDirectory}>选择目录</button>
          </div>
        </label>
        <label>项目名称<input value={importForm.name} onChange={(event) => setImportForm({ ...importForm, name: event.target.value })} placeholder="默认使用目录名" /></label>
        <div className="row">
          <label>画幅<select value={importForm.aspectRatio} onChange={(event) => setImportForm({ ...importForm, aspectRatio: event.target.value })}><option>16:9</option><option>9:16</option><option>1:1</option></select></label>
          <label>帧率<input type="number" value={importForm.frameRate} onChange={(event) => setImportForm({ ...importForm, frameRate: Number(event.target.value) })} /></label>
        </div>
        <label>目标平台<input value={importForm.targetPlatform} onChange={(event) => setImportForm({ ...importForm, targetPlatform: event.target.value })} /></label>
        <button className="primary" disabled={busy === "import" || !importForm.rootPath} onClick={importProject}>{busy === "import" ? <Loader2 className="spin" size={18} /> : <FolderOpen size={18} />} 导入项目</button>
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
  const test = async (providerId: string) => {
    setBusy(providerId);
    try {
      await api().testProvider(providerId);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const syncModels = async (providerId: string) => {
    setBusy(`sync-${providerId}`);
    try {
      await api().syncProviderModels(providerId);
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
        <button className="primary" disabled={busy === "provider" || !provider.name || !provider.baseUrl} onClick={saveProvider}>保存厂商</button>
      </section>
      <section className="panel">
        <h2>模型同步</h2>
        {providers.length === 0 ? <EmptyState title="没有 AI 厂商" body="先保存厂商配置，再添加模型。" /> : (
          <div className="syncModelList">
            {providers.map((item) => (
              <article className="syncModelItem" key={item.id}>
                <div>
                  <strong>{item.name}</strong>
                  <span>{providerCatalog[item.kind].displayName}</span>
                </div>
                <p>{models.filter((model) => model.providerId === item.id).length} 个已同步模型</p>
                <button disabled={busy === `sync-${item.id}`} onClick={() => syncModels(item.id)}>{busy === `sync-${item.id}` ? "同步中" : "同步模型"}</button>
              </article>
            ))}
          </div>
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

function ScriptView({ workspace, providers, models, textModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; models: AIModelConfig[]; textModels: AIModelConfig[]; onChanged(): void }) {
  const [brief, setBrief] = useState({ topic: "", audience: "", durationSeconds: 60, platform: "", style: "", constraints: "" });
  const [providerId, setProviderId] = useState("");
  const [modelConfigId, setModelConfigId] = useState("");
  const [busy, setBusy] = useState<"generate" | "save" | "revise" | "restore" | null>(null);
  const [streamRequestId, setStreamRequestId] = useState("");
  const [streamText, setStreamText] = useState("");
  const [streamError, setStreamError] = useState("");
  const [selectedScriptId, setSelectedScriptId] = useState("");
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [revisionInstruction, setRevisionInstruction] = useState("");

  const selectedScript = workspace?.scripts.find((script) => script.id === selectedScriptId) ?? workspace?.scripts[0] ?? null;
  const selectedVersions = selectedScript
    ? workspace?.scriptVersions.filter((version) => version.scriptId === selectedScript.id) ?? []
    : [];

  useEffect(() => {
    const unsubscribe = api().onScriptStreamEvent((event: ScriptStreamEvent) => {
      if (!streamRequestId || event.requestId !== streamRequestId) return;
      if (event.type === "chunk") setStreamText((current) => current + event.delta);
      if (event.type === "failed") setStreamError(event.message);
      if (event.type === "completed") {
        setStreamText(event.script.body);
        setSelectedScriptId(event.script.id);
      }
    });
    return unsubscribe;
  }, [streamRequestId]);

  useEffect(() => {
    if (!selectedScript) return;
    if (!selectedScriptId) setSelectedScriptId(selectedScript.id);
    if (!editing) {
      setEditTitle(selectedScript.title);
      setEditBody(selectedScript.body);
    }
  }, [selectedScript, selectedScriptId, editing]);

  const generate = async () => {
    if (!workspace) return;
    const selectedModel = textModels.find((item) => item.id === modelConfigId) ?? textModels[0];
    if (!selectedModel) return;
    const requestId = createRequestId();
    setBusy("generate");
    setStreamRequestId(requestId);
    setStreamText("");
    setStreamError("");
    try {
      const script = await api().generateScriptStream({ requestId, projectId: workspace.project.id, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, brief: { ...brief, projectId: workspace.project.id } });
      setSelectedScriptId(script.id);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const saveManualEdit = async () => {
    if (!selectedScript) return;
    setBusy("save");
    try {
      await api().updateScript({
        scriptId: selectedScript.id,
        title: editTitle,
        body: editBody,
        changeSummary: "手动保存脚本修改。"
      });
      setEditing(false);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const reviseWithAI = async () => {
    if (!selectedScript) return;
    const selectedModel = textModels.find((item) => item.id === modelConfigId) ?? textModels[0];
    if (!selectedModel || !revisionInstruction.trim()) return;
    const requestId = createRequestId();
    setBusy("revise");
    setStreamRequestId(requestId);
    setStreamText("");
    setStreamError("");
    try {
      await api().reviseScript({
        requestId,
        scriptId: selectedScript.id,
        providerId: selectedModel.providerId,
        modelConfigId: selectedModel.id,
        instruction: revisionInstruction
      });
      setEditing(false);
      setRevisionInstruction("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const restoreVersion = async (version: ScriptVersion) => {
    if (!selectedScript) return;
    setBusy("restore");
    try {
      await api().restoreScriptVersion(selectedScript.id, version.id);
      setEditing(false);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能生成脚本。" />;
  if (textModels.length === 0) return <EmptyState title="未配置可用文本模型" body={textModelEmptyBody(models)} />;
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><Sparkles size={20} /> 脚本生成</h2>
        <ProviderModelPicker providers={providers} models={textModels} providerId={providerId} modelId={modelConfigId} setProviderId={setProviderId} setModelId={setModelConfigId} />
        <div className="templateRow" aria-label="脚本模板">
          {briefTemplates.map((template) => (
            <button key={template.name} type="button" onClick={() => setBrief(template.brief)}>{template.name}</button>
          ))}
        </div>
        <label>主题<input value={brief.topic} onChange={(event) => setBrief({ ...brief, topic: event.target.value })} placeholder="例如：AI 视频工具发布短片 / 新品种草视频 / 城市旅行宣传片" /></label>
        <label>受众<input value={brief.audience} onChange={(event) => setBrief({ ...brief, audience: event.target.value })} placeholder="例如：短视频创作者、品牌市场团队、第一次使用产品的新用户" /></label>
        <div className="row">
          <label>时长<input type="number" value={brief.durationSeconds} onChange={(event) => setBrief({ ...brief, durationSeconds: Number(event.target.value) })} placeholder="60" /></label>
          <label>平台<input value={brief.platform} onChange={(event) => setBrief({ ...brief, platform: event.target.value })} placeholder="抖音/视频号/B 站/小红书" /></label>
        </div>
        <label>风格<input value={brief.style} onChange={(event) => setBrief({ ...brief, style: event.target.value })} placeholder="例如：科技感、温暖纪实、快节奏、电影感、教程式" /></label>
        <label>约束<textarea value={brief.constraints} onChange={(event) => setBrief({ ...brief, constraints: event.target.value })} placeholder="例如：不要夸大功能；必须包含开场钩子、核心卖点、使用场景和结尾行动号召；中文旁白。" /></label>
        <button className="primary" disabled={Boolean(busy) || textModels.length === 0 || !brief.topic} onClick={generate}>{busy === "generate" ? <Loader2 className="spin" size={16} /> : <Sparkles size={16} />} {busy === "generate" ? "生成中" : "流式生成脚本"}</button>
        {(busy === "generate" || streamText || streamError) && (
          <div className="streamBox">
            <div><strong>实时输出</strong><span>{streamError || "AI 返回内容会逐段写入，完成后自动保存为版本。"}</span></div>
            <MarkdownReader body={streamText || "等待模型返回..."} />
          </div>
        )}
      </section>
      <section className="panel">
        <div className="documentHeader">
          <h2>脚本文档</h2>
          {selectedScript && <span>{selectedVersions.length} 个版本</span>}
        </div>
        {workspace.scripts.length === 0 ? (
          <EmptyState title="没有脚本" body="生成成功后，AI 返回内容会保存在这里。" />
        ) : (
          <div className="scriptWorkspace">
            <div className="scriptTabs">
              {workspace.scripts.map((script) => (
                <button className={script.id === selectedScript?.id ? "selected" : ""} key={script.id} onClick={() => { setSelectedScriptId(script.id); setEditing(false); }}>
                  <FileText size={15} /> {script.title}
                </button>
              ))}
            </div>
            {selectedScript && (
              <article className="document">
                <div className="documentToolbar">
                  <div>
                    <h3>{selectedScript.title}</h3>
                    <span>更新于 {formatDateTime(selectedScript.updatedAt)}</span>
                  </div>
                  <div className="actions">
                    <button onClick={() => setEditing((value) => !value)}><Pencil size={15} /> {editing ? "阅读" : "编辑"}</button>
                    <button disabled={busy === "save" || !editing} onClick={saveManualEdit}><Save size={15} /> 保存</button>
                  </div>
                </div>
                {editing ? (
                  <div className="editorStack">
                    <label>标题<input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} /></label>
                    <label>Markdown 正文<textarea className="scriptEditor" value={editBody} onChange={(event) => setEditBody(event.target.value)} /></label>
                  </div>
                ) : (
                  <MarkdownReader body={selectedScript.body} />
                )}
              </article>
            )}
            {selectedScript && (
              <div className="scriptTools">
                <section>
                  <h3><Sparkles size={16} /> AI 修改</h3>
                  <ProviderModelPicker providers={providers} models={textModels} providerId={providerId} modelId={modelConfigId} setProviderId={setProviderId} setModelId={setModelConfigId} />
                  <label>修改要求<textarea value={revisionInstruction} onChange={(event) => setRevisionInstruction(event.target.value)} placeholder="例如：把开头改得更有冲突感；压缩到 45 秒；补充镜头建议；保持 Markdown 结构。" /></label>
                  <button className="primary" disabled={busy === "revise" || !revisionInstruction.trim()} onClick={reviseWithAI}>{busy === "revise" ? <Loader2 className="spin" size={16} /> : <Sparkles size={16} />} AI 修改并保存新版本</button>
                </section>
                <section>
                  <h3><History size={16} /> 版本历史</h3>
                  <div className="versionList">
                    {selectedVersions.map((version) => (
                      <article className="versionItem" key={version.id}>
                        <div>
                          <strong>v{version.versionNumber} · {versionSourceLabel(version.source)}</strong>
                          <span>{formatDateTime(version.createdAt)}</span>
                        </div>
                        <p>{version.changeSummary ?? "未填写修改说明。"}</p>
                        <button disabled={busy === "restore" || version.versionNumber === selectedVersions[0]?.versionNumber} onClick={() => restoreVersion(version)}><RotateCcw size={14} /> 恢复</button>
                      </article>
                    ))}
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function MarkdownReader({ body }: { body: string }) {
  const nodes: React.ReactNode[] = [];
  const lines = body.split(/\r?\n/);
  let code: string[] = [];
  let inCode = false;
  let paragraph: string[] = [];
  let list: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    nodes.push(<p key={`p-${nodes.length}`}>{paragraph.join(" ")}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (list.length === 0) return;
    nodes.push(<ul key={`ul-${nodes.length}`}>{list.map((item, index) => <li key={index}>{item}</li>)}</ul>);
    list = [];
  };

  lines.forEach((line) => {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        nodes.push(<pre key={`code-${nodes.length}`}>{code.join("\n")}</pre>);
        code = [];
      } else {
        flushParagraph();
        flushList();
      }
      inCode = !inCode;
      return;
    }
    if (inCode) {
      code.push(line);
      return;
    }
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      return;
    }
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      const text = heading[2];
      nodes.push(level === 1 ? <h1 key={`h-${nodes.length}`}>{text}</h1> : level === 2 ? <h2 key={`h-${nodes.length}`}>{text}</h2> : <h3 key={`h-${nodes.length}`}>{text}</h3>);
      return;
    }
    const bullet = trimmed.match(/^[-*]\s+(.+)$/);
    if (bullet) {
      flushParagraph();
      list.push(bullet[1]);
      return;
    }
    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      nodes.push(<blockquote key={`q-${nodes.length}`}>{trimmed.replace(/^>\s?/, "")}</blockquote>);
      return;
    }
    flushList();
    paragraph.push(trimmed);
  });
  flushParagraph();
  flushList();
  if (inCode && code.length > 0) nodes.push(<pre key={`code-${nodes.length}`}>{code.join("\n")}</pre>);
  return <div className="markdownReader">{nodes.length > 0 ? nodes : <p>暂无内容。</p>}</div>;
}

function StoryboardView({ workspace, providers, models, textModels, videoModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; models: AIModelConfig[]; textModels: AIModelConfig[]; videoModels: AIModelConfig[]; onChanged(): void }) {
  const [textProviderId, setTextProviderId] = useState("");
  const [textModelId, setTextModelId] = useState("");
  const [videoProviderId, setVideoProviderId] = useState("");
  const [videoModelId, setVideoModelId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [streamRequestId, setStreamRequestId] = useState("");
  const [streamText, setStreamText] = useState("");
  const [streamError, setStreamError] = useState("");
  const [editingSceneId, setEditingSceneId] = useState("");
  const [sceneDraft, setSceneDraft] = useState<UpdateSceneDraft | null>(null);

  useEffect(() => {
    const unsubscribe = api().onStoryboardStreamEvent((event: StoryboardStreamEvent) => {
      if (!streamRequestId || event.requestId !== streamRequestId) return;
      if (event.type === "chunk") setStreamText((current) => current + event.delta);
      if (event.type === "failed") setStreamError(event.message);
      if (event.type === "completed") setStreamError("");
    });
    return unsubscribe;
  }, [streamRequestId]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目。" />;
  const generateStoryboard = async () => {
    const script = workspace.scripts[0];
    if (!script) return;
    const selectedModel = textModels.find((item) => item.id === textModelId) ?? textModels[0];
    if (!selectedModel) return;
    const requestId = createRequestId();
    setBusy("storyboard");
    setStreamRequestId(requestId);
    setStreamText("");
    setStreamError("");
    try {
      await api().generateStoryboardStream({ requestId, projectId: workspace.project.id, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, scriptId: script.id });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const createVideoJob = async (sceneId: string) => {
    const selectedModel = videoModels.find((item) => item.id === videoModelId) ?? videoModels[0];
    if (!selectedModel) return;
    setBusy(sceneId);
    try {
      await api().createVideoJob({ projectId: workspace.project.id, sceneId, providerId: selectedModel.providerId, modelConfigId: selectedModel.id });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const startEditScene = (scene: StoryboardScene) => {
    setEditingSceneId(scene.id);
    setSceneDraft({
      title: scene.title,
      description: scene.description,
      shotType: scene.shotType,
      cameraMove: scene.cameraMove,
      durationSeconds: scene.durationSeconds,
      videoPrompt: scene.videoPrompt,
      audioPrompt: scene.audioPrompt
    });
  };
  const saveScene = async (scene: StoryboardScene) => {
    if (!sceneDraft) return;
    setBusy(`edit:${scene.id}`);
    try {
      await api().updateStoryboardScene({
        sceneId: scene.id,
        ...sceneDraft,
        changeSummary: "手动保存分镜修改。"
      });
      setEditingSceneId("");
      setSceneDraft(null);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack">
      <section className="panel">
        <h2>分镜生成</h2>
        {workspace.scripts.length === 0 ? <EmptyState title="没有脚本" body="先生成或导入脚本。" /> : textModels.length === 0 ? <EmptyState title="未配置可用文本模型" body={textModelEmptyBody(models)} /> : (
          <>
            <ProviderModelPicker providers={providers} models={textModels} providerId={textProviderId} modelId={textModelId} setProviderId={setTextProviderId} setModelId={setTextModelId} />
            <button className="primary" disabled={busy === "storyboard" || textModels.length === 0} onClick={generateStoryboard}>{busy === "storyboard" ? <Loader2 className="spin" size={16} /> : <Sparkles size={16} />} 流式生成分镜</button>
            {(busy === "storyboard" || streamText || streamError) && (
              <div className="streamBox">
                <div><strong>分镜实时输出</strong><span>{streamError || "模型输出会先实时展示，完整 JSON 校验通过后才写入数据库。"}</span></div>
                <pre>{streamText || "等待模型返回..."}</pre>
              </div>
            )}
          </>
        )}
      </section>
      <section className="panel">
        <h2>视频生成模型</h2>
        {videoModels.length === 0 ? <EmptyState title="未配置视频模型" body="请在 AI 设置中添加 video 模型；这里不会出现假视频按钮。" /> : <ProviderModelPicker providers={providers} models={videoModels} providerId={videoProviderId} modelId={videoModelId} setProviderId={setVideoProviderId} setModelId={setVideoModelId} />}
      </section>
      <section className="storyboard">
        {workspace.scenes.length === 0 ? <EmptyState title="没有分镜" body="分镜会来自 AI 输出并落库。" /> : workspace.scenes.map((scene) => (
          <article className={`scene ${busy === scene.id ? "videoSubmitting" : ""}`} key={scene.id}>
            {editingSceneId === scene.id && sceneDraft ? (
              <div className="sceneEditor">
                <label>标题<input value={sceneDraft.title} onChange={(event) => setSceneDraft({ ...sceneDraft, title: event.target.value })} /></label>
                <label>画面描述<textarea value={sceneDraft.description} onChange={(event) => setSceneDraft({ ...sceneDraft, description: event.target.value })} /></label>
                <div className="row">
                  <label>景别<input value={sceneDraft.shotType} onChange={(event) => setSceneDraft({ ...sceneDraft, shotType: event.target.value })} /></label>
                  <label>运镜<input value={sceneDraft.cameraMove} onChange={(event) => setSceneDraft({ ...sceneDraft, cameraMove: event.target.value })} /></label>
                </div>
                <label>时长<input type="number" value={sceneDraft.durationSeconds} onChange={(event) => setSceneDraft({ ...sceneDraft, durationSeconds: Number(event.target.value) })} /></label>
                <label>视频提示词<textarea value={sceneDraft.videoPrompt} onChange={(event) => setSceneDraft({ ...sceneDraft, videoPrompt: event.target.value })} /></label>
                <label>音频提示词<textarea value={sceneDraft.audioPrompt} onChange={(event) => setSceneDraft({ ...sceneDraft, audioPrompt: event.target.value })} /></label>
                <div className="actions">
                  <button disabled={busy === `edit:${scene.id}`} onClick={() => saveScene(scene)}><Save size={15} /> 保存分镜</button>
                  <button onClick={() => { setEditingSceneId(""); setSceneDraft(null); }}>取消</button>
                </div>
              </div>
            ) : (
              <>
                <div><span>{scene.sceneNumber}</span><h3>{scene.title}</h3><p>{scene.description}</p></div>
                <dl><dt>景别</dt><dd>{scene.shotType}</dd><dt>运镜</dt><dd>{scene.cameraMove}</dd><dt>时长</dt><dd>{scene.durationSeconds}s</dd><dt>版本</dt><dd>{sceneVersionCount(workspace, scene.id)} 个</dd></dl>
                <pre>{scene.videoPrompt}</pre>
                <div className="actions">
                  <button onClick={() => startEditScene(scene)}><Pencil size={15} /> 编辑分镜</button>
                  <button disabled={videoModels.length === 0 || busy === scene.id} onClick={() => createVideoJob(scene.id)}>{busy === scene.id ? <Loader2 className="spin" size={16} /> : <Play size={16} />} {busy === scene.id ? "提交中" : "生成视频任务"}</button>
                </div>
              </>
            )}
          </article>
        ))}
      </section>
    </div>
  );
}

type UpdateSceneDraft = Pick<StoryboardScene, "title" | "description" | "shotType" | "cameraMove" | "durationSeconds" | "videoPrompt" | "audioPrompt">;

function sceneVersionCount(workspace: ProjectWorkspace, sceneId: string) {
  return workspace.sceneVersions.filter((version) => version.sceneId === sceneId).length;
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
  const providerIdsWithModels = new Set(models.map((model) => model.providerId));
  const availableProviders = providers.filter((provider) => providerIdsWithModels.has(provider.id));
  const visibleModels = providerId ? models.filter((model) => model.providerId === providerId) : models;

  useEffect(() => {
    const selectedModel = models.find((item) => item.id === modelId);
    if (selectedModel && selectedModel.providerId === providerId) return;

    const defaultModel = providerId
      ? models.find((item) => item.providerId === providerId)
      : models[0];
    if (!defaultModel) {
      if (providerId) setProviderId("");
      if (modelId) setModelId("");
      return;
    }

    if (providerId !== defaultModel.providerId) setProviderId(defaultModel.providerId);
    if (modelId !== defaultModel.id) setModelId(defaultModel.id);
  }, [models, providerId, modelId, setProviderId, setModelId]);

  return (
    <div className="row">
      <label>厂商<select value={providerId} onChange={(event) => { setProviderId(event.target.value); setModelId(""); }}>{availableProviders.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}</select></label>
      <label>模型<select value={modelId} onChange={(event) => setModelId(event.target.value)}>{visibleModels.map((model) => <option key={model.id} value={model.id}>{model.modelId}</option>)}</select></label>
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

function versionSourceLabel(source: ScriptVersion["source"]) {
  const labels: Record<ScriptVersion["source"], string> = {
    generated: "AI 生成",
    manual: "手动修改",
    ai_revision: "AI 修改",
    restore: "版本恢复"
  };
  return labels[source];
}

function createRequestId() {
  return globalThis.crypto?.randomUUID?.() ?? `request-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isEnabled(value: number | boolean | string) {
  return value === true || value === 1 || value === "1";
}

function textModelEmptyBody(models: AIModelConfig[]) {
  if (models.length === 0) return "当前没有任何模型配置。请在 AI 设置中添加 capability 为 text 的模型。";
  const summary = models
    .slice(0, 5)
    .map((model) => `${model.modelId}(${model.capability}，${isEnabled(model.enabled) ? "启用" : "停用"})`)
    .join("、");
  return `脚本和分镜拆解只能使用 capability 为 text 且已启用的模型。当前模型：${summary}`;
}

function syncStatusLabel(status: SyncStatus) {
  const labels: Record<SyncStatus, string> = {
    disabled: "未启用云同步",
    idle: "等待同步",
    syncing: "同步中",
    ok: "同步成功",
    failed: "同步失败"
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

createRoot(document.getElementById("root")!).render(<App />);
