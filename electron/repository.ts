import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  AIModelConfig,
  AIProviderConfig,
  AddCollaborationMemberInput,
  Asset,
  CollaborationEvent,
  CollaborationEventAction,
  CollaborationEventTarget,
  CollaborationMember,
  CreateProjectInput,
  DiscoveredModelInput,
  ExportJob,
  ImportProjectInput,
  Project,
  ProjectSyncConfig,
  ProjectWorkspace,
  SaveModelInput,
  SaveProjectSyncConfigInput,
  SaveProviderInput,
  ScriptDocument,
  ScriptVersion,
  ScriptVersionSource,
  StoryboardSceneVersion,
  StoryboardScene,
  Timeline,
  UpdateScriptInput,
  UpdateStoryboardSceneInput,
  VideoGenerationJob
} from "../shared/types";
import { getProviderKindMetadata } from "../shared/providerCatalog";
import { encryptSecret } from "./crypto";
import type { Sqlite } from "./db";

const now = () => new Date().toISOString();

type ProjectSyncConfigRow = ProjectSyncConfig & { authTokenEncrypted: string | null };

export class Repository {
  constructor(private readonly db: Sqlite) {
    this.ensureProviderMetadataColumns();
    this.ensureExportJobsTable();
    this.ensureScriptVersionsTable();
    this.ensureStoryboardSceneVersionsTable();
    this.ensureReviewCommentCompatibilityColumns();
    this.ensureCollaborationTables();
  }

  private ensureProviderMetadataColumns() {
    const table = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ai_providers'").get();
    if (!table) return;

    const columns = new Set((this.db.prepare("PRAGMA table_info(ai_providers)").all() as Array<{ name: string }>).map((column) => column.name));
    const migrations = [
      ["officialUrl", "ALTER TABLE ai_providers ADD COLUMN officialUrl TEXT"],
      ["consoleUrl", "ALTER TABLE ai_providers ADD COLUMN consoleUrl TEXT"],
      ["pricingUrl", "ALTER TABLE ai_providers ADD COLUMN pricingUrl TEXT"],
      ["billingNotes", "ALTER TABLE ai_providers ADD COLUMN billingNotes TEXT"]
    ] as const;

    for (const [column, statement] of migrations) {
      if (!columns.has(column)) this.db.exec(statement);
    }
  }

