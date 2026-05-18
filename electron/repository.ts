import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  AIModelConfig,
  AIProviderConfig,
  Asset,
  CreateProjectInput,
  ExportJob,
  Project,
  ProjectWorkspace,
  SaveModelInput,
  SaveProviderInput,
  ScriptDocument,
  StoryboardScene,
  Timeline,
  VideoGenerationJob
} from "../shared/types";
import { getProviderKindMetadata } from "../shared/providerCatalog";
import { encryptSecret } from "./crypto";
import type { Sqlite } from "./db";

const now = () => new Date().toISOString();

export class Repository {
  constructor(private readonly db: Sqlite) {
    this.ensureProviderMetadataColumns();
    this.ensureExportJobsTable();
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

  getProjectWorkspace(projectId: string): ProjectWorkspace {
    const project = this.getProject(projectId);
    return {
      project,
      briefs: this.db.prepare("SELECT * FROM production_briefs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ProjectWorkspace["briefs"],
      scripts: this.db.prepare("SELECT * FROM scripts WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as ScriptDocument[],
      scenes: this.db.prepare("SELECT * FROM storyboard_scenes WHERE projectId = ? ORDER BY sceneNumber ASC").all(projectId) as StoryboardScene[],
      assets: this.db.prepare("SELECT * FROM assets WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as Asset[],
      videoJobs: this.db.prepare("SELECT * FROM video_generation_jobs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as VideoGenerationJob[],
      exportJobs: this.db.prepare("SELECT * FROM export_jobs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ExportJob[],
      timelines: this.db.prepare("SELECT * FROM timelines WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as Timeline[],
      comments: this.db.prepare("SELECT * FROM review_comments WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ProjectWorkspace["comments"]
    };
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
    return script;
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
    const tx = this.db.transaction(() => rows.forEach((row) => insert.run(row)));
    tx();
    return rows;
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
