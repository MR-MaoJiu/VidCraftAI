import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import CalendarTimeline, { TimelineHeaders, SidebarHeader, DateHeader, TimelineMarkers, CustomMarker } from "react-calendar-timeline";
import type { Id, TimelineGroupBase, TimelineItemBase } from "react-calendar-timeline";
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
  HelpCircle,
  History,
  KeyRound,
  Lock,
  MessageSquare,
  Loader2,
  Pause,
  Pencil,
  Pin,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Settings,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  Users,
  Video,
  X,
  Redo2
} from "lucide-react";
import type {
  AICapability,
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
  SaveModelInput,
  ScriptDocument,
  ScriptStreamEvent,
  ScriptVersion,
  StoryboardScene,
  StoryboardStreamEvent,
  SyncStatus,
  Timeline,
  TimelineTrackType,
  CharacterProfile,
  VidCraftApi,
  VideoGenerationJob
} from "../shared/types";
import { getProviderKindMetadata, providerCatalog } from "../shared/providerCatalog";
import { normalizeTimelineTransition, timelineTransitionDurationSeconds, timelineTransitionLabel, timelineTransitions } from "../shared/timelineTransitions";
import "react-calendar-timeline/dist/style.css";
import "./styles.css";

const providerKinds: ProviderKind[] = Object.keys(providerCatalog) as ProviderKind[];
const modelCapabilities: AICapability[] = ["text", "image", "video", "speech", "music", "transcription", "visionAnalysis"];

type ModelDraft = {
  id?: string;
  providerId: string;
  modelId: string;
  capability: AICapability;
  defaultParamsJson: string;
  maxDurationSeconds: string;
  maxResolution: string;
  priceMetadataJson: string;
  enabled: boolean;
};

const emptyModelDraft: ModelDraft = {
  providerId: "",
  modelId: "",
  capability: "text",
  defaultParamsJson: "{}",
  maxDurationSeconds: "",
  maxResolution: "",
  priceMetadataJson: "{}",
  enabled: true
};

function modelToDraft(model: AIModelConfig): ModelDraft {
  return {
    id: model.id,
    providerId: model.providerId,
    modelId: model.modelId,
    capability: model.capability,
    defaultParamsJson: model.defaultParamsJson || "{}",
    maxDurationSeconds: model.maxDurationSeconds == null ? "" : String(model.maxDurationSeconds),
    maxResolution: model.maxResolution ?? "",
    priceMetadataJson: model.priceMetadataJson || "{}",
    enabled: isEnabled(model.enabled)
  };
}