  private ensureExportJobsTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS export_jobs (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        timelineId TEXT NOT NULL REFERENCES timelines(id) ON DELETE CASCADE,
        outputPath TEXT NOT NULL,
        format TEXT NOT NULL,
        status TEXT NOT NULL,
        errorLog TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
    `);
  }

  private ensureScriptVersionsTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS script_versions (
        id TEXT PRIMARY KEY,
        scriptId TEXT NOT NULL REFERENCES scripts(id) ON DELETE CASCADE,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        versionNumber INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        source TEXT NOT NULL,
        changeSummary TEXT,
        aiProviderId TEXT,
        aiModelId TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(scriptId, versionNumber)
      );

      CREATE INDEX IF NOT EXISTS idx_script_versions_project
        ON script_versions(projectId, scriptId, versionNumber);
    `);
  }

  private ensureStoryboardSceneVersionsTable() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS storyboard_scene_versions (
        id TEXT PRIMARY KEY,
        sceneId TEXT NOT NULL REFERENCES storyboard_scenes(id) ON DELETE CASCADE,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        scriptId TEXT REFERENCES scripts(id) ON DELETE SET NULL,
        versionNumber INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        shotType TEXT NOT NULL,
        cameraMove TEXT NOT NULL,
        durationSeconds INTEGER NOT NULL,
        videoPrompt TEXT NOT NULL,
        audioPrompt TEXT NOT NULL,
        source TEXT NOT NULL,
        changeSummary TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(sceneId, versionNumber)
      );

      CREATE INDEX IF NOT EXISTS idx_storyboard_scene_versions_project
        ON storyboard_scene_versions(projectId, sceneId, versionNumber);
    `);
  }

  private ensureReviewCommentCompatibilityColumns() {
    const table = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'review_comments'").get();
    if (!table) return;

    const columns = new Set((this.db.prepare("PRAGMA table_info(review_comments)").all() as Array<{ name: string }>).map((column) => column.name));
    const migrations = [
      ["authorMemberId", "ALTER TABLE review_comments ADD COLUMN authorMemberId TEXT"],
      ["locatorJson", "ALTER TABLE review_comments ADD COLUMN locatorJson TEXT"],
      ["resolvedByMemberId", "ALTER TABLE review_comments ADD COLUMN resolvedByMemberId TEXT"],
      ["resolvedAt", "ALTER TABLE review_comments ADD COLUMN resolvedAt TEXT"]
    ] as const;

    for (const [column, statement] of migrations) {
      if (!columns.has(column)) this.db.exec(statement);
    }
  }

  private ensureCollaborationTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS project_sync_configs (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
        endpointUrl TEXT,
        authTokenEncrypted TEXT,
        enabled INTEGER NOT NULL,
        lastSyncStatus TEXT NOT NULL,
        lastSyncMessage TEXT,
        lastSyncAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS collaboration_members (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        displayName TEXT NOT NULL,
        email TEXT NOT NULL,
        role TEXT NOT NULL,
        status TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(projectId, email)
      );

      CREATE TABLE IF NOT EXISTS collaboration_events (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        actorMemberId TEXT REFERENCES collaboration_members(id) ON DELETE SET NULL,
        targetType TEXT NOT NULL,
        targetId TEXT NOT NULL,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        locatorJson TEXT,
        statusTransitionJson TEXT,
        metadataJson TEXT NOT NULL,
        createdAt TEXT NOT NULL
      );
    `);
  }

  getProjects(): Project[] {
    return this.db.prepare("SELECT * FROM projects ORDER BY updatedAt DESC").all() as Project[];
  }

  getProviders(): AIProviderConfig[] {
    return this.db.prepare("SELECT * FROM ai_providers ORDER BY createdAt DESC").all() as AIProviderConfig[];
  }

  getModels(): AIModelConfig[] {
    return this.db.prepare("SELECT * FROM ai_models ORDER BY createdAt DESC").all() as AIModelConfig[];
  }

  getProject(id: string): Project {
    const project = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as Project | undefined;
    if (!project) throw new Error("项目不存在。");
    return project;
  }

  createProject(input: CreateProjectInput): Project {
    const id = randomUUID();
    const timestamp = now();
    const projectRoot = path.join(input.rootPath, input.name);
    mkdirSync(path.join(projectRoot, "assets"), { recursive: true });
    mkdirSync(path.join(projectRoot, "exports"), { recursive: true });
    mkdirSync(path.join(projectRoot, "logs"), { recursive: true });
    const project: Project = {
      id,
      name: input.name,
      rootPath: projectRoot,
      aspectRatio: input.aspectRatio,
      frameRate: input.frameRate,
      targetPlatform: input.targetPlatform,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO projects (id, name, rootPath, aspectRatio, frameRate, targetPlatform, createdAt, updatedAt)
      VALUES (@id, @name, @rootPath, @aspectRatio, @frameRate, @targetPlatform, @createdAt, @updatedAt)
    `).run(project);
    this.db.prepare(`
      INSERT INTO timelines (id, projectId, name, tracksJson, renderConfigJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), id, "主时间线", JSON.stringify([]), JSON.stringify({ format: "mp4" }), timestamp, timestamp);
    return project;
  }

  importProject(input: ImportProjectInput): Project {
    const projectRoot = path.resolve(input.rootPath);
    const existing = this.db.prepare("SELECT * FROM projects WHERE rootPath = ?").get(projectRoot) as Project | undefined;
    if (existing) return existing;

    mkdirSync(path.join(projectRoot, "assets"), { recursive: true });
    mkdirSync(path.join(projectRoot, "exports"), { recursive: true });
    mkdirSync(path.join(projectRoot, "logs"), { recursive: true });
    const timestamp = now();
    const project: Project = {
      id: randomUUID(),
      name: input.name?.trim() || path.basename(projectRoot) || "未命名项目",
      rootPath: projectRoot,
      aspectRatio: input.aspectRatio ?? "16:9",
      frameRate: input.frameRate ?? 30,
      targetPlatform: input.targetPlatform ?? "未指定",
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO projects (id, name, rootPath, aspectRatio, frameRate, targetPlatform, createdAt, updatedAt)
      VALUES (@id, @name, @rootPath, @aspectRatio, @frameRate, @targetPlatform, @createdAt, @updatedAt)
    `).run(project);
    this.db.prepare(`
      INSERT INTO timelines (id, projectId, name, tracksJson, renderConfigJson, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomUUID(), project.id, "主时间线", JSON.stringify([]), JSON.stringify({ format: "mp4" }), timestamp, timestamp);
    this.insertCollaborationEvent({
      projectId: project.id,
      targetType: "project",
      targetId: project.id,
      action: "projectImported",
      summary: "导入已有本地项目目录。",
      metadata: { rootPath: projectRoot }
    });
    return project;
  }

  getProjectWorkspace(projectId: string): ProjectWorkspace {
    const project = this.getProject(projectId);
    return {
      project,
      briefs: this.db.prepare("SELECT * FROM production_briefs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ProjectWorkspace["briefs"],
      scripts: this.db.prepare("SELECT * FROM scripts WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as ScriptDocument[],
      scriptVersions: this.db.prepare("SELECT * FROM script_versions WHERE projectId = ? ORDER BY scriptId ASC, versionNumber DESC").all(projectId) as ScriptVersion[],
      scenes: this.db.prepare("SELECT * FROM storyboard_scenes WHERE projectId = ? ORDER BY sceneNumber ASC").all(projectId) as StoryboardScene[],
      sceneVersions: this.db.prepare("SELECT * FROM storyboard_scene_versions WHERE projectId = ? ORDER BY sceneId ASC, versionNumber DESC").all(projectId) as StoryboardSceneVersion[],
      assets: this.db.prepare("SELECT * FROM assets WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as Asset[],
      videoJobs: this.db.prepare("SELECT * FROM video_generation_jobs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as VideoGenerationJob[],
      exportJobs: this.db.prepare("SELECT * FROM export_jobs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ExportJob[],
      timelines: this.db.prepare("SELECT * FROM timelines WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as Timeline[],
      comments: this.db.prepare("SELECT * FROM review_comments WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ProjectWorkspace["comments"],
      syncConfig: this.getProjectSyncConfig(projectId),
      collaborators: this.getCollaborationMembers(projectId),
      collaborationEvents: this.getCollaborationEvents(projectId)
    };
  }

  getProjectSyncConfig(projectId: string): ProjectSyncConfig | null {
    this.getProject(projectId);
    const config = this.db.prepare("SELECT * FROM project_sync_configs WHERE projectId = ?").get(projectId) as ProjectSyncConfigRow | undefined;
    if (!config) return null;
    const { authTokenEncrypted: _authTokenEncrypted, ...safeConfig } = config;
    return safeConfig;
  }

  getProjectSyncSecret(projectId: string): string | null {
    this.getProject(projectId);
    const row = this.db.prepare("SELECT authTokenEncrypted FROM project_sync_configs WHERE projectId = ?").get(projectId) as { authTokenEncrypted: string | null } | undefined;
    return row?.authTokenEncrypted ?? null;
  }

  saveProjectSyncConfig(input: SaveProjectSyncConfigInput): ProjectSyncConfig {
    this.getProject(input.projectId);
    const timestamp = now();
    const existing = this.db.prepare("SELECT * FROM project_sync_configs WHERE projectId = ?").get(input.projectId) as ProjectSyncConfigRow | undefined;
    const trimmedEndpoint = input.endpointUrl.trim();
    const config: ProjectSyncConfigRow = {
      id: existing?.id ?? randomUUID(),
      projectId: input.projectId,
      endpointUrl: trimmedEndpoint || null,
      authTokenEncrypted: input.authToken ? encryptSecret(input.authToken) : existing?.authTokenEncrypted ?? null,
      enabled: input.enabled ? 1 : 0,
      lastSyncStatus: input.enabled ? existing?.lastSyncStatus ?? "idle" : "disabled",
      lastSyncMessage: input.enabled ? existing?.lastSyncMessage ?? null : "云同步已停用。",
      lastSyncAt: existing?.lastSyncAt ?? null,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO project_sync_configs
      (id, projectId, endpointUrl, authTokenEncrypted, enabled, lastSyncStatus, lastSyncMessage, lastSyncAt, createdAt, updatedAt)
      VALUES (@id, @projectId, @endpointUrl, @authTokenEncrypted, @enabled, @lastSyncStatus, @lastSyncMessage, @lastSyncAt, @createdAt, @updatedAt)
      ON CONFLICT(projectId) DO UPDATE SET
        endpointUrl = excluded.endpointUrl,
        authTokenEncrypted = excluded.authTokenEncrypted,
        enabled = excluded.enabled,
        lastSyncStatus = excluded.lastSyncStatus,
        lastSyncMessage = excluded.lastSyncMessage,
        updatedAt = excluded.updatedAt
    `).run(config);
    this.insertCollaborationEvent({
      projectId: input.projectId,
      targetType: "project",
      targetId: input.projectId,
      action: "syncConfigured",
      summary: input.enabled ? "更新云同步配置。" : "停用云同步配置。",
      metadata: { endpointConfigured: Boolean(trimmedEndpoint), enabled: input.enabled }
    });
    return this.getProjectSyncConfig(input.projectId)!;
  }

  recordProjectSyncResult(projectId: string, status: "ok" | "failed", message: string): ProjectSyncConfig {
    const existing = this.getProjectSyncConfig(projectId);
    if (!existing) throw new Error("请先保存云同步配置。");
    const timestamp = now();
    this.db.prepare(`
      UPDATE project_sync_configs
      SET lastSyncStatus = ?, lastSyncMessage = ?, lastSyncAt = ?, updatedAt = ?
      WHERE projectId = ?
    `).run(status, message, timestamp, timestamp, projectId);
    this.insertCollaborationEvent({
      projectId,
      targetType: "project",
      targetId: projectId,
      action: status === "ok" ? "syncCompleted" : "syncFailed",
      summary: message,
      metadata: { status }
    });
    return this.getProjectSyncConfig(projectId)!;
  }

  addCollaborationMember(input: AddCollaborationMemberInput): CollaborationMember {
    this.getProject(input.projectId);
    const email = input.email.trim().toLowerCase();
    if (!email) throw new Error("协作者邮箱不能为空。");
    const timestamp = now();
    const existing = this.db.prepare("SELECT * FROM collaboration_members WHERE projectId = ? AND email = ?").get(input.projectId, email) as CollaborationMember | undefined;
    const member: CollaborationMember = {
      id: existing?.id ?? randomUUID(),
      projectId: input.projectId,
      displayName: input.displayName.trim() || email,
      email,
      role: input.role,
      status: "active",
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO collaboration_members
      (id, projectId, displayName, email, role, status, createdAt, updatedAt)
      VALUES (@id, @projectId, @displayName, @email, @role, @status, @createdAt, @updatedAt)
      ON CONFLICT(projectId, email) DO UPDATE SET
        displayName = excluded.displayName,
        role = excluded.role,
        status = excluded.status,
        updatedAt = excluded.updatedAt
    `).run(member);
    this.insertCollaborationEvent({
      projectId: input.projectId,
      actorMemberId: member.id,
      targetType: "project",
      targetId: input.projectId,
      action: existing ? "memberUpdated" : "memberAdded",
      summary: `${member.displayName} 已加入协作空间。`,
      metadata: { email: member.email, role: member.role }
    });
    return member;
  }

  getCollaborationMembers(projectId: string): CollaborationMember[] {
    this.getProject(projectId);
    return this.db.prepare("SELECT * FROM collaboration_members WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as CollaborationMember[];
  }

  getCollaborationEvents(projectId: string): CollaborationEvent[] {
    this.getProject(projectId);
    return this.db.prepare("SELECT * FROM collaboration_events WHERE projectId = ? ORDER BY createdAt DESC LIMIT 100").all(projectId) as CollaborationEvent[];
  }

  insertCollaborationEvent(input: {
    projectId: string;
    actorMemberId?: string | null;
    targetType: CollaborationEventTarget;
    targetId: string;
    action: CollaborationEventAction;
    summary: string;
    locator?: Record<string, unknown> | null;
    statusTransition?: Record<string, unknown> | null;
    metadata?: Record<string, unknown>;
  }): CollaborationEvent {
    this.getProject(input.projectId);
    const event: CollaborationEvent = {
      id: randomUUID(),
      projectId: input.projectId,
      actorMemberId: input.actorMemberId ?? null,
      targetType: input.targetType,
      targetId: input.targetId,
      action: input.action,
      summary: input.summary,
      locatorJson: input.locator ? JSON.stringify(input.locator) : null,
      statusTransitionJson: input.statusTransition ? JSON.stringify(input.statusTransition) : null,
      metadataJson: JSON.stringify(input.metadata ?? {}),
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO collaboration_events
      (id, projectId, actorMemberId, targetType, targetId, action, summary, locatorJson, statusTransitionJson, metadataJson, createdAt)
      VALUES (@id, @projectId, @actorMemberId, @targetType, @targetId, @action, @summary, @locatorJson, @statusTransitionJson, @metadataJson, @createdAt)
    `).run(event);
    return event;
  }

  insertAsset(input: Omit<Asset, "id" | "createdAt">): Asset {
    this.getProject(input.projectId);
    const asset: Asset = {
      id: randomUUID(),
      ...input,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO assets (id, projectId, type, source, filePath, hash, metadataJson, license, createdAt)
      VALUES (@id, @projectId, @type, @source, @filePath, @hash, @metadataJson, @license, @createdAt)
    `).run(asset);
    this.insertCollaborationEvent({
      projectId: asset.projectId,
      targetType: "asset",
      targetId: asset.id,
      action: "assetImported",
      summary: `导入素材 ${path.basename(asset.filePath)}。`,
      metadata: { type: asset.type, source: asset.source, hash: asset.hash }
    });
    return asset;
  }

  saveProvider(input: SaveProviderInput): AIProviderConfig {
    const timestamp = now();
    const existing = input.id
      ? (this.db.prepare("SELECT * FROM ai_providers WHERE id = ?").get(input.id) as AIProviderConfig | undefined)
      : undefined;
    const metadata = getProviderKindMetadata(input.kind);
    const provider: AIProviderConfig = {
      id: input.id ?? randomUUID(),
      name: input.name,
      kind: input.kind,
      baseUrl: input.baseUrl || existing?.baseUrl || metadata.defaultBaseUrl,
      officialUrl: input.officialUrl ?? existing?.officialUrl ?? metadata.officialUrl,
      consoleUrl: input.consoleUrl ?? existing?.consoleUrl ?? metadata.consoleUrl,
      pricingUrl: input.pricingUrl ?? existing?.pricingUrl ?? metadata.pricingUrl,
      billingNotes: input.billingNotes ?? existing?.billingNotes ?? metadata.billingNotes,
      apiKeyEncrypted: input.apiKey ? encryptSecret(input.apiKey) : existing?.apiKeyEncrypted ?? null,
      capabilitiesJson: JSON.stringify(input.capabilities),
      enabled: input.enabled ? 1 : 0,
      lastHealthStatus: existing?.lastHealthStatus ?? "unknown",
      lastHealthMessage: existing?.lastHealthMessage ?? null,
      lastHealthAt: existing?.lastHealthAt ?? null,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO ai_providers
      (id, name, kind, baseUrl, officialUrl, consoleUrl, pricingUrl, billingNotes, apiKeyEncrypted, capabilitiesJson, enabled, lastHealthStatus, lastHealthMessage, lastHealthAt, createdAt, updatedAt)
      VALUES (@id, @name, @kind, @baseUrl, @officialUrl, @consoleUrl, @pricingUrl, @billingNotes, @apiKeyEncrypted, @capabilitiesJson, @enabled, @lastHealthStatus, @lastHealthMessage, @lastHealthAt, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        kind = excluded.kind,
        baseUrl = excluded.baseUrl,
        officialUrl = excluded.officialUrl,
        consoleUrl = excluded.consoleUrl,
        pricingUrl = excluded.pricingUrl,
        billingNotes = excluded.billingNotes,
        apiKeyEncrypted = excluded.apiKeyEncrypted,
        capabilitiesJson = excluded.capabilitiesJson,
        enabled = excluded.enabled,
        updatedAt = excluded.updatedAt
    `).run(provider);
    return provider;
  }

  saveModel(input: SaveModelInput): AIModelConfig {
    const timestamp = now();
    const existing = input.id
      ? (this.db.prepare("SELECT * FROM ai_models WHERE id = ?").get(input.id) as AIModelConfig | undefined)
      : undefined;
    const model: AIModelConfig = {
      id: input.id ?? randomUUID(),
      providerId: input.providerId,
      modelId: input.modelId,
      capability: input.capability,
      defaultParamsJson: JSON.stringify(input.defaultParams),
      maxDurationSeconds: input.maxDurationSeconds ?? null,
      maxResolution: input.maxResolution ?? null,
      priceMetadataJson: JSON.stringify(input.priceMetadata ?? {}),
      enabled: input.enabled ? 1 : 0,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO ai_models
      (id, providerId, modelId, capability, defaultParamsJson, maxDurationSeconds, maxResolution, priceMetadataJson, enabled, createdAt, updatedAt)
      VALUES (@id, @providerId, @modelId, @capability, @defaultParamsJson, @maxDurationSeconds, @maxResolution, @priceMetadataJson, @enabled, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        providerId = excluded.providerId,
        modelId = excluded.modelId,
        capability = excluded.capability,
        defaultParamsJson = excluded.defaultParamsJson,
        maxDurationSeconds = excluded.maxDurationSeconds,
        maxResolution = excluded.maxResolution,
        priceMetadataJson = excluded.priceMetadataJson,
        enabled = excluded.enabled,
        updatedAt = excluded.updatedAt
    `).run(model);
    return model;
  }

  saveDiscoveredModels(providerId: string, models: DiscoveredModelInput[]): AIModelConfig[] {
    this.getProvider(providerId);
    const timestamp = now();
    const rows = models.map((input) => {
      const existing = this.db.prepare("SELECT * FROM ai_models WHERE providerId = ? AND modelId = ? AND capability = ?").get(providerId, input.modelId, input.capability) as AIModelConfig | undefined;
      return {
        id: existing?.id ?? randomUUID(),
        providerId,
        modelId: input.modelId,
        capability: input.capability,
        defaultParamsJson: JSON.stringify(input.defaultParams ?? {}),
        maxDurationSeconds: input.maxDurationSeconds ?? existing?.maxDurationSeconds ?? null,
        maxResolution: input.maxResolution ?? existing?.maxResolution ?? null,
        priceMetadataJson: JSON.stringify(input.priceMetadata ?? (existing ? JSON.parse(existing.priceMetadataJson) as Record<string, unknown> : {})),
        enabled: input.enabled === false ? 0 : 1,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp
      } satisfies AIModelConfig;
    });
    const upsert = this.db.prepare(`
      INSERT INTO ai_models
      (id, providerId, modelId, capability, defaultParamsJson, maxDurationSeconds, maxResolution, priceMetadataJson, enabled, createdAt, updatedAt)
      VALUES (@id, @providerId, @modelId, @capability, @defaultParamsJson, @maxDurationSeconds, @maxResolution, @priceMetadataJson, @enabled, @createdAt, @updatedAt)
      ON CONFLICT(id) DO UPDATE SET
        modelId = excluded.modelId,
        capability = excluded.capability,
        defaultParamsJson = excluded.defaultParamsJson,
        maxDurationSeconds = excluded.maxDurationSeconds,
        maxResolution = excluded.maxResolution,
        priceMetadataJson = excluded.priceMetadataJson,
        enabled = excluded.enabled,
        updatedAt = excluded.updatedAt
    `);
    const tx = this.db.transaction(() => rows.forEach((row) => upsert.run(row)));
    tx();
    const capabilities = [...new Set(rows.map((row) => row.capability))];
    this.db.prepare("UPDATE ai_providers SET capabilitiesJson = ?, updatedAt = ? WHERE id = ?").run(JSON.stringify(capabilities), timestamp, providerId);
    return rows;
  }

  getProvider(id: string): AIProviderConfig {
    const provider = this.db.prepare("SELECT * FROM ai_providers WHERE id = ?").get(id) as AIProviderConfig | undefined;
    if (!provider) throw new Error("AI 厂商配置不存在。");
    return provider;
  }

  getModel(id: string): AIModelConfig {
    const model = this.db.prepare("SELECT * FROM ai_models WHERE id = ?").get(id) as AIModelConfig | undefined;
    if (!model) throw new Error("AI 模型配置不存在。");
    return model;
  }

  updateProviderHealth(id: string, status: "ok" | "failed", message: string) {
    this.db.prepare(`
      UPDATE ai_providers SET lastHealthStatus = ?, lastHealthMessage = ?, lastHealthAt = ?, updatedAt = ? WHERE id = ?
    `).run(status, message, now(), now(), id);
  }

  insertScript(projectId: string, title: string, body: string, providerId: string, modelId: string): ScriptDocument {
    const timestamp = now();
    const script: ScriptDocument = {
      id: randomUUID(),
      projectId,
      title,
      body,
      aiProviderId: providerId,
      aiModelId: modelId,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO scripts (id, projectId, title, body, aiProviderId, aiModelId, createdAt, updatedAt)
      VALUES (@id, @projectId, @title, @body, @aiProviderId, @aiModelId, @createdAt, @updatedAt)
    `).run(script);
    this.createScriptVersion(script, "generated", "AI 生成初版脚本。");
    this.insertCollaborationEvent({
      projectId: script.projectId,
      targetType: "script",
      targetId: script.id,
      action: "scriptGenerated",
      summary: `生成脚本：${script.title}`,
      metadata: { aiProviderId: script.aiProviderId, aiModelId: script.aiModelId }
    });
    return script;
  }

  updateScript(input: UpdateScriptInput & {
    source?: ScriptVersionSource;
    aiProviderId?: string | null;
    aiModelId?: string | null;
  }): ScriptDocument {
    const current = this.getScript(input.scriptId);
    const title = input.title.trim();
    const body = input.body.trim();
    if (!title) throw new Error("脚本标题不能为空。");
    if (!body) throw new Error("脚本正文不能为空。");
    const updated: ScriptDocument = {
      ...current,
      title,
      body,
      aiProviderId: input.aiProviderId ?? current.aiProviderId,
      aiModelId: input.aiModelId ?? current.aiModelId,
      updatedAt: now()
    };
    const tx = this.db.transaction(() => {
      this.db.prepare(`
        UPDATE scripts
        SET title = @title, body = @body, aiProviderId = @aiProviderId, aiModelId = @aiModelId, updatedAt = @updatedAt
        WHERE id = @id
      `).run(updated);
      this.createScriptVersion(updated, input.source ?? "manual", input.changeSummary?.trim() || "保存脚本修改。");
      this.insertCollaborationEvent({
        projectId: updated.projectId,
        targetType: "script",
        targetId: updated.id,
        action: input.source === "restore" ? "scriptRestored" : "scriptUpdated",
        summary: input.changeSummary?.trim() || "保存脚本修改。",
        metadata: {
          source: input.source ?? "manual",
          aiProviderId: updated.aiProviderId,
          aiModelId: updated.aiModelId
        }
      });
    });
    tx();
    return updated;
  }

  restoreScriptVersion(scriptId: string, versionId: string): ScriptDocument {
    const script = this.getScript(scriptId);
    const version = this.db.prepare("SELECT * FROM script_versions WHERE id = ? AND scriptId = ?").get(versionId, scriptId) as ScriptVersion | undefined;
    if (!version) throw new Error("脚本版本不存在。");
    return this.updateScript({
      scriptId: script.id,
      title: version.title,
      body: version.body,
      source: "restore",
      aiProviderId: version.aiProviderId,
      aiModelId: version.aiModelId,
      changeSummary: `恢复到 v${version.versionNumber}。`
    });
  }

  private createScriptVersion(script: ScriptDocument, source: ScriptVersionSource, changeSummary: string | null): ScriptVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM script_versions WHERE scriptId = ?").get(script.id) as { nextVersion: number };
    const version: ScriptVersion = {
      id: randomUUID(),
      scriptId: script.id,
      projectId: script.projectId,
      versionNumber: row.nextVersion,
      title: script.title,
      body: script.body,
      source,
      changeSummary,
      aiProviderId: script.aiProviderId,
      aiModelId: script.aiModelId,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO script_versions
      (id, scriptId, projectId, versionNumber, title, body, source, changeSummary, aiProviderId, aiModelId, createdAt)
      VALUES (@id, @scriptId, @projectId, @versionNumber, @title, @body, @source, @changeSummary, @aiProviderId, @aiModelId, @createdAt)
    `).run(version);
    return version;
  }

  insertScenes(projectId: string, scriptId: string, scenes: Array<Omit<StoryboardScene, "id" | "projectId" | "scriptId" | "assetId" | "createdAt" | "updatedAt">>): StoryboardScene[] {
    const timestamp = now();
    const insert = this.db.prepare(`
      INSERT INTO storyboard_scenes
      (id, projectId, scriptId, sceneNumber, title, description, shotType, cameraMove, durationSeconds, videoPrompt, audioPrompt, assetId, createdAt, updatedAt)
      VALUES (@id, @projectId, @scriptId, @sceneNumber, @title, @description, @shotType, @cameraMove, @durationSeconds, @videoPrompt, @audioPrompt, @assetId, @createdAt, @updatedAt)
    `);
    const rows = scenes.map((scene) => ({
      ...scene,
      id: randomUUID(),
      projectId,
      scriptId,
      assetId: null,
      createdAt: timestamp,
      updatedAt: timestamp
    }));
    const tx = this.db.transaction(() => {
      rows.forEach((row) => {
        insert.run(row);
        this.createStoryboardSceneVersion(row, "generated", "AI 生成分镜。");
      });
      this.insertCollaborationEvent({
        projectId,
        targetType: "storyboard",
        targetId: scriptId,
        action: "storyboardGenerated",
        summary: `生成 ${rows.length} 个分镜镜头。`,
        metadata: { scriptId, sceneCount: rows.length }
      });
    });
    tx();
    return rows;
  }

  updateStoryboardScene(input: UpdateStoryboardSceneInput): StoryboardScene {
    const current = this.getScene(input.sceneId);
    const updated: StoryboardScene = {
      ...current,
      title: input.title.trim(),
      description: input.description.trim(),
      shotType: input.shotType.trim(),
      cameraMove: input.cameraMove.trim(),
      durationSeconds: Number(input.durationSeconds),
      videoPrompt: input.videoPrompt.trim(),
      audioPrompt: input.audioPrompt.trim(),
      updatedAt: now()
    };
    if (!updated.title) throw new Error("分镜标题不能为空。");
    if (!updated.description) throw new Error("分镜描述不能为空。");
    if (!updated.videoPrompt) throw new Error("视频提示词不能为空。");
    if (!Number.isFinite(updated.durationSeconds) || updated.durationSeconds <= 0) throw new Error("分镜时长必须大于 0。");
    const tx = this.db.transaction(() => {
      this.db.prepare(`
        UPDATE storyboard_scenes
        SET title = @title,
            description = @description,
            shotType = @shotType,
            cameraMove = @cameraMove,
            durationSeconds = @durationSeconds,
            videoPrompt = @videoPrompt,
            audioPrompt = @audioPrompt,
            updatedAt = @updatedAt
        WHERE id = @id
      `).run(updated);
      this.createStoryboardSceneVersion(updated, "manual", input.changeSummary?.trim() || "手动保存分镜修改。");
      this.insertCollaborationEvent({
        projectId: updated.projectId,
        targetType: "storyboard",
        targetId: updated.id,
        action: "storyboardSceneUpdated",
        summary: input.changeSummary?.trim() || `修改分镜：${updated.title}`,
        metadata: { scriptId: updated.scriptId, sceneNumber: updated.sceneNumber }
      });
    });
    tx();
    return updated;
  }

  private createStoryboardSceneVersion(scene: StoryboardScene, source: StoryboardSceneVersion["source"], changeSummary: string | null): StoryboardSceneVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM storyboard_scene_versions WHERE sceneId = ?").get(scene.id) as { nextVersion: number };
    const version: StoryboardSceneVersion = {
      id: randomUUID(),
      sceneId: scene.id,
      projectId: scene.projectId,
      scriptId: scene.scriptId,
      versionNumber: row.nextVersion,
      title: scene.title,
      description: scene.description,
      shotType: scene.shotType,
      cameraMove: scene.cameraMove,
      durationSeconds: scene.durationSeconds,
      videoPrompt: scene.videoPrompt,
      audioPrompt: scene.audioPrompt,
      source,
      changeSummary,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO storyboard_scene_versions
      (id, sceneId, projectId, scriptId, versionNumber, title, description, shotType, cameraMove, durationSeconds, videoPrompt, audioPrompt, source, changeSummary, createdAt)
      VALUES (@id, @sceneId, @projectId, @scriptId, @versionNumber, @title, @description, @shotType, @cameraMove, @durationSeconds, @videoPrompt, @audioPrompt, @source, @changeSummary, @createdAt)
    `).run(version);
    return version;
  }

  createVideoJob(input: {
    projectId: string;
    sceneId: string;
    providerId: string;
    modelId: string;
    prompt: string;
    durationSeconds: number;
    aspectRatio: string;
  }): VideoGenerationJob {
    const timestamp = now();
    const job: VideoGenerationJob = {
      id: randomUUID(),
      projectId: input.projectId,
      sceneId: input.sceneId,
      providerId: input.providerId,
      modelId: input.modelId,
      prompt: input.prompt,
      referenceAssetId: null,
      durationSeconds: input.durationSeconds,
      aspectRatio: input.aspectRatio,
      status: "queued",
      remoteJobId: null,
      outputAssetId: null,
      errorLog: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO video_generation_jobs
      (id, projectId, sceneId, providerId, modelId, prompt, referenceAssetId, durationSeconds, aspectRatio, status, remoteJobId, outputAssetId, errorLog, createdAt, updatedAt)
      VALUES (@id, @projectId, @sceneId, @providerId, @modelId, @prompt, @referenceAssetId, @durationSeconds, @aspectRatio, @status, @remoteJobId, @outputAssetId, @errorLog, @createdAt, @updatedAt)
    `).run(job);
    return job;
  }

  updateVideoJob(job: VideoGenerationJob): VideoGenerationJob {
    const updated = { ...job, updatedAt: now() };
    this.db.prepare(`
      UPDATE video_generation_jobs
      SET status = @status, remoteJobId = @remoteJobId, outputAssetId = @outputAssetId, errorLog = @errorLog, updatedAt = @updatedAt
      WHERE id = @id
    `).run(updated);
    return updated;
  }

  getVideoJob(id: string): VideoGenerationJob {
    const job = this.db.prepare("SELECT * FROM video_generation_jobs WHERE id = ?").get(id) as VideoGenerationJob | undefined;
    if (!job) throw new Error("视频生成任务不存在。");
    return job;
  }

  getTimeline(id: string): Timeline {
    const timeline = this.db.prepare("SELECT * FROM timelines WHERE id = ?").get(id) as Timeline | undefined;
    if (!timeline) throw new Error("时间线不存在。");
    return timeline;
  }

  createExportJob(input: {
    projectId: string;
    timelineId: string;
    outputPath: string;
    format: string;
  }): ExportJob {
    this.getProject(input.projectId);
    const timeline = this.getTimeline(input.timelineId);
    if (timeline.projectId !== input.projectId) throw new Error("时间线不属于当前项目。");
    const timestamp = now();
    const job: ExportJob = {
      id: randomUUID(),
      projectId: input.projectId,
      timelineId: input.timelineId,
      outputPath: input.outputPath,
      format: input.format,
      status: "queued",
      errorLog: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO export_jobs (id, projectId, timelineId, outputPath, format, status, errorLog, createdAt, updatedAt)
      VALUES (@id, @projectId, @timelineId, @outputPath, @format, @status, @errorLog, @createdAt, @updatedAt)
    `).run(job);
    this.insertCollaborationEvent({
      projectId: job.projectId,
      targetType: "exportJob",
      targetId: job.id,
      action: "exportCreated",
      summary: `创建 ${job.format.toUpperCase()} 导出任务。`,
      metadata: { timelineId: job.timelineId, outputPath: job.outputPath }
    });
    return job;
  }

  updateExportJob(job: ExportJob): ExportJob {
    const updated = { ...job, updatedAt: now() };
    this.db.prepare(`
      UPDATE export_jobs
      SET outputPath = @outputPath, format = @format, status = @status, errorLog = @errorLog, updatedAt = @updatedAt
      WHERE id = @id
    `).run(updated);
    return updated;
  }

  getExportJob(id: string): ExportJob {
    const job = this.db.prepare("SELECT * FROM export_jobs WHERE id = ?").get(id) as ExportJob | undefined;
    if (!job) throw new Error("导出任务不存在。");
    return job;
  }

  getScene(id: string): StoryboardScene {
    const scene = this.db.prepare("SELECT * FROM storyboard_scenes WHERE id = ?").get(id) as StoryboardScene | undefined;
    if (!scene) throw new Error("分镜不存在。");
    return scene;
  }

  getScript(id: string): ScriptDocument {
    const script = this.db.prepare("SELECT * FROM scripts WHERE id = ?").get(id) as ScriptDocument | undefined;
    if (!script) throw new Error("脚本不存在。");
    return script;
  }
}