function parseJsonRecord(source: string, label: string): Record<string, unknown> {
  const value = JSON.parse(source);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label} 必须是 JSON 对象。`);
  return value as Record<string, unknown>;
}

function providerToInput(provider: AIProviderConfig): SaveProviderInput {
  return {
    id: provider.id,
    name: provider.name,
    kind: provider.kind,
    baseUrl: provider.baseUrl,
    officialUrl: provider.officialUrl,
    consoleUrl: provider.consoleUrl,
    pricingUrl: provider.pricingUrl,
    billingNotes: provider.billingNotes,
    apiKey: "",
    capabilities: safeCapabilityList(provider.capabilitiesJson),
    enabled: isEnabled(provider.enabled)
  };
}

function safeCapabilityList(source: string): AICapability[] {
  try {
    const value = JSON.parse(source);
    if (!Array.isArray(value)) return ["text", "image", "video"];
    return value.filter((item): item is AICapability => modelCapabilities.includes(item as AICapability));
  } catch {
    return ["text", "image", "video"];
  }
}

function api() {
  if (!window.vidcraft) throw new Error("Electron IPC 未就绪。");
  return window.vidcraft;
}

type StoryboardGenerationState = {
  projectId: string | null;
  running: boolean;
  requestId: string;
  showStream: boolean;
  streamText: string;
  streamError: string;
};

const emptyStoryboardGeneration: StoryboardGenerationState = {
  projectId: null,
  running: false,
  requestId: "",
  showStream: false,
  streamText: "",
  streamError: ""
};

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
  const [guideOpen, setGuideOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"ai" | "collaboration">("ai");
  const [projectMenu, setProjectMenu] = useState<{ project: Project; x: number; y: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [storyboardGeneration, setStoryboardGeneration] = useState<StoryboardGenerationState>(emptyStoryboardGeneration);

  const refresh = async () => {
    const appState = await api().getAppState();
    setState(appState);
    if (!activeProjectId && appState.projects[0]) setActiveProjectId(appState.projects[0].id);
  };

  useEffect(() => {
    refresh().finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (["world", "characters", "episodes", "script", "storyboard", "timeline"].includes(activeView)) {
      refresh().catch((error) => setNotice(String(error)));
    }
  }, [activeView]);

  useEffect(() => {
    const unsubscribe = api().onStoryboardStreamEvent((event: StoryboardStreamEvent) => {
      setStoryboardGeneration((current) => {
        if (!current.requestId || event.requestId !== current.requestId) return current;
        if (event.type === "chunk") return { ...current, showStream: true, streamText: current.streamText + event.delta };
        if (event.type === "failed") return { ...current, running: false, showStream: true, streamError: event.message };
        return { ...current, showStream: false, streamText: "", streamError: "" };
      });
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!activeProjectId) {
      setWorkspace(null);
      return;
    }
    let cancelled = false;
    setWorkspace(null);
    api().getProjectWorkspace(activeProjectId)
      .then((nextWorkspace) => {
        if (!cancelled) setWorkspace(nextWorkspace);
      })
      .catch((error) => {
        if (!cancelled) setNotice(String(error));
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId]);

  const textModels = useMemo(() => state.models.filter((model) => model.capability === "text" && isEnabled(model.enabled)), [state.models]);
  const videoModels = useMemo(() => state.models.filter((model) => model.capability === "video" && isEnabled(model.enabled)), [state.models]);
  const imageModels = useMemo(() => state.models.filter((model) => model.capability === "image" && isEnabled(model.enabled)), [state.models]);

  const selectedProject = state.projects.find((project) => project.id === activeProjectId) ?? null;
  const currentWorkspace = workspace?.project.id === activeProjectId ? workspace : null;
  const reloadProjectsAfterProjectMutation = async (preferredProjectId: string | null) => {
    const appState = await api().getAppState();
    setState(appState);
    const nextProjectId = preferredProjectId && appState.projects.some((project) => project.id === preferredProjectId)
      ? preferredProjectId
      : appState.projects[0]?.id ?? null;
    setActiveProjectId(nextProjectId);
    if (!nextProjectId) setWorkspace(null);
  };
  const toggleProjectPinned = async (project: Project) => {
    setProjectMenu(null);
    try {
      await api().setProjectPinned(project.id, !project.pinnedAt);
      await reloadProjectsAfterProjectMutation(activeProjectId);
    } catch (error) {
      setNotice(`项目置顶操作失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const deleteProjectFromList = async (project: Project, deleteFiles: boolean) => {
    setProjectMenu(null);
    const message = deleteFiles
      ? `确定删除项目「${project.name}」并清空本地目录吗？\n\n${project.rootPath}`
      : `确定从项目列表删除「${project.name}」吗？项目文件会保留在本地目录。`;
    if (!window.confirm(message)) return;
    try {
      await api().deleteProject({ projectId: project.id, deleteFiles });
      await reloadProjectsAfterProjectMutation(project.id === activeProjectId ? null : activeProjectId);
    } catch (error) {
      setNotice(`项目删除失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return (
    <main className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brandMark"><Clapperboard size={22} /></div>
          <div>
            <div className="brandTitle">
              <strong>VidCraftAI</strong>
              <button type="button" className="helpButton" aria-label="打开使用说明" onClick={() => setGuideOpen(true)}><HelpCircle size={16} /></button>
            </div>
            <span>AI 视频制片工作台</span>
          </div>
        </div>
        <nav>
          {[
            ["newProject", "新项目", FolderPlus],
            ["overview", "项目总览", Boxes],
            ["world", "世界观", BookOpen],
            ["characters", "角色库", Users],
            ["episodes", "单集规划", Clapperboard],
            ["script", "策划脚本", FileText],
            ["storyboard", "分镜视频", Video],
            ["timeline", "时间线", Film]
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
            <button
              key={project.id}
              className={[
                "project",
                project.id === activeProjectId ? "activeProject" : "",
                project.pinnedAt ? "pinnedProject" : ""
              ].filter(Boolean).join(" ")}
              onClick={() => {
                setProjectMenu(null);
                setWorkspace(null);
                setActiveProjectId(project.id);
              }}
              onContextMenu={(event) => {
                event.preventDefault();
                setProjectMenu({ project, x: event.clientX, y: event.clientY });
              }}
            >
              <strong>{project.name}{project.pinnedAt && <span className="pinBadge"><Pin size={12} /> 置顶</span>}</strong>
              <span>{project.pinnedAt ? "置顶 · " : ""}{project.targetPlatform} · {project.aspectRatio}</span>
            </button>
          ))}
        </section>
        <div className="sidebarFooter">
          <button type="button" className="globalSettingsButton" aria-label="打开全局设置" onClick={() => setSettingsOpen(true)}><Settings size={18} /> 设置</button>
        </div>
      </aside>
      <section className="content">
        <header className="topbar">
          <div>
            <h1>{selectedProject ? selectedProject.name : "创建第一个项目"}</h1>
            <p>{selectedProject ? `${selectedProject.rootPath} · ${selectedProject.frameRate}fps` : "没有项目时不显示任何示例内容。"}</p>
          </div>
        </header>
        {notice && <div className="notice" onClick={() => setNotice(null)}>{notice}</div>}
        {guideOpen && <GuideDialog onClose={() => setGuideOpen(false)} />}
        {settingsOpen && (
          <GlobalSettingsDialog
            activeTab={settingsTab}
            providers={state.providers}
            models={state.models}
            workspace={currentWorkspace}
            onTabChange={setSettingsTab}
            onClose={() => setSettingsOpen(false)}
            onGlobalChanged={refresh}
            onWorkspaceChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)}
          />
        )}
        {loading ? <Loading /> : (
          <>
            {activeView === "overview" && <Overview state={state} workspace={currentWorkspace} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "newProject" && <NewProjectView state={state} onCreated={async (project) => { await refresh(); setActiveProjectId(project.id); setActiveView("overview"); }} />}
            {activeView === "world" && <WorldView workspace={currentWorkspace} providers={state.providers} textModels={textModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "characters" && <CharactersView workspace={currentWorkspace} providers={state.providers} textModels={textModels} imageModels={imageModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "episodes" && <EpisodesView workspace={currentWorkspace} providers={state.providers} textModels={textModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "script" && <ScriptView workspace={currentWorkspace} providers={state.providers} models={state.models} textModels={textModels} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "storyboard" && <StoryboardView workspace={currentWorkspace} providers={state.providers} models={state.models} textModels={textModels} videoModels={videoModels} generation={storyboardGeneration} setGeneration={setStoryboardGeneration} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
            {activeView === "timeline" && <TimelineView workspace={currentWorkspace} onChanged={() => activeProjectId && api().getProjectWorkspace(activeProjectId).then(setWorkspace)} />}
          </>
        )}
      </section>
      {projectMenu && (
        <ProjectContextMenu
          project={projectMenu.project}
          x={projectMenu.x}
          y={projectMenu.y}
          onClose={() => setProjectMenu(null)}
          onTogglePinned={() => toggleProjectPinned(projectMenu.project)}
          onDelete={() => deleteProjectFromList(projectMenu.project, false)}
          onDeleteFiles={() => deleteProjectFromList(projectMenu.project, true)}
        />
      )}
    </main>
  );
}

function ProjectContextMenu({
  project,
  x,
  y,
  onClose,
  onTogglePinned,
  onDelete,
  onDeleteFiles
}: {
  project: Project;
  x: number;
  y: number;
  onClose(): void;
  onTogglePinned(): void;
  onDelete(): void;
  onDeleteFiles(): void;
}) {
  return (
    <div className="projectContextLayer" role="presentation" onClick={onClose} onContextMenu={(event) => { event.preventDefault(); onClose(); }}>
      <div className="projectContextMenu" role="menu" aria-label={`${project.name} 项目操作`} style={{ left: x, top: y }} onClick={(event) => event.stopPropagation()}>
        <button type="button" role="menuitem" onClick={onTogglePinned}><Pin size={15} /> {project.pinnedAt ? "取消置顶" : "置顶项目"}</button>
        <button type="button" role="menuitem" onClick={onDelete}><Trash2 size={15} /> 删除项目</button>
        <button type="button" role="menuitem" className="danger" onClick={onDeleteFiles}><Trash2 size={15} /> 删除并清空文件</button>
      </div>
    </div>
  );
}

function GlobalSettingsDialog({
  activeTab,
  providers,
  models,
  workspace,
  onTabChange,
  onClose,
  onGlobalChanged,
  onWorkspaceChanged
}: {
  activeTab: "ai" | "collaboration";
  providers: AIProviderConfig[];
  models: AIModelConfig[];
  workspace: ProjectWorkspace | null;
  onTabChange(tab: "ai" | "collaboration"): void;
  onClose(): void;
  onGlobalChanged(): void;
  onWorkspaceChanged(): void;
}) {
  return (
    <div className="dialogBackdrop settingsBackdrop" role="presentation" onClick={onClose}>
      <section className="settingsDialog" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(event) => event.stopPropagation()}>
        <div className="dialogHeader">
          <div>
            <h2 id="settings-title"><Settings size={20} /> 全局设置</h2>
            <p className="muted">这里放置非创作流程配置。AI 厂商和模型是应用级配置，不绑定单个项目。</p>
          </div>
          <button type="button" className="iconButton" aria-label="关闭设置" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="settingsBody">
          <div className="settingsTabs" role="tablist" aria-label="非创作设置">
            <button className={activeTab === "ai" ? "active" : ""} role="tab" aria-selected={activeTab === "ai"} onClick={() => onTabChange("ai")}><KeyRound size={16} /> AI 设置</button>
            <button className={activeTab === "collaboration" ? "active" : ""} role="tab" aria-selected={activeTab === "collaboration"} onClick={() => onTabChange("collaboration")}><Users size={16} /> 协作同步</button>
          </div>
          <div className="settingsPanel">
            {activeTab === "ai" && <SettingsView providers={providers} models={models} onChanged={onGlobalChanged} />}
            {activeTab === "collaboration" && <CollaborationView workspace={workspace} onChanged={onWorkspaceChanged} />}
          </div>
        </div>
      </section>
    </div>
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
          <label>姓名<input value={member.displayName} onChange={(event) => setMember({ ...member, displayName: event.target.value })} placeholder="例如：剪辑同事 / 审核老师 / 制片负责人" /></label>
          <label>角色<select value={member.role} onChange={(event) => setMember({ ...member, role: event.target.value as CollaborationRole })}><option value="owner">owner</option><option value="editor">editor</option><option value="reviewer">reviewer</option><option value="viewer">viewer</option></select></label>
        </div>
        <label>邮箱<input value={member.email} onChange={(event) => setMember({ ...member, email: event.target.value })} placeholder="例如：reviewer@example.com" /></label>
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

function WorldView({ workspace, providers, textModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; textModels: AIModelConfig[]; onChanged(): void }) {
  const [draft, setDraft] = useState({ title: "", logline: "", genre: "", worldRules: "", visualStyle: "", narrativeTone: "", constraints: "" });
  const [providerId, setProviderId] = useState("");
  const [modelId, setModelId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const bible = workspace?.seriesBible;
    setDraft({
      title: bible?.title ?? "",
      logline: bible?.logline ?? "",
      genre: bible?.genre ?? "",
      worldRules: bible?.worldRules ?? "",
      visualStyle: bible?.visualStyle ?? "",
      narrativeTone: bible?.narrativeTone ?? "",
      constraints: bible?.constraints ?? ""
    });
  }, [workspace?.seriesBible?.id, workspace?.seriesBible?.updatedAt]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能维护世界观。" />;
  const save = async () => {
    setBusy("save");
    try {
      await api().saveSeriesBible({ projectId: workspace.project.id, bibleId: workspace.seriesBible?.id, ...draft, changeSummary: "手动保存世界观设定。" });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const confirmVersion = async (versionId: string) => {
    if (!workspace.seriesBible) return;
    setBusy("confirm");
    try {
      await api().confirmSeriesBibleVersion(workspace.seriesBible.id, versionId);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const revise = async () => {
    const selectedModel = textModels.find((item) => item.id === modelId) ?? textModels[0];
    if (!workspace.seriesBible || !selectedModel || !instruction.trim()) return;
    setBusy("revise");
    try {
      await api().reviseSeriesBible({ bibleId: workspace.seriesBible.id, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, instruction });
      setInstruction("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="worldWorkspace">
      <div className="worldMain">
        <section className="panel worldEditorPanel">
          <h2><BookOpen size={20} /> 世界观 Bible</h2>
          <label>标题<input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="例如：雾港回声 / 第七封来信 / 旧城里的无人便利店" /></label>
          <label>一句话设定<textarea value={draft.logline} onChange={(event) => setDraft({ ...draft, logline: event.target.value })} placeholder="用一句话写清故事核心设定、主角处境和长期悬念。" /></label>
          <div className="row">
            <label>类型<input value={draft.genre} onChange={(event) => setDraft({ ...draft, genre: event.target.value })} placeholder="例如：都市悬疑 / 轻科幻短剧 / 家庭情感 / 职场喜剧" /></label>
            <label>叙事语气<input value={draft.narrativeTone} onChange={(event) => setDraft({ ...draft, narrativeTone: event.target.value })} placeholder="例如：冷峻克制、反转密集、温暖治愈、黑色幽默" /></label>
          </div>
          <label>世界规则<textarea value={draft.worldRules} onChange={(event) => setDraft({ ...draft, worldRules: event.target.value })} placeholder="写清时代背景、地点规则、科技/超自然边界、人物不能违反的设定。" /></label>
          <label>视觉风格<textarea value={draft.visualStyle} onChange={(event) => setDraft({ ...draft, visualStyle: event.target.value })} placeholder="例如：雨夜霓虹、手持纪实、低饱和写实、暖色家庭影像、竖屏近景优先。" /></label>
          <label>限制与禁忌<textarea value={draft.constraints} onChange={(event) => setDraft({ ...draft, constraints: event.target.value })} placeholder="例如：不能出现魔法；主角不能提前知道真相；每集必须留下一个可承接悬念。" /></label>
          <div className="actions">
            <button className="primary" disabled={busy === "save" || !draft.title.trim()} onClick={save}><Save size={15} /> 保存新版本</button>
          </div>
        </section>
        <section className="panel worldAiPanel">
          <div className="scriptTools worldTools">
            <section>
            <h3><Sparkles size={16} /> AI 修改世界观</h3>
            {textModels.length === 0 ? <p className="muted">没有可用文本模型。</p> : <ProviderModelPicker providers={providers} models={textModels} providerId={providerId} modelId={modelId} setProviderId={setProviderId} setModelId={setModelId} />}
            <label>修改要求<textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="例如：强化悬疑感；减少科幻解释；保持角色关系不变；补充视觉风格约束。" /></label>
            <button disabled={busy === "revise" || !workspace.seriesBible || !instruction.trim()} onClick={revise}><Sparkles size={15} /> AI 修改并保存版本</button>
            </section>
          </div>
        </section>
      </div>
      <section className="panel versionPanel">
        <h2><History size={20} /> 版本历史</h2>
        <p className="muted">后续脚本生成会读取已确认世界观；未确认内容只作为草稿保存。</p>
        {workspace.seriesBibleVersions.length === 0 ? <EmptyState title="没有版本" body="保存后会在这里出现版本记录。" /> : (
          <div className="versionList">
            {workspace.seriesBibleVersions.map((version) => {
              const active = workspace.seriesBible?.confirmedVersionId === version.id;
              return (
                <article className={`versionItem ${active ? "activeVersion" : ""}`} key={version.id}>
                  <div>
                    <strong>v{version.versionNumber} · {version.title}</strong>
                    <span>{formatDateTime(version.createdAt)}</span>
                  </div>
                  <p>{version.changeSummary ?? "未填写修改说明。"}</p>
                  <button disabled={busy === "confirm" || active} onClick={() => confirmVersion(version.id)}><Lock size={14} /> {active ? "已确认" : "确认此版本"}</button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

function CharactersView({ workspace, providers, textModels, imageModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; textModels: AIModelConfig[]; imageModels: AIModelConfig[]; onChanged(): void }) {
  const empty = { name: "", roleType: "lead" as CharacterProfile["roleType"], age: "", gender: "", identity: "", personality: "", speakingStyle: "", behaviorNotes: "", goals: "", appearance: "", wardrobe: "", relationships: "", positivePrompt: "", negativePrompt: "" };
  const [draft, setDraft] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [imageProviderId, setImageProviderId] = useState("");
  const [imageModelId, setImageModelId] = useState("");
  const [imagePrompt, setImagePrompt] = useState("");
  const [textProviderId, setTextProviderId] = useState("");
  const [textModelId, setTextModelId] = useState("");
  const [revisionInstruction, setRevisionInstruction] = useState("");
  const [characterNotice, setCharacterNotice] = useState("");
  const [previewAsset, setPreviewAsset] = useState<Asset | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setDraft(empty);
    setEditingId("");
    setImagePrompt("");
    setRevisionInstruction("");
    setCharacterNotice("");
    setPreviewAsset(null);
    setBusy(null);
  }, [workspace?.project.id]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能维护角色库。" />;
  const edit = (character: CharacterProfile) => {
    setEditingId(character.id);
    setDraft({
      name: character.name,
      roleType: character.roleType,
      age: character.age,
      gender: character.gender,
      identity: character.identity,
      personality: character.personality,
      speakingStyle: character.speakingStyle,
      behaviorNotes: character.behaviorNotes,
      goals: character.goals,
      appearance: character.appearance,
      wardrobe: character.wardrobe,
      relationships: character.relationships,
      positivePrompt: character.positivePrompt,
      negativePrompt: character.negativePrompt
    });
  };
  const save = async () => {
    setCharacterNotice("");
    setBusy("save");
    try {
      await api().saveCharacter({ projectId: workspace.project.id, characterId: editingId || undefined, ...draft, changeSummary: "手动保存角色设定。" });
      setDraft(empty);
      setEditingId("");
      await onChanged();
    } catch (error) {
      setCharacterNotice(`保存角色失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  const uploadReference = async (characterId: string) => {
    setCharacterNotice("");
    setBusy(`ref:${characterId}`);
    try {
      const result = await api().chooseFiles();
      if (!result.canceled && result.paths[0]) {
        const [asset] = await api().importAssets({ projectId: workspace.project.id, filePaths: [result.paths[0]], type: "image", license: "角色参考图", characterId });
        await api().setCharacterReferenceAsset(characterId, asset.id);
        await onChanged();
      }
    } catch (error) {
      setCharacterNotice(`上传参考图失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  const lock = async (characterId: string) => {
    setCharacterNotice("");
    setBusy(`lock:${characterId}`);
    try {
      await api().lockCharacter(characterId);
      await onChanged();
    } catch (error) {
      setCharacterNotice(`锁定角色失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  const generateReference = async (characterId: string) => {
    const selectedModel = imageModels.find((item) => item.id === imageModelId) ?? imageModels[0];
    if (!selectedModel) return;
    setCharacterNotice("");
    setBusy(`ai-ref:${characterId}`);
    try {
      await api().generateCharacterReferenceImage({
        projectId: workspace.project.id,
        characterId,
        providerId: selectedModel.providerId,
        modelConfigId: selectedModel.id,
        prompt: imagePrompt
      });
      await onChanged();
    } catch (error) {
      const message = `生成角色参考图失败：${formatErrorMessage(error)}`;
      setCharacterNotice(message);
      window.alert(message);
    } finally {
      setBusy(null);
    }
  };
  const reviseCharacter = async (characterId: string) => {
    const selectedModel = textModels.find((item) => item.id === textModelId) ?? textModels[0];
    if (!selectedModel || !revisionInstruction.trim()) return;
    setCharacterNotice("");
    setBusy(`revise:${characterId}`);
    try {
      await api().reviseCharacter({ characterId, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, instruction: revisionInstruction });
      setRevisionInstruction("");
      await onChanged();
    } catch (error) {
      setCharacterNotice(`AI 修改角色失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  const deleteCharacter = async (character: CharacterProfile) => {
    if (!window.confirm(`确定删除角色「${character.name}」吗？相关分镜绑定会同步移除。`)) return;
    setCharacterNotice("");
    setBusy(`delete:${character.id}`);
    try {
      await api().deleteCharacter(character.id);
      if (editingId === character.id) {
        setDraft(empty);
        setEditingId("");
      }
      await onChanged();
    } catch (error) {
      setCharacterNotice(`删除角色失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><Users size={20} /> {editingId ? "编辑角色" : "新增角色"}</h2>
        <div className="row">
          <label>名称<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} placeholder="例如：林夏 / 陈默 / 便利店老板" /></label>
          <label>类型<select value={draft.roleType} onChange={(event) => setDraft({ ...draft, roleType: event.target.value as CharacterProfile["roleType"] })}><option value="lead">主角</option><option value="supporting">配角</option><option value="guest">临时角色</option><option value="extra">群演</option></select></label>
        </div>
        <div className="row">
          <label>年龄<input value={draft.age} onChange={(event) => setDraft({ ...draft, age: event.target.value })} placeholder="例如：24 / 35 左右 / 看起来像高中生" /></label>
          <label>性别<input value={draft.gender} onChange={(event) => setDraft({ ...draft, gender: event.target.value })} placeholder="例如：女 / 男 / 不强调" /></label>
        </div>
        <label>身份<input value={draft.identity} onChange={(event) => setDraft({ ...draft, identity: event.target.value })} placeholder="例如：调查记者、失踪案家属、地下诊所医生" /></label>
        <label>外貌<textarea value={draft.appearance} onChange={(event) => setDraft({ ...draft, appearance: event.target.value })} placeholder="描述脸型、发型、五官、身高体态和最稳定的识别特征。" /></label>
        <label>服装<textarea value={draft.wardrobe} onChange={(event) => setDraft({ ...draft, wardrobe: event.target.value })} placeholder="写常驻服装、颜色、材质和可替换服装规则，便于保持角色一致。" /></label>
        <label>性格<textarea value={draft.personality} onChange={(event) => setDraft({ ...draft, personality: event.target.value })} placeholder="例如：外冷内热、控制欲强、说话谨慎、遇到压力会转移话题。" /></label>
        <label>说话方式<input value={draft.speakingStyle} onChange={(event) => setDraft({ ...draft, speakingStyle: event.target.value })} placeholder="例如：短句、反问多、很少直接表达情绪" /></label>
        <label>目标<input value={draft.goals} onChange={(event) => setDraft({ ...draft, goals: event.target.value })} placeholder="例如：查明妹妹失踪真相；隐藏自己的真实身份" /></label>
        <label>行为习惯<input value={draft.behaviorNotes} onChange={(event) => setDraft({ ...draft, behaviorNotes: event.target.value })} placeholder="例如：紧张时整理袖口；进门先观察出口" /></label>
        <label>人物关系<textarea value={draft.relationships} onChange={(event) => setDraft({ ...draft, relationships: event.target.value })} placeholder="写与其他角色的关系、秘密、冲突和关系变化边界。" /></label>
        <label>正向提示词<textarea value={draft.positivePrompt} onChange={(event) => setDraft({ ...draft, positivePrompt: event.target.value })} placeholder="用于图片/视频生成的稳定正向描述，例如发型、服装、镜头气质。" /></label>
        <label>负向提示词<textarea value={draft.negativePrompt} onChange={(event) => setDraft({ ...draft, negativePrompt: event.target.value })} placeholder="例如：不要改变发色、不要夸张妆容、不要卡通风、不要多人脸混淆。" /></label>
        <div className="actions">
          <button className="primary" disabled={busy === "save" || !draft.name.trim()} onClick={save}><Save size={15} /> 保存角色版本</button>
          {editingId && <button onClick={() => { setDraft(empty); setEditingId(""); }}>取消编辑</button>}
        </div>
      </section>
      <section className="panel">
        <h2><Lock size={20} /> 角色身份锁定</h2>
        <p className="muted">角色必须上传参考图并锁定后，才能用于需要人脸一致性的镜头。</p>
        {characterNotice && <div className="notice inlineNotice" role="alert" onClick={() => setCharacterNotice("")}>{characterNotice}</div>}
        {textModels.length > 0 && (
          <>
            <ProviderModelPicker providers={providers} models={textModels} providerId={textProviderId} modelId={textModelId} setProviderId={setTextProviderId} setModelId={setTextModelId} />
            <label>角色 AI 修改要求<textarea value={revisionInstruction} onChange={(event) => setRevisionInstruction(event.target.value)} placeholder="例如：让角色更成熟，保留短发和蓝色夹克。" /></label>
          </>
        )}
        {imageModels.length === 0 ? (
          <EmptyState title="未配置图片模型" body="请在 AI 设置中同步或添加 capability 为 image 的模型，才能用 AI 生成角色参考图。" />
        ) : (
          <>
            <ProviderModelPicker providers={providers} models={imageModels} providerId={imageProviderId} modelId={imageModelId} setProviderId={setImageProviderId} setModelId={setImageModelId} />
            <label>参考图额外要求<textarea value={imagePrompt} onChange={(event) => setImagePrompt(event.target.value)} placeholder="可留空。填写后会作为完整提示词发送给图片模型；留空则用角色档案自动生成参考图提示词。" /></label>
          </>
        )}
        {workspace.characters.length === 0 ? (
          <EmptyState title="没有角色" body="先在左侧新增角色，或在项目总览引入剧本自动解析角色库。" />
        ) : (
        <div className="memberList">
          {workspace.characters.map((character) => (
            <article className="memberItem characterItem" key={character.id}>
              <CharacterReferencePreview asset={workspace.assets.find((asset) => asset.id === character.referenceAssetId) ?? null} generating={busy === `ai-ref:${character.id}`} onPreview={setPreviewAsset} />
              <div><strong>{character.name}</strong><span>{character.status === "locked" ? "已锁定" : "未锁定"}</span></div>
              <p>{character.identity || "未填写身份"} · 参考图 {character.referenceAssetId ? "已绑定" : "未绑定"}</p>
              <div className="actions">
                <button onClick={() => edit(character)}><Pencil size={14} /> 编辑</button>
                <button disabled={textModels.length === 0 || !revisionInstruction.trim() || busy === `revise:${character.id}`} onClick={() => reviseCharacter(character.id)}><Sparkles size={14} /> AI 修改角色</button>
                <button disabled={busy === `ref:${character.id}`} onClick={() => uploadReference(character.id)}><Upload size={14} /> 上传参考图</button>
                <button disabled={imageModels.length === 0 || busy === `ai-ref:${character.id}`} onClick={() => generateReference(character.id)}>{busy === `ai-ref:${character.id}` ? <span className="statusPulse" /> : <Sparkles size={14} />} {busy === `ai-ref:${character.id}` ? "生成中" : "AI 生成参考图"}</button>
                <button disabled={!character.referenceAssetId || busy === `lock:${character.id}`} onClick={() => lock(character.id)}><Lock size={14} /> 锁定身份</button>
                <button className="danger" disabled={busy === `delete:${character.id}`} onClick={() => deleteCharacter(character)}><Trash2 size={14} /> 删除</button>
              </div>
            </article>
          ))}
        </div>
        )}
      </section>
      {previewAsset && <ImagePreviewDialog asset={previewAsset} onClose={() => setPreviewAsset(null)} />}
    </div>
  );
}

function CharacterReferencePreview({ asset, generating, onPreview }: { asset: Asset | null; generating: boolean; onPreview(asset: Asset): void }) {
  if (generating) {
    return (
      <div className="characterReferencePreview generating">
        <div className="referenceSkeleton">
          <span />
          <i />
          <i />
        </div>
        <span>正在生成参考图</span>
      </div>
    );
  }
  if (!asset) {
    return (
      <div className="characterReferencePreview empty">
        <span>暂无参考图</span>
      </div>
    );
  }
  return (
    <figure className="characterReferencePreview">
      <button type="button" aria-label="查看角色参考图大图" onClick={() => onPreview(asset)}>
        <img src={assetPreviewUrl(asset.id)} alt="角色参考图" />
      </button>
      <figcaption>{asset.source === "ai" ? "AI 生成参考图" : "本地参考图"}</figcaption>
    </figure>
  );
}

function ImagePreviewDialog({ asset, onClose }: { asset: Asset; onClose(): void }) {
  return (
    <div className="dialogBackdrop imagePreviewBackdrop" role="presentation" onClick={onClose}>
      <section className="imagePreviewDialog" role="dialog" aria-modal="true" aria-label="角色参考图大图" onClick={(event) => event.stopPropagation()}>
        <div className="dialogHeader">
          <div>
            <h2>角色参考图</h2>
            <p className="muted">{fileName(asset.filePath)} · {asset.source === "ai" ? "AI 生成" : "本地上传"}</p>
          </div>
          <button type="button" className="iconButton" aria-label="关闭大图预览" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="imagePreviewCanvas">
          <img src={assetPreviewUrl(asset.id)} alt="角色参考图大图" />
        </div>
      </section>
    </div>
  );
}

function EpisodesView({ workspace, providers, textModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; textModels: AIModelConfig[]; onChanged(): void }) {
  const empty = { episodeNumber: 1, title: "", goal: "", previousRecap: "", participatingCharacterIds: [] as string[], newCharacterNotes: "", keyEvents: "", conflict: "", endingState: "", nextImpact: "" };
  const [draft, setDraft] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [providerId, setProviderId] = useState("");
  const [modelId, setModelId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setDraft({ ...empty, episodeNumber: (workspace?.episodes.length ?? 0) + 1 });
    setEditingId("");
    setInstruction("");
    setBusy(null);
  }, [workspace?.project.id]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能规划集数。" />;
  const save = async () => {
    setBusy("save");
    try {
      await api().saveEpisode({ projectId: workspace.project.id, episodeId: editingId || undefined, ...draft, changeSummary: "手动保存单集规划。" });
      setDraft({ ...empty, episodeNumber: workspace.episodes.length + 2 });
      setEditingId("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const edit = (episode: ProjectWorkspace["episodes"][number]) => {
    setEditingId(episode.id);
    setDraft({ episodeNumber: episode.episodeNumber, title: episode.title, goal: episode.goal, previousRecap: episode.previousRecap, participatingCharacterIds: parseJsonArray(episode.participatingCharacterIdsJson), newCharacterNotes: episode.newCharacterNotes, keyEvents: episode.keyEvents, conflict: episode.conflict, endingState: episode.endingState, nextImpact: episode.nextImpact });
  };
  const confirm = async (episodeId: string) => {
    const version = workspace.episodeVersions.find((item) => item.episodeId === episodeId);
    if (!version) return;
    setBusy(`confirm:${episodeId}`);
    try {
      await api().confirmEpisodeVersion(episodeId, version.id);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const revise = async (episodeId: string) => {
    const selectedModel = textModels.find((item) => item.id === modelId) ?? textModels[0];
    if (!selectedModel || !instruction.trim()) return;
    setBusy(`revise:${episodeId}`);
    try {
      await api().reviseEpisode({ episodeId, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, instruction });
      setInstruction("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const deleteEpisode = async (episode: ProjectWorkspace["episodes"][number]) => {
    if (!window.confirm(`确定删除第 ${episode.episodeNumber} 集「${episode.title}」吗？脚本和分镜会解除与该集的关联。`)) return;
    setBusy(`delete:${episode.id}`);
    try {
      await api().deleteEpisode(episode.id);
      if (editingId === episode.id) {
        setDraft({ ...empty, episodeNumber: Math.max(1, workspace.episodes.length) });
        setEditingId("");
      }
      await onChanged();
    } catch (error) {
      window.alert(`删除集数失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  const toggleCharacter = (characterId: string) => {
    const set = new Set(draft.participatingCharacterIds);
    if (set.has(characterId)) set.delete(characterId);
    else set.add(characterId);
    setDraft({ ...draft, participatingCharacterIds: [...set] });
  };
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><Clapperboard size={20} /> {editingId ? "编辑单集规划" : "新增单集规划"}</h2>
        <div className="row">
          <label>集数<input type="number" value={draft.episodeNumber} onChange={(event) => setDraft({ ...draft, episodeNumber: Number(event.target.value) })} placeholder="1" /></label>
          <label>标题<input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="例如：雨夜的第一通电话" /></label>
        </div>
        <label>本集目标<textarea value={draft.goal} onChange={(event) => setDraft({ ...draft, goal: event.target.value })} placeholder="写本集要推进的主线、观众必须获得的信息和结尾要留下的期待。" /></label>
        <label>承接前情<textarea value={draft.previousRecap} onChange={(event) => setDraft({ ...draft, previousRecap: event.target.value })} placeholder="说明上一集结尾、角色状态和本集开场必须承接的内容。" /></label>
        <label>登场角色</label>
        <div className="templateRow">{workspace.characters.map((character) => <button className={draft.participatingCharacterIds.includes(character.id) ? "selected" : ""} key={character.id} type="button" onClick={() => toggleCharacter(character.id)}>{character.name}</button>)}</div>
        <label>新增角色说明<textarea value={draft.newCharacterNotes} onChange={(event) => setDraft({ ...draft, newCharacterNotes: event.target.value })} placeholder="如果本集出现新人物，写身份、作用和是否需要进入角色库。" /></label>
        <label>关键事件<textarea value={draft.keyEvents} onChange={(event) => setDraft({ ...draft, keyEvents: event.target.value })} placeholder="按发生顺序列出 3-6 个剧情节点，避免只写抽象情绪。" /></label>
        <label>冲突点<textarea value={draft.conflict} onChange={(event) => setDraft({ ...draft, conflict: event.target.value })} placeholder="写清本集人物之间、目标之间或信息差造成的核心冲突。" /></label>
        <label>结尾状态<textarea value={draft.endingState} onChange={(event) => setDraft({ ...draft, endingState: event.target.value })} placeholder="写本集结束时角色、线索、关系和道具分别处于什么状态。" /></label>
        <label>后续影响<textarea value={draft.nextImpact} onChange={(event) => setDraft({ ...draft, nextImpact: event.target.value })} placeholder="写下一集必须承接的悬念、约束和角色行动方向。" /></label>
        <button className="primary" disabled={busy === "save" || !draft.title.trim()} onClick={save}><Save size={15} /> 保存规划版本</button>
      </section>
      <section className="panel">
        <h2><History size={20} /> 集数列表</h2>
        {textModels.length > 0 && (
          <>
            <ProviderModelPicker providers={providers} models={textModels} providerId={providerId} modelId={modelId} setProviderId={setProviderId} setModelId={setModelId} />
            <label>单集 AI 修改要求<textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="例如：把冲突提前到开场；增加结尾反转；保留已确认角色状态。" /></label>
          </>
        )}
        {workspace.episodes.length === 0 ? (
          <EmptyState title="没有集数规划" body="先新增第一集，或在项目总览引入剧本自动拆分单集规划。" />
        ) : (
        <div className="eventList">{workspace.episodes.map((episode) => (
          <article className="eventItem" key={episode.id}>
            <div><strong>E{episode.episodeNumber} · {episode.title}</strong><span>{episode.status}</span></div>
            <p>{episode.goal || "未填写本集目标。"}</p>
            <div className="actions">
              <button onClick={() => edit(episode)}><Pencil size={14} /> 编辑</button>
              <button disabled={textModels.length === 0 || !instruction.trim() || busy === `revise:${episode.id}`} onClick={() => revise(episode.id)}><Sparkles size={14} /> AI 修改</button>
              <button disabled={busy === `confirm:${episode.id}` || !workspace.episodeVersions.find((item) => item.episodeId === episode.id)} onClick={() => confirm(episode.id)}><Lock size={14} /> 确认最新版</button>
              <button className="danger" disabled={busy === `delete:${episode.id}`} onClick={() => deleteEpisode(episode)}><Trash2 size={14} /> 删除</button>
            </div>
          </article>
        ))}</div>
        )}
      </section>
    </div>
  );
}

function ContinuityView({ workspace, providers, textModels, onChanged }: { workspace: ProjectWorkspace | null; providers: AIProviderConfig[]; textModels: AIModelConfig[]; onChanged(): void }) {
  const empty = { episodeId: "", characterStates: "", relationshipStates: "", propStates: "", locationStates: "", openThreads: "", mustContinue: "" };
  const [draft, setDraft] = useState(empty);
  const [editingId, setEditingId] = useState("");
  const [providerId, setProviderId] = useState("");
  const [modelId, setModelId] = useState("");
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setDraft(empty);
    setEditingId("");
    setInstruction("");
    setBusy(null);
  }, [workspace?.project.id]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目，才能维护连续性账本。" />;
  const save = async () => {
    setBusy("save");
    try {
      await api().saveContinuityLedger({ projectId: workspace.project.id, ledgerId: editingId || undefined, characterStates: draft.characterStates, relationshipStates: draft.relationshipStates, propStates: draft.propStates, locationStates: draft.locationStates, openThreads: draft.openThreads, mustContinue: draft.mustContinue, episodeId: draft.episodeId || null, changeSummary: "手动保存连续性账本。" });
      setDraft(empty);
      setEditingId("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const edit = (ledger: ProjectWorkspace["continuityLedgers"][number]) => {
    setEditingId(ledger.id);
    setDraft({ episodeId: ledger.episodeId ?? "", characterStates: ledger.characterStates, relationshipStates: ledger.relationshipStates, propStates: ledger.propStates, locationStates: ledger.locationStates, openThreads: ledger.openThreads, mustContinue: ledger.mustContinue });
  };
  const confirm = async (ledgerId: string) => {
    const version = workspace.continuityLedgerVersions.find((item) => item.ledgerId === ledgerId);
    if (!version) return;
    setBusy(`confirm:${ledgerId}`);
    try {
      await api().confirmContinuityLedgerVersion(ledgerId, version.id);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const generateLedger = async () => {
    const selectedModel = textModels.find((item) => item.id === modelId) ?? textModels[0];
    if (!selectedModel || !draft.episodeId) return;
    setBusy("generate");
    try {
      await api().generateContinuityLedger({
        projectId: workspace.project.id,
        episodeId: draft.episodeId || null,
        providerId: selectedModel.providerId,
        modelConfigId: selectedModel.id,
        instruction
      });
      setInstruction("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const deleteLedger = async (ledger: ProjectWorkspace["continuityLedgers"][number]) => {
    if (!window.confirm(`确定删除「${episodeName(workspace, ledger.episodeId)}」的连续性账本吗？`)) return;
    setBusy(`delete:${ledger.id}`);
    try {
      await api().deleteContinuityLedger(ledger.id);
      if (editingId === ledger.id) {
        setDraft(empty);
        setEditingId("");
      }
      await onChanged();
    } catch (error) {
      window.alert(`删除连续性账本失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2><Archive size={20} /> 连续性账本</h2>
        {textModels.length > 0 && <ProviderModelPicker providers={providers} models={textModels} providerId={providerId} modelId={modelId} setProviderId={setProviderId} setModelId={setModelId} />}
        <label>关联集<select value={draft.episodeId} onChange={(event) => setDraft({ ...draft, episodeId: event.target.value })}><option value="">全局 / 未指定（仅手动保存）</option>{workspace.episodes.map((episode) => <option value={episode.id} key={episode.id}>E{episode.episodeNumber} · {episode.title}</option>)}</select></label>
        <label>AI 生成要求<textarea value={instruction} onChange={(event) => setInstruction(event.target.value)} placeholder="可留空。AI 会根据选中的关联集、脚本和分镜生成账本。" /></label>
        <label>角色状态<textarea value={draft.characterStates} onChange={(event) => setDraft({ ...draft, characterStates: event.target.value })} placeholder="记录每个角色在本集结束时知道什么、隐藏什么、情绪和行动状态。" /></label>
        <label>关系变化<textarea value={draft.relationshipStates} onChange={(event) => setDraft({ ...draft, relationshipStates: event.target.value })} placeholder="记录角色关系的新信任、误会、背叛、联盟和未公开秘密。" /></label>
        <label>道具状态<textarea value={draft.propStates} onChange={(event) => setDraft({ ...draft, propStates: event.target.value })} placeholder="记录关键物件的位置、归属、是否损坏、是否被某人拿走。" /></label>
        <label>地点状态<textarea value={draft.locationStates} onChange={(event) => setDraft({ ...draft, locationStates: event.target.value })} placeholder="记录地点是否暴露、被封锁、发生过什么痕迹或后续限制。" /></label>
        <label>未解决线索<textarea value={draft.openThreads} onChange={(event) => setDraft({ ...draft, openThreads: event.target.value })} placeholder="列出尚未解释的线索、观众疑问和后续需要回收的伏笔。" /></label>
        <label>下一集必须承接<textarea value={draft.mustContinue} onChange={(event) => setDraft({ ...draft, mustContinue: event.target.value })} placeholder="写下一集开场必须承接的动作、信息、悬念和不能跳过的状态。" /></label>
        <div className="actions">
          <button className="primary" disabled={busy === "save"} onClick={save}><Save size={15} /> 保存账本版本</button>
          <button disabled={textModels.length === 0 || !draft.episodeId || busy === "generate"} title={!draft.episodeId ? "AI 生成前需要先选择关联集。" : undefined} onClick={generateLedger}><Sparkles size={15} /> AI 生成账本</button>
        </div>
      </section>
      <section className="panel">
        <h2><History size={20} /> 已记录账本</h2>
        {workspace.continuityLedgers.length === 0 ? (
          <EmptyState title="没有连续性账本" body="完成单集规划、脚本或分镜后，可以用 AI 生成账本，也可以手动记录角色和线索状态。" />
        ) : (
        <div className="eventList">{workspace.continuityLedgers.map((ledger) => (
          <article className="eventItem" key={ledger.id}>
            <div><strong>{episodeName(workspace, ledger.episodeId)}</strong><span>{ledger.confirmedVersionId ? "已确认" : "草稿"}</span></div>
            <p>{ledger.mustContinue || ledger.openThreads || "暂无摘要。"}</p>
            <div className="actions">
              <button onClick={() => edit(ledger)}><Pencil size={14} /> 编辑</button>
              <button disabled={busy === `confirm:${ledger.id}` || !workspace.continuityLedgerVersions.find((item) => item.ledgerId === ledger.id)} onClick={() => confirm(ledger.id)}><Lock size={14} /> 确认最新版</button>
              <button className="danger" disabled={busy === `delete:${ledger.id}`} onClick={() => deleteLedger(ledger)}><Trash2 size={14} /> 删除</button>
            </div>
          </article>
        ))}</div>
        )}
      </section>
    </div>
  );
}

function VersionList({ items }: { items: Array<{ id: string; title: string; summary: string; active: boolean; createdAt: string }> }) {
  if (items.length === 0) return <EmptyState title="没有版本" body="保存后会在这里出现版本记录。" />;
  return <div className="versionList">{items.map((item) => <article className="versionItem" key={item.id}><div><strong>{item.title}</strong><span>{formatDateTime(item.createdAt)}{item.active ? " · 已确认" : ""}</span></div><p>{item.summary}</p></article>)}</div>;
}

function parseJsonArray(value: string) {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function episodeName(workspace: ProjectWorkspace, episodeId: string | null) {
  if (!episodeId) return "全局连续性";
  const episode = workspace.episodes.find((item) => item.id === episodeId);
  return episode ? `E${episode.episodeNumber} · ${episode.title}` : "未知集数";
}

function GuideDialog({ onClose }: { onClose(): void }) {
  return (
    <div className="dialogBackdrop" role="presentation" onClick={onClose}>
      <section className="guideDialog" role="dialog" aria-modal="true" aria-labelledby="guide-title" onClick={(event) => event.stopPropagation()}>
        <div className="dialogHeader">
          <div>
            <h2 id="guide-title"><BookOpen size={20} /> 使用说明</h2>
            <p className="muted">这是一套从零开始完成一支 AI 视频的详细教程。建议按顺序操作：先准备 AI 能力和项目目录，再沉淀创作资产，最后进入生成、剪辑、审核和导出。</p>
          </div>
          <button type="button" className="iconButton" aria-label="关闭使用说明" onClick={onClose}><X size={18} /></button>
        </div>
        <div className="guideScroll">
          <div className="guideHero">
            <div>
              <span className="guideLabel">建议流程</span>
              <h3>先配置能力，再进入“新项目”创建或导入，随后按“资产 - 脚本 - 分镜 - 视频 - 时间线”推进。</h3>
              <p>项目总览用于查看当前项目和再次引入剧本；不要跳过确认步骤，脚本、分镜和视频候选都应先确认再进入下一阶段。</p>
            </div>
            <ol className="guideMilestones" aria-label="教程里程碑">
              <li><span>01</span>AI 设置</li>
              <li><span>02</span>项目与资产</li>
              <li><span>03</span>脚本与分镜</li>
              <li><span>04</span>视频与导出</li>
            </ol>
          </div>
          <div className="guideLayout">
            <aside className="guideRail" aria-label="教程阶段">
              <strong>教程目录</strong>
              <a href="#guide-ai">配置 AI</a>
              <a href="#guide-project">新项目与总览</a>
              <a href="#guide-assets">建立创作资产</a>
              <a href="#guide-script">生成脚本</a>
              <a href="#guide-storyboard">分镜与视频</a>
              <a href="#guide-timeline">剪辑导出</a>
              <a href="#guide-troubleshooting">排障检查</a>
            </aside>
            <div className="guideContent">
            <GuidePhase
              id="guide-ai"
              index="1"
              title="配置 AI 厂商和模型"
              goal="让应用知道使用哪个厂商、哪个 API 地址和哪些模型能力。"
              steps={[
                "点击左侧底部的全局设置，进入 AI 设置。",
                "选择厂商类型，确认官方入口、控制台、价格页和 Base URL 是否符合你的账号环境。",
                "填写 API Key，勾选该厂商支持的 text、image、video 能力后保存。",
                "先执行连通性测试，再同步模型；同步完成后才能在脚本、分镜和视频生成区域选择模型。"
              ]}
              tips={[
                "费用、额度、充值和余额只以厂商控制台为准，应用不会伪造账单数据。",
                "如果使用自定义兼容接口，先确认 Base URL 能访问对应模型列表或生成接口。"
              ]}
            />
            <GuidePhase
              id="guide-project"
              index="2"
              title="新项目与项目总览"
              goal="建立本地工作区，让素材、导出文件、日志和数据库记录有稳定归属。"
              steps={[
                "进入左侧第一个“新项目”tab，新建项目时选择父级目录，填写项目名称、画幅、帧率和目标平台。",
                "已有项目可以在“新项目”tab 用导入入口登记根目录；导入只登记工作区并补齐必要目录，不会凭空生成素材。",
                "如果已有剧本文本，可以在“新项目”tab 选填剧本并选择 text 模型，创建或导入后自动解析世界观、角色库、单集规划和脚本初稿。",
                "创建完成后会回到“项目总览”；项目总览只展示当前项目回填、工作区统计，并支持把新的剧本再次解析到当前项目。"
              ]}
              tips={[
                "如果目标平台不同，建议一开始就设置正确画幅和帧率，避免导出阶段返工。",
                "剧本解析结果只是草稿资产，仍建议进入世界观、角色库、单集规划和策划脚本逐项确认。"
              ]}
            />
            <GuidePhase
              id="guide-assets"
              index="3"
              title="建立系列资产"
              goal="把世界观、角色和连续性规则沉淀下来，减少每一集重复描述。"
              steps={[
                "在系列设定中填写世界观、风格边界、禁用内容、叙事基调和固定视觉元素。",
                "在角色库中维护角色姓名、身份、外观、性格、说话方式和参考图。",
                "需要人脸或服装一致的角色，先上传并锁定参考图；没有锁定参考图时，不要依赖模型自动保持一致。",
                "为每一集建立规划，并在脚本中保留角色、道具、地点和线索的连续性备注。"
              ]}
              tips={[
                "系列设定是长期资产，适合写稳定规则；单集规划适合写这一集的目标和变化。",
                "角色参考图越清晰，后续分镜绑定角色时越容易执行一致性约束。"
              ]}
            />
            <GuidePhase
              id="guide-script"
              index="4"
              title="生成、修改并确认脚本"
              goal="先得到可拍摄脚本，再把当前认可版本固定下来。"
              steps={[
                "填写创作简报：主题、受众、时长、平台、风格和限制条件。",
                "选择 text 模型生成脚本，生成过程中观察流式输出是否偏离目标。",
                "脚本生成后可以手动修改，也可以输入修改要求让 AI 生成新版本。",
                "通过版本历史查看修改说明、差异和来源；遇到多人修改冲突时使用三方合并。",
                "确认脚本版本后再生成分镜，避免分镜基于旧脚本或旧连续性备注继续扩散。"
              ]}
            />
            <GuidePhase
              id="guide-storyboard"
              index="5"
              title="生成分镜和视频候选"
              goal="把已确认脚本拆成镜头，再为镜头创建可审核的视频结果。"
              steps={[
                "选择已确认脚本，使用 text 模型生成分镜；系统会把脚本中的连续性备注作为约束，检查镜头编号、画面描述、台词、动作和时长。",
                "为含人物的镜头绑定角色；要求一致性的镜头必须绑定已锁定角色参考图。",
                "确认分镜后选择 video 能力模型创建视频任务，并按任务状态轮询结果。",
                "视频生成完成后下载入库，再决定是否进入时间线；不满意的镜头可以保留多个候选版本用于对比。"
              ]}
              tips={[
                "不要一次性把未检查的分镜全部送去生成视频，先用少量关键镜头验证风格和角色一致性。",
                "失败任务会记录错误原因；先看厂商返回信息，再调整提示词、模型或账号额度。"
              ]}
            />
            <GuidePhase
              id="guide-timeline"
              index="6"
              title="时间线剪辑、审核和导出"
              goal="把生成视频和本地素材组织成最终交付文件。"
              steps={[
                "在素材区导入本地视频、图片或音频，也可以使用已下载入库的视频候选。",
                "把素材加入时间线，调整起止时间、轨道、音量和转场标记。",
                "通过审核评论记录具体位置和修改意见；已解决的问题再标记为完成。",
                "导出前检查画幅、帧率、素材缺失、音量和字幕轨；导出失败时查看落库错误，不要重复盲目导出。"
              ]}
            />
            <section id="guide-troubleshooting" className="guideTroubleshooting">
              <h3>排障检查表</h3>
              <GuideChecklist items={[
                "看不到模型：先确认 AI 厂商已保存、连通性测试通过，并完成模型同步。",
                "脚本或分镜质量差：回到创作简报、系列设定和角色信息，补充目标受众、风格限制和禁用内容。",
                "角色不一致：确认镜头已绑定角色，且角色已有清晰并锁定的参考图。",
                "视频任务失败：检查厂商额度、Base URL、模型能力、提示词长度和厂商返回错误。",
                "时间线素材缺失：确认素材仍在项目目录内，导入或下载步骤没有被跳过。",
                "导出失败：优先查看导出任务错误、日志目录和素材格式，必要时先用更短片段验证。"
              ]} />
            </section>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function Overview({ state, workspace, onChanged }: { state: AppState; workspace: ProjectWorkspace | null; onChanged(): void }) {
  if (!workspace) {
    return (
      <section className="panel">
        <h2>项目总览</h2>
        <EmptyState title="没有打开项目" body="从左侧选择项目，或进入“新项目”创建/导入一个项目。" />
      </section>
    );
  }
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2>项目总览</h2>
        <p className="muted">当前已打开项目。这里展示项目配置回填，不包含新建或导入入口。</p>
        <label>项目名称<input value={workspace.project.name} readOnly /></label>
        <label>项目根目录<input value={workspace.project.rootPath} readOnly /></label>
        <div className="row">
          <label>画幅<input value={workspace.project.aspectRatio} readOnly /></label>
          <label>帧率<input value={workspace.project.frameRate} readOnly /></label>
        </div>
        <label>目标平台<input value={workspace.project.targetPlatform} readOnly /></label>
        <p className="muted">创建时间：{formatDateTime(workspace.project.createdAt)} · 更新时间：{formatDateTime(workspace.project.updatedAt)}</p>
      </section>
      <section className="panel">
        <h2>当前工作区</h2>
        <div className="stats">
          <Stat label="世界观" value={workspace.seriesBible ? 1 : 0} />
          <Stat label="角色" value={workspace.characters.length} />
          <Stat label="单集" value={workspace.episodes.length} />
          <Stat label="脚本" value={workspace.scripts.length} />
          <Stat label="分镜" value={workspace.scenes.length} />
          <Stat label="素材" value={workspace.assets.length} />
          <Stat label="视频任务" value={workspace.videoJobs.length} />
          <Stat label="模型配置" value={state.models.length} />
        </div>
      </section>
      <ScreenplayImportPanel
        state={state}
        project={workspace.project}
        title="引入剧本到当前项目"
        description="选择剧本文本后，会调用文本模型解析并写入当前项目的世界观、角色库、单集规划和脚本初稿。"
        onImported={onChanged}
      />
    </div>
  );
}

function ScreenplayImportPanel({
  state,
  project,
  title,
  description,
  onImported
}: {
  state: AppState;
  project: Project;
  title: string;
  description: string;
  onImported(): void;
}) {
  const [screenplayPath, setScreenplayPath] = useState("");
  const [screenplayProviderId, setScreenplayProviderId] = useState("");
  const [screenplayModelId, setScreenplayModelId] = useState("");
  const [screenplayError, setScreenplayError] = useState("");
  const [busy, setBusy] = useState(false);
  const textModels = state.models.filter((model) => model.enabled && model.capability === "text");
  const selectedModel = textModels.find((model) => model.id === screenplayModelId) ?? textModels[0];
  const chooseScreenplay = async () => {
    try {
      const result = await api().chooseScreenplayFile();
      if (!result.canceled && result.path) {
        setScreenplayError("");
        setScreenplayPath(result.path);
      }
    } catch (error) {
      setScreenplayError(`剧本文件选择失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const parse = async () => {
    if (!screenplayPath || !selectedModel) return;
    setBusy(true);
    setScreenplayError("");
    try {
      await api().importScreenplayOutline({
        projectId: project.id,
        filePath: screenplayPath,
        providerId: selectedModel.providerId,
        modelConfigId: selectedModel.id
      });
      onImported();
    } catch (error) {
      setScreenplayError(`剧本解析失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel">
      <h2><FileText size={20} /> {title}</h2>
      <p className="muted">{description}</p>
      <label>剧本文件
        <div className="inputAction">
          <input value={screenplayPath} readOnly placeholder="选择 .txt / .md / .fountain 等可读取文本剧本" />
          <button type="button" onClick={chooseScreenplay}>选择文件</button>
        </div>
      </label>
      {screenplayPath && textModels.length > 0 && (
        <ProviderModelPicker
          providers={state.providers}
          models={textModels}
          providerId={screenplayProviderId}
          modelId={screenplayModelId}
          setProviderId={setScreenplayProviderId}
          setModelId={setScreenplayModelId}
        />
      )}
      {screenplayPath && textModels.length === 0 && <p className="muted">当前没有可用 text 模型。请先在左下角设置里添加 AI 厂商并同步模型。</p>}
      {screenplayError && <div className="notice inlineNotice">{screenplayError}</div>}
      <div className="actions">
        {screenplayPath && <button type="button" onClick={() => setScreenplayPath("")}>清除剧本</button>}
        <button className="primary" disabled={busy || !screenplayPath || textModels.length === 0} onClick={parse}>
          {busy ? <Loader2 className="spin" size={18} /> : <Sparkles size={18} />} 解析到当前项目
        </button>
      </div>
    </section>
  );
}

function NewProjectView({ state, onCreated }: { state: AppState; onCreated(project: Project): void }) {
  const [form, setForm] = useState({ name: "", rootPath: "", aspectRatio: "16:9", frameRate: 30, targetPlatform: "抖音/视频号" });
  const [importForm, setImportForm] = useState({ rootPath: "", name: "", aspectRatio: "16:9", frameRate: 30, targetPlatform: "未指定" });
  const [screenplayPath, setScreenplayPath] = useState("");
  const [screenplayProviderId, setScreenplayProviderId] = useState("");
  const [screenplayModelId, setScreenplayModelId] = useState("");
  const [screenplayError, setScreenplayError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const textModels = state.models.filter((model) => model.enabled && model.capability === "text");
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
  const chooseScreenplay = async () => {
    try {
      const result = await api().chooseScreenplayFile();
      if (!result.canceled && result.path) {
        setScreenplayError("");
        setScreenplayPath(result.path);
      }
    } catch (error) {
      setScreenplayError(`剧本文件选择失败：${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const importScreenplayOutline = async (project: Project) => {
    if (!screenplayPath) return;
    const selectedModel = textModels.find((model) => model.id === screenplayModelId) ?? textModels[0];
    if (!selectedModel) throw new Error("请先在全局设置中配置并同步一个 text 模型，再引入剧本。");
    await api().importScreenplayOutline({
      projectId: project.id,
      filePath: screenplayPath,
      providerId: selectedModel.providerId,
      modelConfigId: selectedModel.id
    });
  };
  const create = async () => {
    setBusy("create");
    setScreenplayError("");
    try {
      const project = await api().createProject(form);
      try {
        await importScreenplayOutline(project);
      } catch (error) {
        setScreenplayError(`项目已创建，但剧本解析失败：${error instanceof Error ? error.message : String(error)}`);
      }
      onCreated(project);
    } finally {
      setBusy(null);
    }
  };
  const importProject = async () => {
    setBusy("import");
    setScreenplayError("");
    try {
      const project = await api().importProject(importForm);
      try {
        await importScreenplayOutline(project);
      } catch (error) {
        setScreenplayError(`项目已导入，但剧本解析失败：${error instanceof Error ? error.message : String(error)}`);
      }
      onCreated(project);
    } finally {
      setBusy(null);
    }
  };
  const creationDisabled = Boolean(screenplayPath && textModels.length === 0);
  return (
    <div className="gridTwo">
      <section className="panel">
        <h2>新建项目</h2>
        <p className="muted">项目会创建在你指定的本地目录，并建立 assets、exports、logs 子目录。</p>
        <label>项目名称<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="例如：雾港短剧第一季 / 小红书剧情号 5 月选题" /></label>
        <label>父级目录
          <div className="inputAction">
            <input value={form.rootPath} readOnly placeholder="请选择项目父级目录" />
            <button type="button" onClick={chooseDirectory}>选择目录</button>
          </div>
        </label>
        <div className="row">
          <label>画幅<select value={form.aspectRatio} onChange={(event) => setForm({ ...form, aspectRatio: event.target.value })}><option>16:9</option><option>9:16</option><option>1:1</option></select></label>
          <label>帧率<input type="number" value={form.frameRate} onChange={(event) => setForm({ ...form, frameRate: Number(event.target.value) })} placeholder="30" /></label>
        </div>
        <label>目标平台<input value={form.targetPlatform} onChange={(event) => setForm({ ...form, targetPlatform: event.target.value })} placeholder="例如：抖音短剧 / 视频号 / B 站 / 小红书" /></label>
        <button className="primary" disabled={busy === "create" || !form.name || !form.rootPath || creationDisabled} onClick={create}>{busy === "create" ? <Loader2 className="spin" size={18} /> : <FolderPlus size={18} />} {busy === "create" && screenplayPath ? "创建并解析中" : "创建项目"}</button>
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
          <label>帧率<input type="number" value={importForm.frameRate} onChange={(event) => setImportForm({ ...importForm, frameRate: Number(event.target.value) })} placeholder="30" /></label>
        </div>
        <label>目标平台<input value={importForm.targetPlatform} onChange={(event) => setImportForm({ ...importForm, targetPlatform: event.target.value })} placeholder="例如：抖音短剧 / 视频号 / B 站 / 小红书" /></label>
        <button className="primary" disabled={busy === "import" || !importForm.rootPath || creationDisabled} onClick={importProject}>{busy === "import" ? <Loader2 className="spin" size={18} /> : <FolderOpen size={18} />} {busy === "import" && screenplayPath ? "导入并解析中" : "导入项目"}</button>
      </section>
      <section className="panel">
        <h2><FileText size={20} /> 引入剧本（选填）</h2>
        <p className="muted">选择剧本文本后，创建或导入项目时会调用文本模型解析，并自动填充世界观、角色库、单集规划和脚本初稿。</p>
        <label>剧本文件
          <div className="inputAction">
            <input value={screenplayPath} readOnly placeholder="选择 .txt / .md / .fountain 等可读取文本剧本" />
            <button type="button" onClick={chooseScreenplay}>选择文件</button>
          </div>
        </label>
        {screenplayPath && textModels.length > 0 && (
          <ProviderModelPicker
            providers={state.providers}
            models={textModels}
            providerId={screenplayProviderId}
            modelId={screenplayModelId}
            setProviderId={setScreenplayProviderId}
            setModelId={setScreenplayModelId}
          />
        )}
        {screenplayPath && textModels.length === 0 && <p className="muted">当前没有可用 text 模型。请先在左下角设置里添加 AI 厂商并同步模型。</p>}
        {screenplayError && <div className="notice inlineNotice">{screenplayError}</div>}
        {screenplayPath && <button type="button" onClick={() => setScreenplayPath("")}>清除剧本</button>}
      </section>
      <section className="panel">
        <h2>当前工作区</h2>
        <EmptyState title="没有打开项目" body="创建或选择项目后才会读取脚本、分镜、素材和任务。" />
      </section>
    </div>
  );
}

function GuidePhase({ id, index, title, goal, steps, tips = [] }: { id: string; index: string; title: string; goal: string; steps: string[]; tips?: string[] }) {
  return (
    <section id={id} className="guidePhase">
      <div className="guidePhaseHeader">
        <span>{index}</span>
        <div>
          <h3>{title}</h3>
          <p>{goal}</p>
        </div>
      </div>
      <ol className="guideList">
        {steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      {tips.length > 0 && (
        <div className="guideTips">
          <strong>实践建议</strong>
          <GuideChecklist items={tips} />
        </div>
      )}
    </section>
  );
}

function GuideChecklist({ items }: { items: string[] }) {
  return (
    <ul className="guideChecklist">
      {items.map((item) => <li key={item}>{item}</li>)}
    </ul>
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
    capabilities: ["text", "image", "video"],
    enabled: true
  });
  const [modelDraft, setModelDraft] = useState<ModelDraft>(emptyModelDraft);
  const [busy, setBusy] = useState<string | null>(null);
  const selectedMetadata = getProviderKindMetadata(provider.kind);
  const resetProviderDraft = (kind: ProviderKind = provider.kind) => {
    const metadata = getProviderKindMetadata(kind);
    setProvider({
      name: "",
      kind,
      baseUrl: metadata.defaultBaseUrl,
      officialUrl: metadata.officialUrl,
      consoleUrl: metadata.consoleUrl,
      pricingUrl: metadata.pricingUrl,
      billingNotes: metadata.billingNotes,
      apiKey: "",
      capabilities: ["text", "image", "video"],
      enabled: true
    });
  };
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
      resetProviderDraft(provider.kind);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const editProvider = (item: AIProviderConfig) => setProvider(providerToInput(item));
  const toggleProviderCapability = (capability: AICapability) => {
    const capabilities = provider.capabilities.includes(capability)
      ? provider.capabilities.filter((item) => item !== capability)
      : [...provider.capabilities, capability];
    setProvider({ ...provider, capabilities });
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
  const editModel = (model: AIModelConfig) => setModelDraft(modelToDraft(model));
  const resetModelDraft = () => setModelDraft({ ...emptyModelDraft, providerId: providers[0]?.id ?? "" });
  const saveModel = async () => {
    setBusy("model");
    try {
      const defaultParams = parseJsonRecord(modelDraft.defaultParamsJson || "{}", "默认参数 JSON");
      const priceMetadata = parseJsonRecord(modelDraft.priceMetadataJson || "{}", "价格元数据 JSON");
      const duration = modelDraft.maxDurationSeconds ? Number(modelDraft.maxDurationSeconds) : null;
      if (duration !== null && (!Number.isFinite(duration) || duration <= 0)) throw new Error("最大时长必须是大于 0 的数字。");
      const input: SaveModelInput = {
        id: modelDraft.id,
        providerId: modelDraft.providerId,
        modelId: modelDraft.modelId.trim(),
        capability: modelDraft.capability,
        defaultParams,
        maxDurationSeconds: duration,
        maxResolution: modelDraft.maxResolution.trim() || null,
        priceMetadata,
        enabled: modelDraft.enabled
      };
      await api().saveModel(input);
      resetModelDraft();
      await onChanged();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(null);
    }
  };
  const deleteModel = async (model: AIModelConfig) => {
    if (!window.confirm(`删除模型配置 ${model.modelId}？历史生成记录不会被清空。`)) return;
    setBusy(`delete-model-${model.id}`);
    try {
      await api().deleteModel(model.id);
      if (modelDraft.id === model.id) resetModelDraft();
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
        <label>Base URL<input value={provider.baseUrl} onChange={(event) => setProvider({ ...provider, baseUrl: event.target.value })} placeholder="例如：https://api.openai.com/v1 或 https://open.bigmodel.cn/api/paas/v4" /></label>
        <label>官网直达<input value={provider.officialUrl ?? ""} onChange={(event) => setProvider({ ...provider, officialUrl: event.target.value || null })} placeholder="https://..." /></label>
        <label>控制台直达<input value={provider.consoleUrl ?? ""} onChange={(event) => setProvider({ ...provider, consoleUrl: event.target.value || null })} placeholder="https://..." /></label>
        <label>价格/计费直达<input value={provider.pricingUrl ?? ""} onChange={(event) => setProvider({ ...provider, pricingUrl: event.target.value || null })} placeholder="https://..." /></label>
        <label>费用说明<textarea value={provider.billingNotes ?? ""} onChange={(event) => setProvider({ ...provider, billingNotes: event.target.value || null })} placeholder="例如：按官方模型调用量计费；额度、充值和账单以厂商控制台为准。" /></label>
        <label>API Key<input type="password" value={provider.apiKey ?? ""} onChange={(event) => setProvider({ ...provider, apiKey: event.target.value })} placeholder={provider.id ? "留空则保留原 API Key；填写后覆盖。" : "粘贴厂商控制台生成的 API Key，本地加密保存。"} /></label>
        <div className="capabilityPicker">
          {modelCapabilities.map((capability) => (
            <label className="checkboxLabel" key={capability}><input type="checkbox" checked={provider.capabilities.includes(capability)} onChange={() => toggleProviderCapability(capability)} /> {capability}</label>
          ))}
        </div>
        <label className="checkboxLabel"><input type="checkbox" checked={provider.enabled} onChange={(event) => setProvider({ ...provider, enabled: event.target.checked })} /> 启用厂商</label>
        <div className="actions">
          <button className="primary" disabled={busy === "provider" || !provider.name || !provider.baseUrl || provider.capabilities.length === 0} onClick={saveProvider}>{provider.id ? "保存厂商修改" : "保存厂商"}</button>
          {provider.id && <button onClick={() => resetProviderDraft(provider.kind)}>取消编辑</button>}
        </div>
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
            {providers.map((item) => <ProviderCard item={item} busy={busy === item.id} onEdit={() => editProvider(item)} onTest={() => test(item.id)} key={item.id} />)}
          </div>
        )}
        <h2>已配置模型</h2>
        <div className="modelEditor">
          <label>厂商<select value={modelDraft.providerId} onChange={(event) => setModelDraft({ ...modelDraft, providerId: event.target.value })}>
            <option value="">选择厂商</option>
            {providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          <label>模型 ID<input value={modelDraft.modelId} onChange={(event) => setModelDraft({ ...modelDraft, modelId: event.target.value })} placeholder="例如：gen4.5 / qwen-plus" /></label>
          <label>能力<select value={modelDraft.capability} onChange={(event) => setModelDraft({ ...modelDraft, capability: event.target.value as AICapability })}>{modelCapabilities.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
          <label>最大时长<input type="number" value={modelDraft.maxDurationSeconds} onChange={(event) => setModelDraft({ ...modelDraft, maxDurationSeconds: event.target.value })} placeholder="例如：10" /></label>
          <label>最大分辨率<input value={modelDraft.maxResolution} onChange={(event) => setModelDraft({ ...modelDraft, maxResolution: event.target.value })} placeholder="例如：1920x1080" /></label>
          <label className="checkboxLabel"><input type="checkbox" checked={modelDraft.enabled} onChange={(event) => setModelDraft({ ...modelDraft, enabled: event.target.checked })} /> 启用模型</label>
          <label>默认参数 JSON<textarea value={modelDraft.defaultParamsJson} onChange={(event) => setModelDraft({ ...modelDraft, defaultParamsJson: event.target.value })} placeholder='{"quality":"speed"}' /></label>
          <label>价格元数据 JSON<textarea value={modelDraft.priceMetadataJson} onChange={(event) => setModelDraft({ ...modelDraft, priceMetadataJson: event.target.value })} placeholder='{"source":"manual"}' /></label>
          <div className="actions">
            <button className="primary" disabled={busy === "model" || !modelDraft.providerId || !modelDraft.modelId.trim()} onClick={saveModel}><Save size={15} /> {modelDraft.id ? "保存模型修改" : "新增模型"}</button>
            {modelDraft.id && <button onClick={resetModelDraft}>取消编辑</button>}
          </div>
        </div>
        {models.length === 0 ? <p className="muted">尚未配置模型。</p> : <div className="table">{models.map((item) => (
          <div className="tableRow" key={item.id}>
            <strong>{item.modelId}</strong>
            <span>{providers.find((providerItem) => providerItem.id === item.providerId)?.name ?? "未知厂商"}</span>
            <span>{item.capability}</span>
            <span>{isEnabled(item.enabled) ? "启用" : "停用"}</span>
            <div className="actions">
              <button onClick={() => editModel(item)}><Pencil size={14} /> 编辑</button>
              <button className="danger" disabled={busy === `delete-model-${item.id}`} onClick={() => deleteModel(item)}><Trash2 size={14} /> 删除</button>
            </div>
          </div>
        ))}</div>}
      </section>
    </div>
  );
}

function ProviderCard({ item, busy, onEdit, onTest }: { item: AIProviderConfig; busy: boolean; onEdit(): void; onTest(): void }) {
  const metadata = getProviderKindMetadata(item.kind);
  return (
    <article className="providerCard">
      <div className="providerCardHeader">
        <div>
          <strong>{item.name}</strong>
          <span>{metadata.displayName} · {item.kind}</span>
        </div>
        <div className="actions">
          <button onClick={onEdit}><Pencil size={14} /> 编辑</button>
          <button onClick={onTest}>{busy ? "测试中" : "连通性测试"}</button>
        </div>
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
  const [busy, setBusy] = useState<"generate" | "save" | "revise" | "restore" | "merge" | "delete" | null>(null);
  const [streamRequestId, setStreamRequestId] = useState("");
  const [streamText, setStreamText] = useState("");
  const [streamError, setStreamError] = useState("");
  const [selectedScriptId, setSelectedScriptId] = useState("");
  const [selectedEpisodeId, setSelectedEpisodeId] = useState("");
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editBody, setEditBody] = useState("");
  const [revisionInstruction, setRevisionInstruction] = useState("");
  const [mergeBaseVersionId, setMergeBaseVersionId] = useState("");
  const [mergeLocalVersionId, setMergeLocalVersionId] = useState("");
  const [mergeRemoteVersionId, setMergeRemoteVersionId] = useState("");
  const [mergeTitle, setMergeTitle] = useState("");
  const [mergeBody, setMergeBody] = useState("");
  const [mergeSummary, setMergeSummary] = useState("");
  const [mergeConflictCount, setMergeConflictCount] = useState(0);

  const sortedScripts = useMemo(() => {
    if (!workspace) return [];
    return [...workspace.scripts].sort((left, right) => {
      const leftEpisode = workspace.episodes.find((episode) => episode.id === left.episodeId);
      const rightEpisode = workspace.episodes.find((episode) => episode.id === right.episodeId);
      const leftNumber = leftEpisode?.episodeNumber ?? Number.MAX_SAFE_INTEGER;
      const rightNumber = rightEpisode?.episodeNumber ?? Number.MAX_SAFE_INTEGER;
      if (leftNumber !== rightNumber) return leftNumber - rightNumber;
      return new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime();
    });
  }, [workspace]);
  const selectedScript = sortedScripts.find((script) => script.id === selectedScriptId) ?? sortedScripts[0] ?? null;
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
    setBrief({ topic: "", audience: "", durationSeconds: 60, platform: "", style: "", constraints: "" });
    setBusy(null);
    setStreamRequestId("");
    setStreamText("");
    setStreamError("");
    setSelectedScriptId("");
    setSelectedEpisodeId("");
    setEditing(false);
    setEditTitle("");
    setEditBody("");
    setRevisionInstruction("");
    setMergeBaseVersionId("");
    setMergeLocalVersionId("");
    setMergeRemoteVersionId("");
    setMergeTitle("");
    setMergeBody("");
    setMergeSummary("");
    setMergeConflictCount(0);
  }, [workspace?.project.id]);

  useEffect(() => {
    if (!selectedScript) return;
    if (!selectedScriptId) setSelectedScriptId(selectedScript.id);
    if (!editing) {
      setEditTitle(selectedScript.title);
      setEditBody(selectedScript.body);
    }
  }, [selectedScript, selectedScriptId, editing]);

  useEffect(() => {
    if (!selectedScript || selectedVersions.length === 0) return;
    const oldest = selectedVersions[selectedVersions.length - 1];
    const newest = selectedVersions[0];
    if (!selectedVersions.some((version) => version.id === mergeBaseVersionId)) setMergeBaseVersionId(oldest.id);
    if (!selectedVersions.some((version) => version.id === mergeLocalVersionId)) setMergeLocalVersionId(newest.id);
    if (!selectedVersions.some((version) => version.id === mergeRemoteVersionId)) setMergeRemoteVersionId(newest.id);
  }, [selectedScript?.id, selectedVersions.length, mergeBaseVersionId, mergeLocalVersionId, mergeRemoteVersionId]);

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
      const script = await api().generateScriptStream({ requestId, projectId: workspace.project.id, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, episodeId: selectedEpisodeId || null, brief: { ...brief, projectId: workspace.project.id } });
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
  const deleteSelectedScript = async () => {
    if (!selectedScript) return;
    if (!window.confirm(`确定删除脚本「${selectedScript.title}」吗？已生成的分镜会保留，但会解除脚本关联。`)) return;
    setBusy("delete");
    try {
      await api().deleteScript(selectedScript.id);
      setSelectedScriptId("");
      setEditing(false);
      await onChanged();
    } catch (error) {
      window.alert(`删除脚本失败：${formatErrorMessage(error)}`);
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
  const confirmVersion = async (version: ScriptVersion) => {
    if (!selectedScript) return;
    setBusy("restore");
    try {
      await api().confirmScriptVersion(selectedScript.id, version.id);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const previewMerge = async () => {
    if (!selectedScript || !mergeBaseVersionId || !mergeLocalVersionId || !mergeRemoteVersionId) return;
    setBusy("merge");
    try {
      const preview = await api().previewScriptMerge({
        scriptId: selectedScript.id,
        baseVersionId: mergeBaseVersionId,
        localVersionId: mergeLocalVersionId,
        remoteVersionId: mergeRemoteVersionId
      });
      setMergeTitle(preview.mergedTitle);
      setMergeBody(preview.mergedBody);
      setMergeConflictCount(preview.conflicts.length);
      setMergeSummary(preview.hasConflicts ? "手动处理冲突后应用三方合并。" : "自动三方合并脚本版本。");
    } finally {
      setBusy(null);
    }
  };
  const applyMerge = async () => {
    if (!selectedScript || !mergeTitle.trim() || !mergeBody.trim()) return;
    setBusy("merge");
    try {
      await api().applyScriptMerge({
        scriptId: selectedScript.id,
        baseVersionId: mergeBaseVersionId,
        localVersionId: mergeLocalVersionId,
        remoteVersionId: mergeRemoteVersionId,
        mergedTitle: mergeTitle,
        mergedBody: mergeBody,
        changeSummary: mergeSummary
      });
      setMergeTitle("");
      setMergeBody("");
      setMergeConflictCount(0);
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
        <label>绑定集数<select value={selectedEpisodeId} onChange={(event) => setSelectedEpisodeId(event.target.value)}><option value="">不绑定集数</option>{workspace.episodes.map((episode) => <option value={episode.id} key={episode.id}>E{episode.episodeNumber} · {episode.title}{episode.confirmedVersionId ? "" : "（未确认）"}</option>)}</select></label>
        <label>本集脚本目标<input value={brief.topic} onChange={(event) => setBrief({ ...brief, topic: event.target.value })} placeholder="例如：林夏第一次发现妹妹失踪案与便利店有关，并在结尾收到匿名短信。" /></label>
        <label>观众预期<input value={brief.audience} onChange={(event) => setBrief({ ...brief, audience: event.target.value })} placeholder="例如：喜欢强钩子、快节奏反转、每集 60 秒内有明确悬念的竖屏短剧观众。" /></label>
        <div className="row">
          <label>目标时长<input type="number" value={brief.durationSeconds} onChange={(event) => setBrief({ ...brief, durationSeconds: Number(event.target.value) })} placeholder="60" /></label>
          <label>发布平台<input value={brief.platform} onChange={(event) => setBrief({ ...brief, platform: event.target.value })} placeholder="例如：抖音短剧 / 视频号 / B 站竖屏 / 小红书" /></label>
        </div>
        <label>本集风格<input value={brief.style} onChange={(event) => setBrief({ ...brief, style: event.target.value })} placeholder="例如：开场 3 秒强钩子、对话短句、悬疑压迫感、结尾必须反转。" /></label>
        <label>脚本约束<textarea value={brief.constraints} onChange={(event) => setBrief({ ...brief, constraints: event.target.value })} placeholder="例如：必须使用已确认世界观和已锁定角色；不能新增未登记主角；保留上一集结尾状态；输出旁白、对白、镜头建议和结尾悬念。" /></label>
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
        {sortedScripts.length === 0 ? (
          <EmptyState title="没有脚本" body="生成成功后，AI 返回内容会保存在这里。" />
        ) : (
          <div className="scriptWorkspace">
            <div className="scriptTabs">
              {sortedScripts.map((script) => (
                <button className={script.id === selectedScript?.id ? "selected" : ""} key={script.id} onClick={() => { setSelectedScriptId(script.id); setEditing(false); }}>
                  <FileText size={15} /> {scriptEpisodeLabel(workspace, script)}{script.title}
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
                    <button className="danger" disabled={busy === "delete"} onClick={deleteSelectedScript}><Trash2 size={15} /> 删除</button>
                  </div>
                </div>
                {editing ? (
                  <div className="editorStack">
                    <label>标题<input value={editTitle} onChange={(event) => setEditTitle(event.target.value)} placeholder="例如：第 3 集：便利店里的第二个影子" /></label>
                    <label>Markdown 正文<textarea className="scriptEditor" value={editBody} onChange={(event) => setEditBody(event.target.value)} placeholder="保留标题、剧情节拍、旁白、对白、镜头建议和结尾悬念等结构。" /></label>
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
                          <span>{formatDateTime(version.createdAt)}{selectedScript.confirmedVersionId === version.id ? " · 已确认" : ""}</span>
                        </div>
                        <p>{version.changeSummary ?? "未填写修改说明。"}</p>
                        <p className="muted">{scriptVersionDiff(selectedScript, version)}</p>
                        <div className="actions">
                          <button disabled={busy === "restore" || version.versionNumber === selectedVersions[0]?.versionNumber} onClick={() => restoreVersion(version)}><RotateCcw size={14} /> 恢复</button>
                          <button disabled={busy === "restore" || selectedScript.confirmedVersionId === version.id} onClick={() => confirmVersion(version)}><Lock size={14} /> 确认</button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
                <section>
                  <h3><History size={16} /> 三方合并</h3>
                  <div className="mergeGrid">
                    <label>Base<select value={mergeBaseVersionId} onChange={(event) => setMergeBaseVersionId(event.target.value)}>{selectedVersions.map((version) => <option key={version.id} value={version.id}>v{version.versionNumber} · {versionSourceLabel(version.source)}</option>)}</select></label>
                    <label>Local<select value={mergeLocalVersionId} onChange={(event) => setMergeLocalVersionId(event.target.value)}>{selectedVersions.map((version) => <option key={version.id} value={version.id}>v{version.versionNumber} · {versionSourceLabel(version.source)}</option>)}</select></label>
                    <label>Remote<select value={mergeRemoteVersionId} onChange={(event) => setMergeRemoteVersionId(event.target.value)}>{selectedVersions.map((version) => <option key={version.id} value={version.id}>v{version.versionNumber} · {versionSourceLabel(version.source)}</option>)}</select></label>
                  </div>
                  <div className="actions">
                    <button disabled={busy === "merge" || selectedVersions.length < 2} onClick={previewMerge}><History size={14} /> 生成合并预览</button>
                    <button disabled={busy === "merge" || !mergeTitle.trim() || !mergeBody.trim()} onClick={applyMerge}><Save size={14} /> 应用为新版本</button>
                  </div>
                  {(mergeTitle || mergeBody) && (
                    <div className="editorStack">
                      <p className={mergeConflictCount > 0 ? "warningText" : "muted"}>{mergeConflictCount > 0 ? `存在 ${mergeConflictCount} 处冲突，请处理 <<<<<<< / ======= / >>>>>>> 标记后再应用。` : "没有检测到行级冲突，可直接应用合并版本。"}</p>
                      <label>合并标题<input value={mergeTitle} onChange={(event) => setMergeTitle(event.target.value)} placeholder="处理冲突后的最终脚本标题" /></label>
                      <label>合并正文<textarea className="scriptEditor" value={mergeBody} onChange={(event) => setMergeBody(event.target.value)} placeholder="处理 LOCAL / REMOTE 冲突标记后，保留最终可生成分镜的完整正文。" /></label>
                      <label>合并说明<input value={mergeSummary} onChange={(event) => setMergeSummary(event.target.value)} placeholder="例如：合并本地节奏修改和远端对白修改。" /></label>
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function scriptVersionDiff(script: ScriptDocument, version: ScriptVersion) {
  const changes: string[] = [];
  if (script.title !== version.title) changes.push("标题不同");
  if (script.body !== version.body) {
    const currentLines = script.body.split(/\r?\n/);
    const versionLines = version.body.split(/\r?\n/);
    const changedLineCount = Math.max(currentLines.length, versionLines.length) - currentLines.filter((line, index) => line === versionLines[index]).length;
    changes.push(`正文约 ${changedLineCount} 行不同`);
  }
  return changes.length > 0 ? `与当前版差异：${changes.join("、")}` : "与当前版一致。";
}

function scriptEpisodeLabel(workspace: ProjectWorkspace, script: ScriptDocument) {
  const episode = workspace.episodes.find((item) => item.id === script.episodeId);
  return episode ? `E${episode.episodeNumber} · ` : "";
}

function MarkdownReader({ body }: { body: string }) {
  const nodes: React.ReactNode[] = [];
  const lines = body.split(/\r?\n/);
  let code: string[] = [];
  let inCode = false;
  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    nodes.push(<p key={`p-${nodes.length}`}>{renderMarkdownInline(paragraph.join(" "))}</p>);
    paragraph = [];
  };
  const flushList = () => {
    if (!list || list.items.length === 0) return;
    const children = list.items.map((item, index) => <li key={index}>{renderMarkdownInline(item)}</li>);
    nodes.push(list.ordered ? <ol key={`ol-${nodes.length}`}>{children}</ol> : <ul key={`ul-${nodes.length}`}>{children}</ul>);
    list = null;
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
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      flushList();
      nodes.push(<hr key={`hr-${nodes.length}`} />);
      return;
    }
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      const text = renderMarkdownInline(heading[2]);
      nodes.push(level === 1 ? <h1 key={`h-${nodes.length}`}>{text}</h1> : level === 2 ? <h2 key={`h-${nodes.length}`}>{text}</h2> : <h3 key={`h-${nodes.length}`}>{text}</h3>);
      return;
    }
    const unorderedBullet = trimmed.match(/^[-*]\s+(.+)$/);
    const orderedBullet = trimmed.match(/^\d+[.)]\s+(.+)$/);
    if (unorderedBullet || orderedBullet) {
      flushParagraph();
      const ordered = Boolean(orderedBullet);
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((unorderedBullet ?? orderedBullet)![1]);
      return;
    }
    if (trimmed.startsWith(">")) {
      flushParagraph();
      flushList();
      nodes.push(<blockquote key={`q-${nodes.length}`}>{renderMarkdownInline(trimmed.replace(/^>\s?/, ""))}</blockquote>);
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

function renderMarkdownInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    const token = match[0];
    const key = `inline-${nodes.length}-${match.index}`;
    if (token.startsWith("`")) {
      nodes.push(<code key={key}>{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**") || token.startsWith("__")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function StoryboardView({
  workspace,
  providers,
  models,
  textModels,
  videoModels,
  generation,
  setGeneration,
  onChanged
}: {
  workspace: ProjectWorkspace | null;
  providers: AIProviderConfig[];
  models: AIModelConfig[];
  textModels: AIModelConfig[];
  videoModels: AIModelConfig[];
  generation: StoryboardGenerationState;
  setGeneration: React.Dispatch<React.SetStateAction<StoryboardGenerationState>>;
  onChanged(): void;
}) {
  const [textProviderId, setTextProviderId] = useState("");
  const [textModelId, setTextModelId] = useState("");
  const [videoProviderId, setVideoProviderId] = useState("");
  const [videoModelId, setVideoModelId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [editingSceneId, setEditingSceneId] = useState("");
  const [sceneDraft, setSceneDraft] = useState<UpdateSceneDraft | null>(null);
  const latestVideoJobByScene = useMemo(() => {
    const map = new Map<string, VideoGenerationJob>();
    if (!workspace) return map;
    for (const job of workspace.videoJobs) {
      const current = map.get(job.sceneId);
      if (!current || job.createdAt > current.createdAt) map.set(job.sceneId, job);
    }
    return map;
  }, [workspace]);
  const sortedScripts = useMemo(() => {
    if (!workspace) return [];
    return [...workspace.scripts].sort((left, right) => {
      const leftEpisode = workspace.episodes.find((episode) => episode.id === left.episodeId);
      const rightEpisode = workspace.episodes.find((episode) => episode.id === right.episodeId);
      const leftNumber = leftEpisode?.episodeNumber ?? Number.MAX_SAFE_INTEGER;
      const rightNumber = rightEpisode?.episodeNumber ?? Number.MAX_SAFE_INTEGER;
      if (leftNumber !== rightNumber) return leftNumber - rightNumber;
      return left.createdAt.localeCompare(right.createdAt);
    });
  }, [workspace]);

  useEffect(() => {
    setBusy(null);
    setEditingSceneId("");
    setSceneDraft(null);
  }, [workspace?.project.id]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目。" />;
  const storyboardGenerating = generation.running && generation.projectId === workspace.project.id;
  const storyboardStreamText = generation.projectId === workspace.project.id ? generation.streamText : "";
  const storyboardStreamError = generation.projectId === workspace.project.id ? generation.streamError : "";
  const storyboardStreamVisible = generation.projectId === workspace.project.id && generation.showStream;
  const generateStoryboard = async () => {
    if (sortedScripts.length === 0 || generation.running) return;
    const selectedModel = textModels.find((item) => item.id === textModelId) ?? textModels[0];
    if (!selectedModel) return;
    setGeneration({
      projectId: workspace.project.id,
      running: true,
      requestId: "",
      showStream: true,
      streamText: "",
      streamError: ""
    });
    try {
      for (const script of sortedScripts) {
        const requestId = createRequestId();
        setGeneration((current) => ({
          ...current,
          projectId: workspace.project.id,
          running: true,
          requestId,
          showStream: true,
          streamText: `${current.streamText}${current.streamText ? "\n\n" : ""}=== ${scriptEpisodeLabel(workspace, script)}${script.title} ===\n`,
          streamError: ""
        }));
        await api().generateStoryboardStream({ requestId, projectId: workspace.project.id, providerId: selectedModel.providerId, modelConfigId: selectedModel.id, scriptId: script.id });
      }
      await onChanged();
    } catch (error) {
      setGeneration((current) => ({
        ...current,
        running: false,
        showStream: true,
        streamError: formatErrorMessage(error)
      }));
    } finally {
      setGeneration((current) => ({
        ...current,
        running: false,
        requestId: ""
      }));
    }
  };
  const createVideoJob = async (sceneId: string) => {
    const selectedModel = videoModels.find((item) => item.id === videoModelId) ?? videoModels[0];
    if (!selectedModel) return;
    setBusy(sceneId);
    try {
      const job = await api().createVideoJob({ projectId: workspace.project.id, sceneId, providerId: selectedModel.providerId, modelConfigId: selectedModel.id });
      await onChanged();
      if (job.status === "failed") {
        window.alert(`创建视频任务失败：${job.errorLog ?? "远端视频服务未返回明确失败原因。"}`);
      }
    } catch (error) {
      window.alert(`创建视频任务失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  const pollSceneVideoJob = async (jobId: string) => {
    setBusy(`poll:${jobId}`);
    try {
      const job = await api().pollVideoJob(jobId);
      await onChanged();
      if (job.status === "failed") {
        window.alert(`视频任务失败：${job.errorLog ?? "远端视频服务未返回明确失败原因。"}`);
      }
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
      audioPrompt: scene.audioPrompt,
      characterIds: parseJsonArray(scene.characterIdsJson),
      containsFace: Boolean(scene.containsFace),
      requiresIdentityConsistency: Boolean(scene.requiresIdentityConsistency)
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
  const restoreSceneVersion = async (sceneId: string, versionId: string) => {
    setBusy(`restore-scene:${sceneId}`);
    try {
      await api().restoreStoryboardSceneVersion(sceneId, versionId);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const deleteScene = async (scene: StoryboardScene) => {
    if (!window.confirm(`确定删除分镜「${scene.title}」吗？关联的视频任务也会一并移除。`)) return;
    setBusy(`delete-scene:${scene.id}`);
    try {
      await api().deleteStoryboardScene(scene.id);
      if (editingSceneId === scene.id) {
        setEditingSceneId("");
        setSceneDraft(null);
      }
      await onChanged();
    } catch (error) {
      window.alert(`删除分镜失败：${formatErrorMessage(error)}`);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="stack">
      <section className="panel">
        <h2>分镜生成</h2>
        {sortedScripts.length === 0 ? <EmptyState title="没有脚本" body="先在策划脚本页生成脚本，分镜会按脚本绑定集数从小到大批量生成。" /> : textModels.length === 0 ? <EmptyState title="未配置可用文本模型" body={textModelEmptyBody(models)} /> : (
          <>
            <ProviderModelPicker providers={providers} models={textModels} providerId={textProviderId} modelId={textModelId} setProviderId={setTextProviderId} setModelId={setTextModelId} />
            <p className="muted">将按脚本绑定集数顺序生成全部脚本分镜；未绑定集数的脚本排在最后。</p>
            <button className="primary" disabled={storyboardGenerating || generation.running || textModels.length === 0} onClick={generateStoryboard}>{storyboardGenerating ? <Loader2 className="spin" size={16} /> : <Sparkles size={16} />} {storyboardGenerating ? "生成中" : "按集数生成全部分镜"}</button>
            {storyboardStreamVisible && (
              <div className="streamBox">
                <div><strong>分镜实时输出</strong><span>{storyboardStreamError || "模型输出会先实时展示，完整 JSON 校验通过后才写入数据库。"}</span></div>
                <pre>{storyboardStreamText || "等待模型返回..."}</pre>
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
        {workspace.scenes.length === 0 ? <EmptyState title="没有分镜" body="分镜会来自 AI 输出并落库。" /> : workspace.scenes.map((scene) => {
          const latestVideoJob = latestVideoJobByScene.get(scene.id) ?? null;
          const videoGenerating = latestVideoJob?.status === "queued" || latestVideoJob?.status === "running";
          return (
          <article className={`scene ${busy === scene.id || videoGenerating ? "videoSubmitting" : ""}`} key={scene.id}>
            {editingSceneId === scene.id && sceneDraft ? (
              <div className="sceneEditor">
                <label>标题<input value={sceneDraft.title} onChange={(event) => setSceneDraft({ ...sceneDraft, title: event.target.value })} placeholder="例如：林夏发现监控盲区" /></label>
                <label>画面描述<textarea value={sceneDraft.description} onChange={(event) => setSceneDraft({ ...sceneDraft, description: event.target.value })} placeholder="描述画面中人物、地点、动作、情绪和关键信息。" /></label>
                <div className="row">
                  <label>景别<input value={sceneDraft.shotType} onChange={(event) => setSceneDraft({ ...sceneDraft, shotType: event.target.value })} placeholder="例如：近景 / 中景 / 过肩 / 特写" /></label>
                  <label>运镜<input value={sceneDraft.cameraMove} onChange={(event) => setSceneDraft({ ...sceneDraft, cameraMove: event.target.value })} placeholder="例如：缓慢推近 / 手持跟拍 / 固定镜头" /></label>
                </div>
                <label>时长<input type="number" value={sceneDraft.durationSeconds} onChange={(event) => setSceneDraft({ ...sceneDraft, durationSeconds: Number(event.target.value) })} placeholder="5" /></label>
                  <label>视频提示词<textarea value={sceneDraft.videoPrompt} onChange={(event) => setSceneDraft({ ...sceneDraft, videoPrompt: event.target.value })} placeholder="写给视频模型的画面提示词，包含角色、地点、动作、光线、镜头和风格。" /></label>
                  <label>音频提示词<textarea value={sceneDraft.audioPrompt} onChange={(event) => setSceneDraft({ ...sceneDraft, audioPrompt: event.target.value })} placeholder="例如：低频环境音、雨声、压低音量的旁白、门铃声。" /></label>
                  <label>绑定角色</label>
                  <div className="templateRow">
                    {workspace.characters.map((character) => (
                      <button className={sceneDraft.characterIds.includes(character.id) ? "selected" : ""} key={character.id} type="button" onClick={() => {
                        const set = new Set(sceneDraft.characterIds);
                        if (set.has(character.id)) set.delete(character.id);
                        else set.add(character.id);
                        setSceneDraft({ ...sceneDraft, characterIds: [...set] });
                      }}>{character.name}{character.status === "locked" ? "" : "（未锁定）"}</button>
                    ))}
                  </div>
                  <label className="checkboxLabel"><input type="checkbox" checked={sceneDraft.containsFace} onChange={(event) => setSceneDraft({ ...sceneDraft, containsFace: event.target.checked })} /> 镜头包含角色人脸</label>
                  <label className="checkboxLabel"><input type="checkbox" checked={sceneDraft.requiresIdentityConsistency} onChange={(event) => setSceneDraft({ ...sceneDraft, requiresIdentityConsistency: event.target.checked })} /> 需要角色人脸一致性</label>
                <div className="actions">
                  <button disabled={busy === `edit:${scene.id}`} onClick={() => saveScene(scene)}><Save size={15} /> 保存分镜</button>
                  <button className="danger" disabled={busy === `delete-scene:${scene.id}`} onClick={() => deleteScene(scene)}><Trash2 size={15} /> 删除分镜</button>
                  <button onClick={() => { setEditingSceneId(""); setSceneDraft(null); }}>取消</button>
                </div>
              </div>
            ) : (
              <>
                <div><span>{scene.sceneNumber}</span><h3>{scene.title}</h3><p>{scene.description}</p></div>
                <dl><dt>景别</dt><dd>{scene.shotType}</dd><dt>运镜</dt><dd>{scene.cameraMove}</dd><dt>时长</dt><dd>{scene.durationSeconds}s</dd><dt>版本</dt><dd>{sceneVersionCount(workspace, scene.id)} 个</dd></dl>
                <p className="muted">角色：{characterNames(workspace, scene.characterIdsJson)} · 人脸一致性：{scene.containsFace && scene.requiresIdentityConsistency ? "强制" : "不强制"}</p>
                <pre>{scene.videoPrompt}</pre>
                <SceneVideoJobStatus job={latestVideoJob} busy={busy} onPoll={() => latestVideoJob && pollSceneVideoJob(latestVideoJob.id)} />
                <div className="actions">
                  <button onClick={() => startEditScene(scene)}><Pencil size={15} /> 编辑分镜</button>
                  <button disabled={videoModels.length === 0 || busy === scene.id || videoGenerating} onClick={() => createVideoJob(scene.id)}>{busy === scene.id ? <Loader2 className="spin" size={16} /> : <Play size={16} />} {busy === scene.id ? "提交中" : "生成视频任务"}</button>
                  <button className="danger" disabled={busy === `delete-scene:${scene.id}`} onClick={() => deleteScene(scene)}><Trash2 size={15} /> 删除分镜</button>
                </div>
                <SceneVersionList scene={scene} versions={workspace.sceneVersions.filter((version) => version.sceneId === scene.id)} busy={busy} onRestore={(versionId) => restoreSceneVersion(scene.id, versionId)} />
              </>
            )}
          </article>
        );})}
      </section>
    </div>
  );
}

function SceneVideoJobStatus({ job, busy, onPoll }: { job: VideoGenerationJob | null; busy: string | null; onPoll(): void }) {
  if (!job) return null;
  const generating = job.status === "queued" || job.status === "running";
  return (
    <div className={`sceneVideoStatus ${job.status}`}>
      <div>
        <strong>{generating && <span className="statusPulse" />} {statusLabel(job.status)}</strong>
        <span>{job.modelId} · {job.durationSeconds}s</span>
      </div>
      {job.errorLog && <p>{job.errorLog}</p>}
      <button disabled={!job.remoteJobId || job.status === "succeeded" || busy === `poll:${job.id}`} onClick={onPoll}>
        {busy === `poll:${job.id}` ? <Loader2 className="spin" size={14} /> : <RefreshCw size={14} />} 刷新状态
      </button>
    </div>
  );
}

type UpdateSceneDraft = Pick<StoryboardScene, "title" | "description" | "shotType" | "cameraMove" | "durationSeconds" | "videoPrompt" | "audioPrompt"> & {
  characterIds: string[];
  containsFace: boolean;
  requiresIdentityConsistency: boolean;
};

function sceneVersionCount(workspace: ProjectWorkspace, sceneId: string) {
  return workspace.sceneVersions.filter((version) => version.sceneId === sceneId).length;
}

function SceneVersionList({ scene, versions, busy, onRestore }: { scene: StoryboardScene; versions: ProjectWorkspace["sceneVersions"]; busy: string | null; onRestore(versionId: string): void }) {
  if (versions.length === 0) return null;
  return (
    <details className="versionDetails">
      <summary>版本历史与差异</summary>
      <div className="versionList">
        {versions.map((version) => (
          <article className="versionItem" key={version.id}>
            <div><strong>v{version.versionNumber} · {versionSourceLabel(version.source)}</strong><span>{formatDateTime(version.createdAt)}</span></div>
            <p>{version.changeSummary ?? "未填写修改说明。"}</p>
            <p className="muted">{sceneVersionDiff(scene, version)}</p>
            <button disabled={busy === `restore-scene:${scene.id}`} onClick={() => onRestore(version.id)}><RotateCcw size={14} /> 恢复此版本</button>
          </article>
        ))}
      </div>
    </details>
  );
}

function sceneVersionDiff(scene: StoryboardScene, version: ProjectWorkspace["sceneVersions"][number]) {
  const changed = [
    scene.title !== version.title ? "标题" : "",
    scene.description !== version.description ? "描述" : "",
    scene.shotType !== version.shotType ? "景别" : "",
    scene.cameraMove !== version.cameraMove ? "运镜" : "",
    scene.durationSeconds !== version.durationSeconds ? "时长" : "",
    scene.videoPrompt !== version.videoPrompt ? "视频提示词" : "",
    scene.audioPrompt !== version.audioPrompt ? "音频提示词" : "",
    scene.characterIdsJson !== version.characterIdsJson ? "角色绑定" : ""
  ].filter(Boolean);
  return changed.length > 0 ? `与当前版差异：${changed.join("、")}` : "与当前版一致。";
}

function characterNames(workspace: ProjectWorkspace, characterIdsJson: string) {
  const names = parseJsonArray(characterIdsJson)
    .map((id) => workspace.characters.find((character) => character.id === id)?.name)
    .filter(Boolean);
  return names.length > 0 ? names.join("、") : "未绑定";
}

function TimelineView({ workspace, onChanged }: { workspace: ProjectWorkspace | null; onChanged(): void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [commentBody, setCommentBody] = useState("");
  const [commentLocator, setCommentLocator] = useState("");
  const [locatedCommentId, setLocatedCommentId] = useState("");
  const [selectedClipId, setSelectedClipId] = useState("");
  const [timelineHistory, setTimelineHistory] = useState<{ undo: string[]; redo: string[] }>({ undo: [], redo: [] });

  useEffect(() => {
    setBusy(null);
    setCommentBody("");
    setCommentLocator("");
    setLocatedCommentId("");
    setSelectedClipId("");
  }, [workspace?.project.id]);

  if (!workspace) return <EmptyState title="没有打开项目" body="先创建项目。" />;
  const timelineComments = workspace.comments.filter((comment) => comment.targetType === "timeline");
  const completedJobs = workspace.videoJobs.filter((job) => job.status === "succeeded").length;
  const openComments = timelineComments.filter((comment) => comment.status === "open").length;
  const primaryTimeline = workspace.timelines[0] ?? null;
  const exportJobs = workspace.exportJobs ?? [];

  useEffect(() => {
    setTimelineHistory({ undo: [], redo: [] });
  }, [primaryTimeline?.id]);

  const rememberTimelineSnapshot = () => {
    if (!primaryTimeline?.tracksJson) return;
    setTimelineHistory((current) => {
      if (current.undo[current.undo.length - 1] === primaryTimeline.tracksJson) return { ...current, redo: [] };
      return { undo: [...current.undo, primaryTimeline.tracksJson].slice(-40), redo: [] };
    });
  };
  const restoreTimelineSnapshot = async (mode: "undo" | "redo") => {
    if (!primaryTimeline) return;
    const source = mode === "undo" ? timelineHistory.undo : timelineHistory.redo;
    const target = source[source.length - 1];
    if (!target) return;
    setTimelineHistory((current) => mode === "undo"
      ? { undo: current.undo.slice(0, -1), redo: [...current.redo, primaryTimeline.tracksJson].slice(-40) }
      : { undo: [...current.undo, primaryTimeline.tracksJson].slice(-40), redo: current.redo.slice(0, -1) });
    setBusy(mode);
    try {
      await api().restoreTimelineTracks({
        projectId: workspace.project.id,
        timelineId: primaryTimeline.id,
        tracksJson: target,
        summary: mode === "undo" ? "撤销时间线编辑。" : "恢复时间线编辑。"
      });
      setSelectedClipId("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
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
  const addAssetToTimeline = async (asset: Asset) => {
    if (!primaryTimeline) return;
    rememberTimelineSnapshot();
    setBusy(`add-asset:${asset.id}`);
    try {
      await api().addAssetToTimeline({
        projectId: workspace.project.id,
        timelineId: primaryTimeline.id,
        assetId: asset.id
      });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const deleteAsset = async (asset: Asset) => {
    if (!window.confirm(`确定从素材库删除「${fileName(asset.filePath)}」吗？引用它的时间线片段也会移除，但不会删除磁盘原文件。`)) return;
    rememberTimelineSnapshot();
    setBusy(`delete-asset:${asset.id}`);
    try {
      await api().deleteAsset(workspace.project.id, asset.id);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const updateClip = async (clipId: string, patch: TimelineClipPatch) => {
    if (!primaryTimeline) return;
    rememberTimelineSnapshot();
    setBusy(`clip:${clipId}`);
    try {
      await api().updateTimelineClip({
        ...patch,
        projectId: workspace.project.id,
        timelineId: primaryTimeline.id,
        clipId
      });
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const removeClip = async (clipId: string) => {
    if (!primaryTimeline) return;
    rememberTimelineSnapshot();
    setBusy(`clip:${clipId}`);
    try {
      await api().removeTimelineClip({
        projectId: workspace.project.id,
        timelineId: primaryTimeline.id,
        clipId
      });
      if (selectedClipId === clipId) setSelectedClipId("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const splitClip = async (clip: ParsedTimelineClip, trackType: string | undefined, splitAtSeconds: number) => {
    if (!primaryTimeline || !clip.id || !clip.assetId) return;
    const startSeconds = Number(clip.startSeconds ?? 0);
    const durationSeconds = Number(clip.durationSeconds ?? 1);
    const splitOffset = roundTime(splitAtSeconds - startSeconds);
    if (splitOffset <= 0.1 || splitOffset >= durationSeconds - 0.1) {
      window.alert("播放头需要位于片段内部，且距离片段首尾至少 0.1 秒。");
      return;
    }

    const sourceIn = Number(clip.inSeconds ?? 0);
    const sourceOut = Number(clip.outSeconds ?? sourceIn + durationSeconds);
    const leftDuration = roundTime(splitOffset);
    const rightDuration = roundTime(durationSeconds - splitOffset);
    const rightIn = roundTime(Math.min(sourceOut, sourceIn + leftDuration));

    rememberTimelineSnapshot();
    setBusy(`clip:${clip.id}`);
    try {
      await api().updateTimelineClip({
        projectId: workspace.project.id,
        timelineId: primaryTimeline.id,
        clipId: clip.id,
        durationSeconds: leftDuration,
        outSeconds: rightIn
      });
      const updatedTimeline = await api().addAssetToTimeline({
        projectId: workspace.project.id,
        timelineId: primaryTimeline.id,
        assetId: clip.assetId,
        trackType: isTimelineTrackType(trackType) ? trackType : undefined,
        title: `${clip.title?.trim() || "片段"} 后段`,
        startSeconds: roundTime(startSeconds + leftDuration),
        durationSeconds: rightDuration
      });
      const createdClip = parseTimelineTracks(updatedTimeline.tracksJson)
        .flatMap((track) => track.clips ?? [])
        .find((item) => item.assetId === clip.assetId && roundTime(Number(item.startSeconds ?? 0)) === roundTime(startSeconds + leftDuration) && roundTime(Number(item.durationSeconds ?? 0)) === rightDuration);
      if (createdClip?.id) {
        await api().updateTimelineClip({
          projectId: workspace.project.id,
          timelineId: primaryTimeline.id,
          clipId: createdClip.id,
          inSeconds: rightIn,
          outSeconds: sourceOut,
          volume: clip.volume ?? null,
          transition: clip.transition ?? ""
        });
        setSelectedClipId(createdClip.id);
      }
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const createComment = async () => {
    if (!primaryTimeline || !commentBody.trim()) return;
    setBusy("comment");
    try {
      await api().createReviewComment({
        projectId: workspace.project.id,
        targetType: "timeline",
        targetId: primaryTimeline.id,
        body: commentBody,
        locator: commentLocator.trim() ? { note: commentLocator.trim() } : null
      });
      setCommentBody("");
      setCommentLocator("");
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const resolveComment = async (commentId: string) => {
    setBusy(`resolve-comment:${commentId}`);
    try {
      await api().resolveReviewComment(commentId);
      await onChanged();
    } finally {
      setBusy(null);
    }
  };
  const locateComment = async (commentId: string) => {
    setBusy(`locate-comment:${commentId}`);
    try {
      await api().locateReviewComment(commentId);
      setLocatedCommentId(commentId);
      await onChanged();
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
          <button disabled={busy === "export" || !primaryTimeline} onClick={createExport}><Download size={16} /> {busy === "export" ? "导出中" : "导出视频"}</button>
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

      <section className="timelineWorkspace">
        <div className="timelineMain">
          <div className="panel">
            <h2>时间线配置</h2>
            {workspace.timelines.length === 0 ? (
              <EmptyState title="没有时间线" body="当前项目还没有保存剪辑轨道或渲染配置。" />
            ) : (
              <div className="timelineList">
                {workspace.timelines.map((timeline) => (
                  <TimelineEditor
                    key={timeline.id}
                    timeline={timeline}
                    assets={workspace.assets}
                    busy={busy}
                    selectedClipId={selectedClipId}
                    onSelectClip={setSelectedClipId}
                    onUpdateClip={updateClip}
                    onRemoveClip={removeClip}
                    onSplitClip={splitClip}
                    canUndo={timelineHistory.undo.length > 0}
                    canRedo={timelineHistory.redo.length > 0}
                    onUndo={() => restoreTimelineSnapshot("undo")}
                    onRedo={() => restoreTimelineSnapshot("redo")}
                  />
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="timelineSide">
          <div className="panel">
            <h2><Archive size={20} /> 素材库</h2>
            {workspace.assets.length === 0 ? (
              <EmptyState title="没有素材" body="导入素材或生成视频成功后，才能进入剪辑和导出。" />
            ) : (
              <div className="assetList compactAssetList">
                {workspace.assets.map((asset) => <AssetItem asset={asset} key={asset.id} busy={busy} onAdd={() => addAssetToTimeline(asset)} onDelete={() => deleteAsset(asset)} />)}
              </div>
            )}
          </div>
        </div>
      </section>
      <section className="panel">
        <h2><MessageSquare size={20} /> 审核评论</h2>
        <div className="editorStack">
          <label>评论内容<textarea value={commentBody} onChange={(event) => setCommentBody(event.target.value)} placeholder="例如：第三个镜头节奏需要再收紧。" /></label>
          <label>定位说明<input value={commentLocator} onChange={(event) => setCommentLocator(event.target.value)} placeholder="例如：主视频轨第 3 个片段 / 00:12" /></label>
          <button className="primary" disabled={busy === "comment" || !primaryTimeline || !commentBody.trim()} onClick={createComment}><MessageSquare size={15} /> 创建评论</button>
        </div>
        {timelineComments.length === 0 ? (
          <EmptyState title="没有审核评论" body="时间线审核意见会在创建后显示在这里。" />
        ) : (
          <div className="commentList">
            {timelineComments.map((comment) => <ReviewCommentItem comment={comment} key={comment.id} located={locatedCommentId === comment.id} busy={busy} onLocate={() => locateComment(comment.id)} onResolve={() => resolveComment(comment.id)} />)}
          </div>
        )}
      </section>
    </div>
  );
}

function TimelineClip({ job, scene, busy, onPoll, onConfirm }: { job: VideoGenerationJob; scene: StoryboardScene | null; busy: string | null; onPoll(): void; onConfirm(): void }) {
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
      <div className="actions">
        <button disabled={!job.remoteJobId || job.status === "succeeded" || busy === `poll:${job.id}`} onClick={onPoll}><RefreshCw size={14} /> 轮询结果</button>
        <button disabled={job.status !== "succeeded" || !job.outputAssetId || busy === `confirm-video:${job.id}`} onClick={onConfirm}><Lock size={14} /> 确认入时间线</button>
      </div>
    </article>
  );
}

function AssetItem({ asset, busy, onAdd, onDelete }: { asset: Asset; busy?: string | null; onAdd?: () => void; onDelete?: () => void }) {
  return (
    <article className="assetItem">
      <div>
        <strong>{fileName(asset.filePath)}</strong>
        <span>{asset.type} · {asset.source}</span>
      </div>
      <p>{asset.filePath}</p>
      <div className="actions">
        <span>{asset.license ?? "未记录许可"}</span>
        {onAdd && <button disabled={busy === `add-asset:${asset.id}`} onClick={onAdd}><Film size={14} /> 加入时间线</button>}
        {onDelete && <button className="danger" disabled={busy === `delete-asset:${asset.id}`} onClick={onDelete}><Trash2 size={14} /> 删除</button>}
      </div>
    </article>
  );
}

type ParsedTimelineClip = {
  id?: string;
  assetId?: string;
  title?: string;
  startSeconds?: number;
  durationSeconds?: number;
  inSeconds?: number;
  outSeconds?: number;
  volume?: number;
  transition?: string;
};

type ParsedTimelineTrack = {
  id?: string;
  type?: string;
  name?: string;
  clips?: ParsedTimelineClip[];
};

type TimelineClipPatch = Partial<Omit<Parameters<VidCraftApi["updateTimelineClip"]>[0], "projectId" | "timelineId" | "clipId">>;

const timelineZeroMs = Date.UTC(2026, 0, 1, 0, 0, 0);
const timelineSecondMs = 1000;
const timelineTrackTypes: TimelineTrackType[] = ["video", "audio", "subtitle", "voiceover", "overlay"];

type TimelineEditorGroup = TimelineGroupBase & {
  trackType?: string;
};

type TimelineEditorItem = TimelineItemBase<number> & {
  clipId: string;
  trackType?: string;
  clip: ParsedTimelineClip;
};

type TimelineContextMenuState = {
  clipId: string;
  x: number;
  y: number;
};

const timelineTransitionOptions = timelineTransitions.map((item) => [item.value, item.label] as const);

function isEditableShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

function isTimelineTrackType(value: string | undefined): value is TimelineTrackType {
  return timelineTrackTypes.includes(value as TimelineTrackType);
}

function roundTime(value: number) {
  return Number(Math.max(0, value).toFixed(1));
}

function secondsToTimelineMs(value: number) {
  return timelineZeroMs + roundTime(value) * timelineSecondMs;
}

function timelineMsToSeconds(value: number) {
  return roundTime((value - timelineZeroMs) / timelineSecondMs);
}

function formatTimecode(value: number) {
  const totalSeconds = Math.max(0, Math.floor(value));
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, "0");
  const seconds = (totalSeconds % 60).toString().padStart(2, "0");
  const tenths = Math.round((Math.max(0, value) - totalSeconds) * 10);
  return `${minutes}:${seconds}.${tenths}`;
}

function parseTimelineTracks(tracksJson: string): ParsedTimelineTrack[] {
  try {
    const parsed = JSON.parse(tracksJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function TimelineEditor({
  timeline,
  assets,
  busy,
  selectedClipId,
  onSelectClip,
  onUpdateClip,
  onRemoveClip,
  onSplitClip,
  canUndo,
  canRedo,
  onUndo,
  onRedo
}: {
  timeline: Timeline;
  assets: Asset[];
  busy: string | null;
  selectedClipId: string;
  onSelectClip(value: string): void;
  onUpdateClip(clipId: string, patch: TimelineClipPatch): void;
  onRemoveClip(clipId: string): void;
  onSplitClip(clip: ParsedTimelineClip, trackType: string | undefined, splitAtSeconds: number): void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo(): void;
  onRedo(): void;
}) {
  const [playheadSeconds, setPlayheadSeconds] = useState(0);
  const [contextMenu, setContextMenu] = useState<TimelineContextMenuState | null>(null);
  const tracks = parseTimelineTracks(timeline.tracksJson);
  const renderConfig = summarizeJsonObject(timeline.renderConfigJson);
  const selectedTrack = tracks.find((track) => (track.clips ?? []).some((clip) => clip.id === selectedClipId)) ?? null;
  const selectedClip = selectedTrack?.clips?.find((clip) => clip.id === selectedClipId) ?? null;
  const selectedAsset = assets.find((asset) => asset.id === selectedClip?.assetId) ?? null;
  const groups: TimelineEditorGroup[] = tracks.map((track, index) => ({
    id: track.id ?? `${track.type ?? "track"}-${index}`,
    title: track.name ?? track.type ?? "轨道",
    rightTitle: `${track.clips?.length ?? 0} 个片段`,
    trackType: track.type,
    stackItems: true
  }));
  const items: TimelineEditorItem[] = tracks.flatMap((track, index) => {
    const groupId = track.id ?? `${track.type ?? "track"}-${index}`;
    return (track.clips ?? []).map((clip, clipIndex) => {
      const startSeconds = Number(clip.startSeconds ?? 0);
      const durationSeconds = Math.max(0.1, Number(clip.durationSeconds ?? 1));
      const asset = assets.find((item) => item.id === clip.assetId);
      const clipId = clip.id ?? `${groupId}-${clip.assetId ?? "asset"}-${clipIndex}`;
      return {
        id: clipId,
        clipId,
        group: groupId,
        title: clip.title || (asset ? fileName(asset.filePath) : "未命名片段"),
        start_time: secondsToTimelineMs(startSeconds),
        end_time: secondsToTimelineMs(startSeconds + durationSeconds),
        canMove: Boolean(clip.id),
        canResize: clip.id ? "both" : false,
        canChangeGroup: false,
        className: `calendarTimelineItem ${track.type ?? ""}`,
        itemProps: {
          title: `${formatTimecode(startSeconds)} - ${formatTimecode(startSeconds + durationSeconds)}`,
          onContextMenu: (event: React.MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            onSelectClip(clipId);
            setPlayheadSeconds(roundTime(startSeconds + durationSeconds / 2));
            setContextMenu({ clipId, x: event.clientX, y: event.clientY });
          }
        },
        trackType: track.type,
        clip
      };
    });
  });
  const timelineDuration = Math.max(10, ...items.map((item) => timelineMsToSeconds(item.end_time))) + 5;
  const visibleStart = secondsToTimelineMs(0);
  const visibleEnd = secondsToTimelineMs(Math.min(Math.max(timelineDuration, 15), 60));
  const splitDisabled = !selectedClip || playheadSeconds <= Number(selectedClip.startSeconds ?? 0) + 0.1 || playheadSeconds >= Number(selectedClip.startSeconds ?? 0) + Number(selectedClip.durationSeconds ?? 0) - 0.1;
  const selectedClipTitle = selectedClip?.title || (selectedAsset ? fileName(selectedAsset.filePath) : "");
  const contextTrack = contextMenu ? tracks.find((track) => (track.clips ?? []).some((clip) => clip.id === contextMenu.clipId)) ?? null : null;
  const contextClip = contextTrack?.clips?.find((clip) => clip.id === contextMenu?.clipId) ?? null;
  const findItem = (itemId: Id) => items.find((item) => item.id === itemId);
  const getSplitTimeForClip = (clip: ParsedTimelineClip) => {
    const startSeconds = Number(clip.startSeconds ?? 0);
    const durationSeconds = Number(clip.durationSeconds ?? 1);
    const endSeconds = startSeconds + durationSeconds;
    if (playheadSeconds > startSeconds + 0.1 && playheadSeconds < endSeconds - 0.1) return playheadSeconds;
    return roundTime(startSeconds + durationSeconds / 2);
  };
  const closeContextMenu = () => setContextMenu(null);
  const selectTimelineItem = (itemId: Id, time: number) => {
    const item = findItem(itemId);
    if (!item) return;
    onSelectClip(item.clipId);
    setPlayheadSeconds(timelineMsToSeconds(time));
  };
  const removeSelectedClip = () => {
    if (!selectedClip?.id) return;
    closeContextMenu();
    onRemoveClip(selectedClip.id);
  };
  const splitSelectedClip = () => {
    if (!selectedClip) return;
    closeContextMenu();
    onSplitClip(selectedClip, selectedTrack?.type, getSplitTimeForClip(selectedClip));
  };
  const handleItemMove = (itemId: Id, dragTime: number) => {
    const item = findItem(itemId);
    if (!item) return;
    onUpdateClip(item.clipId, { startSeconds: timelineMsToSeconds(dragTime) });
  };
  const handleItemResize = (itemId: Id, time: number, edge: "left" | "right") => {
    const item = findItem(itemId);
    if (!item) return;
    const currentStart = timelineMsToSeconds(item.start_time);
    const currentEnd = timelineMsToSeconds(item.end_time);
    const sourceIn = Number(item.clip.inSeconds ?? 0);
    if (edge === "left") {
      const nextStart = Math.min(timelineMsToSeconds(time), currentEnd - 0.1);
      const trimDelta = nextStart - currentStart;
      onUpdateClip(item.clipId, {
        startSeconds: nextStart,
        durationSeconds: roundTime(currentEnd - nextStart),
        inSeconds: roundTime(Math.max(0, sourceIn + trimDelta))
      });
      return;
    }
    const nextEnd = Math.max(timelineMsToSeconds(time), currentStart + 0.1);
    const nextDuration = roundTime(nextEnd - currentStart);
    onUpdateClip(item.clipId, {
      durationSeconds: nextDuration,
      outSeconds: roundTime(sourceIn + nextDuration)
    });
  };
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditableShortcutTarget(event.target)) return;
      const key = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && key === "z") {
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((event.metaKey || event.ctrlKey) && key === "y") {
        event.preventDefault();
        onRedo();
        return;
      }
      if ((event.key === "Delete" || event.key === "Backspace") && selectedClip?.id) {
        event.preventDefault();
        removeSelectedClip();
      }
    };
    const handlePointerDown = () => closeContextMenu();
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [selectedClip?.id, canUndo, canRedo, onUndo, onRedo]);
  return (
    <article className="timelineCard">
      <div className="timelineEditorHeader">
        <div>
          <h3>{timeline.name}</h3>
          <p className="muted">渲染：{renderConfig} · 更新 {formatDateTime(timeline.updatedAt)}</p>
        </div>
        <div className="timelineToolbar">
          <strong>{formatTimecode(playheadSeconds)}</strong>
          <span>{selectedClip ? `已选：${selectedClipTitle}` : "先点击片段再编辑"}</span>
          <div className="timelineToolGroup">
            <button className="timelineToolButton" title="撤销 Cmd/Ctrl+Z" disabled={!canUndo || busy === "undo"} onClick={onUndo}><Undo2 size={15} /></button>
            <button className="timelineToolButton" title="恢复 Cmd/Ctrl+Shift+Z / Ctrl+Y" disabled={!canRedo || busy === "redo"} onClick={onRedo}><Redo2 size={15} /></button>
          </div>
          <div className="timelineToolGroup">
            <button className="timelineToolButton" title="分割片段" disabled={splitDisabled} onClick={splitSelectedClip}><Scissors size={15} /><span>分割</span></button>
            <button className="timelineToolButton danger" title="删除片段 Delete/Backspace" disabled={!selectedClip?.id || busy === `clip:${selectedClip?.id}`} onClick={removeSelectedClip}><Trash2 size={15} /><span>删除</span></button>
          </div>
        </div>
      </div>
      {tracks.length === 0 ? (
        <EmptyState title="时间线为空" body="从素材库加入素材，或等待生成视频按脚本与集数顺序自动进入时间线后，可以在这里裁切、排序和设置转场。" />
      ) : (
        <div className="trackStack">
          <div className="timelinePluginShell">
            <CalendarTimeline<TimelineEditorItem, TimelineEditorGroup>
              groups={groups}
              items={items}
              selected={selectedClipId ? [selectedClipId] : []}
              defaultTimeStart={visibleStart}
              defaultTimeEnd={visibleEnd}
              sidebarWidth={132}
              lineHeight={54}
              itemHeightRatio={0.72}
              dragSnap={100}
              minZoom={5000}
              maxZoom={Math.max(60000, timelineDuration * timelineSecondMs)}
              canMove
              canResize="both"
              canChangeGroup={false}
              stackItems
              useResizeHandle
              traditionalZoom
              timeSteps={{ second: 1, minute: 1, hour: 1, day: 1, month: 1, year: 1 }}
              onCanvasClick={(_groupId, time) => setPlayheadSeconds(timelineMsToSeconds(time))}
              onItemSelect={(itemId, _event, time) => selectTimelineItem(itemId, time)}
              onItemClick={(itemId, _event, time) => selectTimelineItem(itemId, time)}
              onItemDoubleClick={(itemId, _event, time) => selectTimelineItem(itemId, time)}
              onItemMove={handleItemMove}
              onItemResize={handleItemResize}
            >
              <TimelineHeaders>
                <SidebarHeader>
                  {({ getRootProps }) => <div {...getRootProps({ style: {} })} className="timelineSidebarHeader">轨道</div>}
                </SidebarHeader>
                <DateHeader
                  unit="second"
                  height={34}
                  intervalRenderer={({ getIntervalProps, intervalContext }) => {
                    const seconds = timelineMsToSeconds(intervalContext.interval.startTime.valueOf());
                    return (
                      <div {...getIntervalProps()}>
                        {Math.round(seconds) % 5 === 0 ? formatTimecode(seconds) : ""}
                      </div>
                    );
                  }}
                />
              </TimelineHeaders>
              <TimelineMarkers>
                <CustomMarker date={secondsToTimelineMs(playheadSeconds)}>
                  {({ styles }) => <div style={{ ...styles, width: 2, background: "#e3503e", zIndex: 90 }} />}
                </CustomMarker>
              </TimelineMarkers>
            </CalendarTimeline>
          </div>
          {contextMenu && contextClip && (
            <div
              className="timelineContextMenu"
              style={{ left: contextMenu.x, top: contextMenu.y }}
              onPointerDown={(event) => event.stopPropagation()}
            >
              <button onClick={() => {
                closeContextMenu();
                onSplitClip(contextClip, contextTrack?.type, getSplitTimeForClip(contextClip));
              }}><Scissors size={14} /> 分割片段</button>
              <button className="danger" onClick={() => {
                closeContextMenu();
                if (contextClip.id) onRemoveClip(contextClip.id);
              }}><Trash2 size={14} /> 删除片段</button>
            </div>
          )}
          {selectedClip && (
            <ClipInspector
              clip={selectedClip}
              busy={busy}
              onUpdate={(patch) => selectedClip.id && onUpdateClip(selectedClip.id, patch)}
            />
          )}
          {!selectedClip && (
            <div className="clipEditHint">
              <strong>新增、删除、编辑入口</strong>
              <span>从右侧素材库加入素材，或等待生成视频自动进入时间线；点击轨道片段后，可在这里修改标题、起点、时长、入点、出点、音量、转场，也可以在顶部直接删除。</span>
            </div>
          )}
          <TimelineSequencePreview
            tracks={tracks}
            assets={assets}
            playheadSeconds={playheadSeconds}
            timelineDuration={timelineDuration}
            setPlayheadSeconds={setPlayheadSeconds}
          />
          {selectedClip && (
            <ClipPreview clip={selectedClip} asset={selectedAsset} />
          )}
        </div>
      )}
    </article>
  );
}

type TimelinePreviewSegment = {
  clip: ParsedTimelineClip;
  asset: Asset;
  startSeconds: number;
  endSeconds: number;
  sourceStartSeconds: number;
  sourceEndSeconds: number;
  title: string;
};

type TimelinePreviewTransition = {
  from: TimelinePreviewSegment;
  to: TimelinePreviewSegment;
  name: ReturnType<typeof normalizeTimelineTransition>;
  label: string;
  durationSeconds: number;
  progress: number;
};

function TimelineSequencePreview({
  tracks,
  assets,
  playheadSeconds,
  timelineDuration,
  setPlayheadSeconds
}: {
  tracks: ParsedTimelineTrack[];
  assets: Asset[];
  playheadSeconds: number;
  timelineDuration: number;
  setPlayheadSeconds(value: number | ((current: number) => number)): void;
}) {
  const [playing, setPlaying] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSegmentIdRef = useRef<string>("");
  const segments = useMemo(() => buildTimelinePreviewSegments(tracks, assets), [tracks, assets]);
  const activeTransition = getTimelinePreviewTransition(segments, playheadSeconds);
  const activeSegment = activeTransition?.to ?? segments.find((segment) => playheadSeconds >= segment.startSeconds && playheadSeconds < segment.endSeconds) ?? null;
  const activeOffset = activeSegment ? Math.max(0, playheadSeconds - activeSegment.startSeconds) : 0;

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setPlayheadSeconds((current) => {
        const next = roundTime(current + 0.1);
        if (next >= timelineDuration) {
          window.clearInterval(timer);
          setPlaying(false);
          return roundTime(timelineDuration);
        }
        return next;
      });
    }, 100);
    return () => window.clearInterval(timer);
  }, [playing, setPlayheadSeconds, timelineDuration]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSegment || activeSegment.asset.type !== "video") return;
    const sourceTime = Math.min(activeSegment.sourceEndSeconds, activeSegment.sourceStartSeconds + activeOffset);
    const segmentKey = activeSegment.clip.id ?? `${activeSegment.asset.id}-${activeSegment.startSeconds}`;
    if (!playing || lastSegmentIdRef.current !== segmentKey || Math.abs(video.currentTime - sourceTime) > 0.75) {
      video.currentTime = sourceTime;
    }
    lastSegmentIdRef.current = segmentKey;
    if (playing) {
      void video.play().catch(() => setPlaying(false));
    } else {
      video.pause();
    }
  }, [activeSegment, activeOffset, playing]);

  useEffect(() => {
    if (!activeSegment || activeSegment.asset.type === "video") return;
    lastSegmentIdRef.current = activeSegment.clip.id ?? `${activeSegment.asset.id}-${activeSegment.startSeconds}`;
  }, [activeSegment]);

  const reset = () => {
    setPlaying(false);
    setPlayheadSeconds(0);
  };

  return (
    <div className="sequencePreview">
      <div className="sequencePreviewHeader">
        <div>
          <strong>时间线预览</strong>
          <span>{activeTransition ? `${activeTransition.label} · ${activeTransition.from.title} → ${activeTransition.to.title}` : activeSegment ? `${activeSegment.title} · ${formatTimecode(activeSegment.startSeconds)} - ${formatTimecode(activeSegment.endSeconds)}` : "播放头当前没有可预览画面"}</span>
        </div>
        <div className="actions">
          <button disabled={segments.length === 0} onClick={() => setPlaying((value) => !value)}>{playing ? <Pause size={14} /> : <Play size={14} />} {playing ? "暂停" : "播放"}</button>
          <button disabled={segments.length === 0} onClick={reset}><RotateCcw size={14} /> 开头</button>
        </div>
      </div>
      <input
        type="range"
        min="0"
        max={Math.max(0.1, timelineDuration)}
        step="0.1"
        value={Math.min(playheadSeconds, timelineDuration)}
        disabled={segments.length === 0}
        onChange={(event) => {
          setPlaying(false);
          setPlayheadSeconds(Number(event.currentTarget.value));
        }}
      />
      <div className="sequencePreviewStage">
        {!activeSegment && <p className="muted">移动播放头到主视频轨片段上，或点击播放从头预览。</p>}
        {activeTransition && (
          <>
            <TimelinePreviewMedia
              segment={activeTransition.from}
              playheadSeconds={playheadSeconds}
              playing={playing}
              layer="from"
              transition={activeTransition}
            />
            <TimelinePreviewMedia
              segment={activeTransition.to}
              playheadSeconds={playheadSeconds}
              playing={playing}
              layer="to"
              transition={activeTransition}
            />
          </>
        )}
        {!activeTransition && activeSegment?.asset.type === "video" && <video ref={videoRef} src={assetPreviewUrl(activeSegment.asset.id)} controls />}
        {!activeTransition && activeSegment?.asset.type === "image" && <img src={assetPreviewUrl(activeSegment.asset.id)} alt={activeSegment.title} />}
        {activeSegment && !["video", "image"].includes(activeSegment.asset.type) && <p className="muted">当前片段类型是 {activeSegment.asset.type}，可在导出时参与合成。</p>}
      </div>
    </div>
  );
}

function TimelinePreviewMedia({
  segment,
  playheadSeconds,
  playing,
  layer,
  transition
}: {
  segment: TimelinePreviewSegment;
  playheadSeconds: number;
  playing: boolean;
  layer: "from" | "to";
  transition: TimelinePreviewTransition;
}) {
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const transitionSourceOffset = layer === "to" ? transition.progress * transition.durationSeconds : playheadSeconds - segment.startSeconds;
  const sourceTime = Math.min(segment.sourceEndSeconds, Math.max(segment.sourceStartSeconds, segment.sourceStartSeconds + transitionSourceOffset));
  const style = previewTransitionStyle(transition.name, transition.progress, layer);

  useEffect(() => {
    const video = mediaRef.current;
    if (!video || segment.asset.type !== "video") return;
    if (Math.abs(video.currentTime - sourceTime) > 0.75) video.currentTime = sourceTime;
    if (playing) void video.play().catch(() => undefined);
    else video.pause();
  }, [playing, segment.asset.type, sourceTime]);

  if (segment.asset.type === "video") {
    return <video ref={mediaRef} className="sequencePreviewLayer" src={assetPreviewUrl(segment.asset.id)} muted playsInline style={style} />;
  }
  return <img className="sequencePreviewLayer" src={assetPreviewUrl(segment.asset.id)} alt={segment.title} style={style} />;
}

function getTimelinePreviewTransition(segments: TimelinePreviewSegment[], playheadSeconds: number): TimelinePreviewTransition | null {
  for (let index = 1; index < segments.length; index += 1) {
    const to = segments[index];
    const from = segments[index - 1];
    const name = timelineBoundaryTransition(from, to, index);
    if (!name) continue;
    const durationSeconds = Math.min(
      timelineTransitionDurationSeconds,
      Math.max(0.1, (from.endSeconds - from.startSeconds) / 2),
      Math.max(0.1, (to.endSeconds - to.startSeconds) / 2)
    );
    const transitionStart = to.startSeconds - durationSeconds;
    if (playheadSeconds < transitionStart || playheadSeconds >= to.startSeconds) continue;
    return {
      from,
      to,
      name,
      label: timelineTransitionLabel(name),
      durationSeconds,
      progress: Math.min(1, Math.max(0, (playheadSeconds - transitionStart) / durationSeconds))
    };
  }
  return null;
}

function timelineBoundaryTransition(from: TimelinePreviewSegment, to: TimelinePreviewSegment, boundaryIndex: number) {
  return normalizeTimelineTransition(to.clip.transition) || (boundaryIndex === 1 ? normalizeTimelineTransition(from.clip.transition) : "");
}

function previewTransitionStyle(name: ReturnType<typeof normalizeTimelineTransition>, progress: number, layer: "from" | "to"): React.CSSProperties {
  const entering = layer === "to";
  const p = entering ? progress : 1 - progress;
  const hidden = entering ? 0 : 1;
  const visible = entering ? 1 : 0;
  const clipInset = (top: number, right: number, bottom: number, left: number) => `inset(${top}% ${right}% ${bottom}% ${left}%)`;
  const style: React.CSSProperties = {
    opacity: entering ? progress : 1 - progress,
    transform: "none",
    filter: "none",
    clipPath: undefined
  };

  if (name === "fadeblack" || name === "fadewhite") {
    style.opacity = entering ? Math.max(0, progress * 2 - 1) : Math.max(0, 1 - progress * 2);
    return style;
  }
  if (name.startsWith("wipe")) {
    const reveal = entering ? p * 100 : 100;
    const hide = entering ? 100 - reveal : 0;
    if (name === "wipeleft") style.clipPath = entering ? clipInset(0, hide, 0, 0) : clipInset(0, 0, 0, 0);
    if (name === "wiperight") style.clipPath = entering ? clipInset(0, 0, 0, hide) : clipInset(0, 0, 0, 0);
    if (name === "wipeup") style.clipPath = entering ? clipInset(0, 0, hide, 0) : clipInset(0, 0, 0, 0);
    if (name === "wipedown") style.clipPath = entering ? clipInset(hide, 0, 0, 0) : clipInset(0, 0, 0, 0);
    style.opacity = 1;
    return style;
  }
  if (name.includes("left")) style.transform = `translateX(${(entering ? 1 - progress : -progress) * 100}%)`;
  if (name.includes("right")) style.transform = `translateX(${(entering ? progress - 1 : progress) * 100}%)`;
  if (name.includes("up")) style.transform = `translateY(${(entering ? 1 - progress : -progress) * 100}%)`;
  if (name.includes("down")) style.transform = `translateY(${(entering ? progress - 1 : progress) * 100}%)`;
  if (name === "circleopen" || name === "circleclose" || name === "radial") {
    const radius = entering ? p * 75 : 100;
    style.clipPath = `circle(${radius}% at 50% 50%)`;
    style.opacity = 1;
  }
  if (name === "pixelize") style.filter = `blur(${Math.abs(progress - hidden) * 8}px)`;
  if (name === "hblur") style.filter = `blur(${Math.abs(progress - visible) * 10}px)`;
  if (name === "distance") {
    style.transform = `scale(${entering ? 1.04 - progress * 0.04 : 1 + progress * 0.04})`;
  }
  return style;
}

function buildTimelinePreviewSegments(tracks: ParsedTimelineTrack[], assets: Asset[]): TimelinePreviewSegment[] {
  const visualTrack = tracks.find((track) => track.type === "video")
    ?? tracks.find((track) => (track.clips ?? []).some((clip) => {
      const asset = assets.find((item) => item.id === clip.assetId);
      return asset?.type === "video" || asset?.type === "image";
    }));
  return (visualTrack?.clips ?? [])
    .map((clip) => {
      const asset = assets.find((item) => item.id === clip.assetId);
      if (!asset || (asset.type !== "video" && asset.type !== "image")) return null;
      const startSeconds = Number(clip.startSeconds ?? 0);
      const durationSeconds = Math.max(0.1, Number(clip.durationSeconds ?? 1));
      const sourceStartSeconds = Number(clip.inSeconds ?? 0);
      const sourceEndSeconds = Number(clip.outSeconds ?? sourceStartSeconds + durationSeconds);
      return {
        clip,
        asset,
        startSeconds,
        endSeconds: roundTime(startSeconds + durationSeconds),
        sourceStartSeconds,
        sourceEndSeconds,
        title: clip.title || fileName(asset.filePath)
      };
    })
    .filter((segment): segment is TimelinePreviewSegment => Boolean(segment))
    .sort((a, b) => a.startSeconds - b.startSeconds);
}

function ClipPreview({ clip, asset }: { clip: ParsedTimelineClip; asset: Asset | null }) {
  if (!asset) return <p className="muted">当前片段没有可预览素材。</p>;
  const src = assetPreviewUrl(asset.id);
  return (
    <div className="clipPreview">
      <div>
        <strong>片段预览</strong>
        <span>{fileName(asset.filePath)} · {Number(clip.inSeconds ?? 0)}s - {Number(clip.outSeconds ?? clip.durationSeconds ?? 0)}s</span>
      </div>
      {asset.type === "video" && <video src={src} controls />}
      {asset.type === "audio" && (
        <>
          <audio src={src} controls />
          <div className="waveformStrip">{Array.from({ length: 32 }, (_, index) => <span key={index} style={{ height: `${20 + ((asset.hash.charCodeAt(index % asset.hash.length) || index) % 42)}px` }} />)}</div>
        </>
      )}
      {asset.type === "image" && <img src={src} alt={clip.title ?? "时间线图片片段"} />}
      {asset.type === "subtitle" && <p className="muted">字幕素材会在完整渲染路径中烧录或封装。</p>}
    </div>
  );
}

function ClipInspector({ clip, onUpdate }: { clip: ParsedTimelineClip; busy: string | null; onUpdate(patch: TimelineClipPatch): void }) {
  return (
    <div className="clipInspector">
      <label>标题<input defaultValue={clip.title ?? ""} onBlur={(event) => onUpdate({ title: event.currentTarget.value })} placeholder="片段显示名称" /></label>
      <label>起点<input type="number" step="0.1" defaultValue={clip.startSeconds ?? 0} onBlur={(event) => onUpdate({ startSeconds: Number(event.currentTarget.value) })} placeholder="0.0" /></label>
      <label>时长<input type="number" step="0.1" defaultValue={clip.durationSeconds ?? 1} onBlur={(event) => onUpdate({ durationSeconds: Number(event.currentTarget.value) })} placeholder="3.0" /></label>
      <label>入点<input type="number" step="0.1" defaultValue={clip.inSeconds ?? 0} onBlur={(event) => onUpdate({ inSeconds: Number(event.currentTarget.value) })} placeholder="0.0" /></label>
      <label>出点<input type="number" step="0.1" defaultValue={clip.outSeconds ?? clip.durationSeconds ?? 1} onBlur={(event) => onUpdate({ outSeconds: Number(event.currentTarget.value) })} placeholder="3.0" /></label>
      <label>音量<input type="number" step="0.1" defaultValue={clip.volume ?? 1} onBlur={(event) => onUpdate({ volume: Number(event.currentTarget.value) })} placeholder="1.0" /></label>
      <label>转场<select defaultValue={clip.transition ?? ""} onChange={(event) => onUpdate({ transition: event.currentTarget.value })}>
        {timelineTransitionOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </select></label>
    </div>
  );
}

function ReviewCommentItem({ comment, located, busy, onLocate, onResolve }: { comment: ReviewComment; located?: boolean; busy?: string | null; onLocate?: () => void; onResolve?: () => void }) {
  return (
    <article className={`commentItem ${comment.status} ${located ? "located" : ""}`}>
      <div>
        <strong>{comment.status === "open" ? "待处理" : "已解决"}</strong>
        <span>{formatDateTime(comment.updatedAt)}</span>
      </div>
      <p>{comment.body}</p>
      {comment.locatorJson && <code>{comment.locatorJson}</code>}
      <div className="actions">
        <button disabled={busy === `locate-comment:${comment.id}`} onClick={onLocate}><MessageSquare size={14} /> 定位</button>
        <button disabled={comment.status === "resolved" || busy === `resolve-comment:${comment.id}`} onClick={onResolve}><Lock size={14} /> 解决</button>
      </div>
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
    restore: "版本恢复",
    merge: "三方合并"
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

function formatErrorMessage(error: unknown) {
  const raw = error instanceof Error ? error.message : String(error);
  const httpMatch = raw.match(/HTTP\s+(\d+):\s*/);
  if (httpMatch?.index !== undefined) {
    const status = httpMatch[1];
    const jsonStart = raw.indexOf("{", httpMatch.index);
    const payload = jsonStart >= 0 ? extractJsonObject(raw, jsonStart) : "";
    if (payload) {
      try {
        const parsed = JSON.parse(payload) as { error?: { message?: string; code?: string }; contentFilter?: Array<{ level?: number; role?: string }> };
        const message = parsed.error?.message;
        const code = parsed.error?.code;
        if (message) {
          if (status === "429") return `请求过于频繁：${message}`;
          if (code === "1301" || parsed.contentFilter) return `内容安全拦截${code ? `（${code}）` : ""}：${message}`;
          return `HTTP ${status}${code ? `（${code}）` : ""}：${message}`;
        }
      } catch {
        return raw.replace(/^Error:\s*/, "");
      }
    }
  }
  return raw.replace(/^Error:\s*/, "");
}

function extractJsonObject(value: string, startIndex: number) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = startIndex; index < value.length; index += 1) {
    const char = value[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === "\"") {
        inString = false;
      }
      continue;
    }
    if (char === "\"") inString = true;
    if (char === "{") depth += 1;
    if (char === "}") {
      depth -= 1;
      if (depth === 0) return value.slice(startIndex, index + 1);
    }
  }
  return "";
}

function assetPreviewUrl(assetId: string) {
  return `vidcraft-asset://preview/${encodeURIComponent(assetId)}`;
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
