import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  AIModelConfig,
  AIProviderConfig,
  AddCollaborationMemberInput,
  AddAssetToTimelineInput,
  ApplyScriptMergeInput,
  Asset,
  CharacterProfile,
  CharacterVersion,
  CollaborationEvent,
  CollaborationEventAction,
  CollaborationEventTarget,
  CollaborationMember,
  ConfirmVideoCandidateInput,
  CreateProjectInput,
  CreateReviewCommentInput,
  DeleteProjectInput,
  DiscoveredModelInput,
  Episode,
  EpisodeVersion,
  ExportJob,
  ImportProjectInput,
  Project,
  PreviewScriptMergeInput,
  ProjectSyncConfig,
  ProjectWorkspace,
  RemoveTimelineClipInput,
  RestoreTimelineTracksInput,
  ReviewComment,
  SaveModelInput,
  SaveContinuityLedgerInput,
  SaveEpisodeInput,
  SaveProjectSyncConfigInput,
  SaveProviderInput,
  SaveCharacterInput,
  ScriptDocument,
  ScriptMergeConflict,
  ScriptMergePreview,
  ScriptVersion,
  ScriptVersionSource,
  SeriesBible,
  SeriesBibleVersion,
  StoryboardSceneVersion,
  StoryboardScene,
  Timeline,
  TimelineTrackType,
  UpdateTimelineClipInput,
  UpdateScriptInput,
  UpdateStoryboardSceneInput,
  UpsertSeriesBibleInput,
  ContinuityLedger,
  ContinuityLedgerVersion,
  VideoGenerationJob
} from "../shared/types";
import { getProviderKindMetadata } from "../shared/providerCatalog";
import { encryptSecret } from "./crypto";
import type { Sqlite } from "./db";

const now = () => new Date().toISOString();

type ProjectSyncConfigRow = ProjectSyncConfig & { authTokenEncrypted: string | null };

function parseJsonStringArray(value: string | null | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function compactLine(value: string | null | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim();
}

type TimelineTrack = {
  id: string;
  type: string;
  name: string;
  clips: Array<Record<string, unknown> & {
    assetId?: string;
    durationSeconds?: number;
    startSeconds?: number;
    videoJobId?: string;
    id?: string;
    title?: string;
  }>;
};

function safeJsonArrayValue(value: string): TimelineTrack[] {
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed as TimelineTrack[] : [];
  } catch {
    return [];
  }
}

function getOrCreateTrack(tracks: TimelineTrack[], type: string, name: string) {
  let track = tracks.find((item) => item.type === type);
  if (!track) {
    track = { id: randomUUID(), type, name, clips: [] };
    tracks.push(track);
  }
  if (!Array.isArray(track.clips)) track.clips = [];
  return track;
}

function timelineTrackName(type: TimelineTrackType) {
  const labels: Record<TimelineTrackType, string> = {
    video: "主视频轨",
    audio: "音乐轨",
    subtitle: "字幕轨",
    voiceover: "旁白轨",
    overlay: "叠加轨"
  };
  return labels[type];
}

function trackTypeForAsset(asset: Asset): TimelineTrackType {
  if (asset.type === "audio") return "audio";
  if (asset.type === "subtitle") return "subtitle";
  if (asset.type === "image") return "overlay";
  return "video";
}

function normalizeSeconds(value: number | null | undefined, fallback: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(0, value);
}

function mergeScalarField(field: "title" | "body", base: string, local: string, remote: string): { value: string; conflicts: ScriptMergeConflict[] } {
  if (local === remote) return { value: local, conflicts: [] };
  if (local === base) return { value: remote, conflicts: [] };
  if (remote === base) return { value: local, conflicts: [] };
  return {
    value: conflictBlock(local, remote),
    conflicts: [{ field, index: 0, base, local, remote }]
  };
}

function mergeTextLines(baseText: string, localText: string, remoteText: string): { value: string; conflicts: ScriptMergeConflict[] } {
  const base = baseText.split(/\r?\n/);
  const local = localText.split(/\r?\n/);
  const remote = remoteText.split(/\r?\n/);
  const max = Math.max(base.length, local.length, remote.length);
  const merged: string[] = [];
  const conflicts: ScriptMergeConflict[] = [];

  for (let index = 0; index < max; index += 1) {
    const baseLine = base[index] ?? "";
    const localLine = local[index] ?? "";
    const remoteLine = remote[index] ?? "";
    if (localLine === remoteLine) {
      merged.push(localLine);
    } else if (localLine === baseLine) {
      merged.push(remoteLine);
    } else if (remoteLine === baseLine) {
      merged.push(localLine);
    } else {
      merged.push(conflictBlock(localLine, remoteLine));
      conflicts.push({ field: "body", index: index + 1, base: baseLine, local: localLine, remote: remoteLine });
    }
  }

  return { value: merged.join("\n").trimEnd(), conflicts };
}

function conflictBlock(local: string, remote: string) {
  return ["<<<<<<< LOCAL", local, "=======", remote, ">>>>>>> REMOTE"].join("\n");
}

export class Repository {
  constructor(private readonly db: Sqlite) {
    this.ensureProjectColumns();
    this.ensureProviderMetadataColumns();
    this.ensureExportJobsTable();
    this.ensureWorkflowTables();
    this.ensureScriptWorkflowColumns();
    this.ensureStoryboardWorkflowColumns();
    this.ensureVideoJobWorkflowColumns();
    this.ensureScriptVersionsTable();
    this.ensureStoryboardSceneVersionsTable();
    this.ensureReviewCommentCompatibilityColumns();
    this.ensureCollaborationTables();
  }

  private ensureProjectColumns() {
    this.ensureColumns("projects", [
      ["pinnedAt", "ALTER TABLE projects ADD COLUMN pinnedAt TEXT"]
    ]);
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

  private ensureColumns(tableName: string, migrations: Array<readonly [string, string]>) {
    const table = this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(tableName);
    if (!table) return;
    const columns = new Set((this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>).map((column) => column.name));
    for (const [column, statement] of migrations) {
      if (!columns.has(column)) this.db.exec(statement);
    }
  }

  private ensureScriptWorkflowColumns() {
    this.ensureColumns("scripts", [
      ["episodeId", "ALTER TABLE scripts ADD COLUMN episodeId TEXT"],
      ["confirmedVersionId", "ALTER TABLE scripts ADD COLUMN confirmedVersionId TEXT"],
      ["status", "ALTER TABLE scripts ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'"]
    ]);
  }

  private ensureStoryboardWorkflowColumns() {
    this.ensureColumns("storyboard_scenes", [
      ["episodeId", "ALTER TABLE storyboard_scenes ADD COLUMN episodeId TEXT"],
      ["characterIdsJson", "ALTER TABLE storyboard_scenes ADD COLUMN characterIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["characterVersionIdsJson", "ALTER TABLE storyboard_scenes ADD COLUMN characterVersionIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["referenceAssetIdsJson", "ALTER TABLE storyboard_scenes ADD COLUMN referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["containsFace", "ALTER TABLE storyboard_scenes ADD COLUMN containsFace INTEGER NOT NULL DEFAULT 0"],
      ["requiresIdentityConsistency", "ALTER TABLE storyboard_scenes ADD COLUMN requiresIdentityConsistency INTEGER NOT NULL DEFAULT 0"],
      ["confirmedVersionId", "ALTER TABLE storyboard_scenes ADD COLUMN confirmedVersionId TEXT"]
    ]);
    this.ensureColumns("storyboard_scene_versions", [
      ["episodeId", "ALTER TABLE storyboard_scene_versions ADD COLUMN episodeId TEXT"],
      ["characterIdsJson", "ALTER TABLE storyboard_scene_versions ADD COLUMN characterIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["characterVersionIdsJson", "ALTER TABLE storyboard_scene_versions ADD COLUMN characterVersionIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["referenceAssetIdsJson", "ALTER TABLE storyboard_scene_versions ADD COLUMN referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["containsFace", "ALTER TABLE storyboard_scene_versions ADD COLUMN containsFace INTEGER NOT NULL DEFAULT 0"],
      ["requiresIdentityConsistency", "ALTER TABLE storyboard_scene_versions ADD COLUMN requiresIdentityConsistency INTEGER NOT NULL DEFAULT 0"]
    ]);
  }

  private ensureVideoJobWorkflowColumns() {
    this.ensureColumns("video_generation_jobs", [
      ["referenceAssetIdsJson", "ALTER TABLE video_generation_jobs ADD COLUMN referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]'"],
      ["characterVersionIdsJson", "ALTER TABLE video_generation_jobs ADD COLUMN characterVersionIdsJson TEXT NOT NULL DEFAULT '[]'"]
    ]);
  }

  private ensureWorkflowTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS series_bibles (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        logline TEXT NOT NULL,
        genre TEXT NOT NULL,
        worldRules TEXT NOT NULL,
        visualStyle TEXT NOT NULL,
        narrativeTone TEXT NOT NULL,
        constraints TEXT NOT NULL,
        confirmedVersionId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS series_bible_versions (
        id TEXT PRIMARY KEY,
        bibleId TEXT NOT NULL REFERENCES series_bibles(id) ON DELETE CASCADE,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        versionNumber INTEGER NOT NULL,
        title TEXT NOT NULL,
        logline TEXT NOT NULL,
        genre TEXT NOT NULL,
        worldRules TEXT NOT NULL,
        visualStyle TEXT NOT NULL,
        narrativeTone TEXT NOT NULL,
        constraints TEXT NOT NULL,
        source TEXT NOT NULL,
        changeSummary TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(bibleId, versionNumber)
      );

      CREATE TABLE IF NOT EXISTS character_profiles (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        roleType TEXT NOT NULL,
        age TEXT NOT NULL,
        gender TEXT NOT NULL,
        identity TEXT NOT NULL,
        personality TEXT NOT NULL,
        speakingStyle TEXT NOT NULL,
        behaviorNotes TEXT NOT NULL,
        goals TEXT NOT NULL,
        appearance TEXT NOT NULL,
        wardrobe TEXT NOT NULL,
        relationships TEXT NOT NULL,
        positivePrompt TEXT NOT NULL,
        negativePrompt TEXT NOT NULL,
        referenceAssetId TEXT,
        lockedVersionId TEXT,
        status TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS character_versions (
        id TEXT PRIMARY KEY,
        characterId TEXT NOT NULL REFERENCES character_profiles(id) ON DELETE CASCADE,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        versionNumber INTEGER NOT NULL,
        name TEXT NOT NULL,
        roleType TEXT NOT NULL,
        age TEXT NOT NULL,
        gender TEXT NOT NULL,
        identity TEXT NOT NULL,
        personality TEXT NOT NULL,
        speakingStyle TEXT NOT NULL,
        behaviorNotes TEXT NOT NULL,
        goals TEXT NOT NULL,
        appearance TEXT NOT NULL,
        wardrobe TEXT NOT NULL,
        relationships TEXT NOT NULL,
        positivePrompt TEXT NOT NULL,
        negativePrompt TEXT NOT NULL,
        referenceAssetId TEXT,
        source TEXT NOT NULL,
        changeSummary TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(characterId, versionNumber)
      );

      CREATE TABLE IF NOT EXISTS episodes (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        episodeNumber INTEGER NOT NULL,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        previousRecap TEXT NOT NULL,
        participatingCharacterIdsJson TEXT NOT NULL,
        newCharacterNotes TEXT NOT NULL,
        keyEvents TEXT NOT NULL,
        conflict TEXT NOT NULL,
        endingState TEXT NOT NULL,
        nextImpact TEXT NOT NULL,
        confirmedVersionId TEXT,
        status TEXT NOT NULL,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL,
        UNIQUE(projectId, episodeNumber)
      );

      CREATE TABLE IF NOT EXISTS episode_versions (
        id TEXT PRIMARY KEY,
        episodeId TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        versionNumber INTEGER NOT NULL,
        episodeNumber INTEGER NOT NULL,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        previousRecap TEXT NOT NULL,
        participatingCharacterIdsJson TEXT NOT NULL,
        newCharacterNotes TEXT NOT NULL,
        keyEvents TEXT NOT NULL,
        conflict TEXT NOT NULL,
        endingState TEXT NOT NULL,
        nextImpact TEXT NOT NULL,
        source TEXT NOT NULL,
        changeSummary TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(episodeId, versionNumber)
      );

      CREATE TABLE IF NOT EXISTS continuity_ledgers (
        id TEXT PRIMARY KEY,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        episodeId TEXT REFERENCES episodes(id) ON DELETE SET NULL,
        characterStates TEXT NOT NULL,
        relationshipStates TEXT NOT NULL,
        propStates TEXT NOT NULL,
        locationStates TEXT NOT NULL,
        openThreads TEXT NOT NULL,
        mustContinue TEXT NOT NULL,
        confirmedVersionId TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS continuity_ledger_versions (
        id TEXT PRIMARY KEY,
        ledgerId TEXT NOT NULL REFERENCES continuity_ledgers(id) ON DELETE CASCADE,
        projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        episodeId TEXT REFERENCES episodes(id) ON DELETE SET NULL,
        versionNumber INTEGER NOT NULL,
        characterStates TEXT NOT NULL,
        relationshipStates TEXT NOT NULL,
        propStates TEXT NOT NULL,
        locationStates TEXT NOT NULL,
        openThreads TEXT NOT NULL,
        mustContinue TEXT NOT NULL,
        source TEXT NOT NULL,
        changeSummary TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(ledgerId, versionNumber)
      );
    `);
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
        episodeId TEXT,
        versionNumber INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        shotType TEXT NOT NULL,
        cameraMove TEXT NOT NULL,
        durationSeconds INTEGER NOT NULL,
        videoPrompt TEXT NOT NULL,
        audioPrompt TEXT NOT NULL,
        characterIdsJson TEXT NOT NULL DEFAULT '[]',
        characterVersionIdsJson TEXT NOT NULL DEFAULT '[]',
        referenceAssetIdsJson TEXT NOT NULL DEFAULT '[]',
        containsFace INTEGER NOT NULL DEFAULT 0,
        requiresIdentityConsistency INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        changeSummary TEXT,
        createdAt TEXT NOT NULL,
        UNIQUE(sceneId, versionNumber)
      );

      CREATE INDEX IF NOT EXISTS idx_storyboard_scene_versions_project
        ON storyboard_scene_versions(projectId, sceneId, versionNumber);
    `);
    this.ensureStoryboardWorkflowColumns();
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
    return this.db.prepare("SELECT * FROM projects ORDER BY pinnedAt IS NULL, pinnedAt DESC, updatedAt DESC").all() as Project[];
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
      pinnedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO projects (id, name, rootPath, aspectRatio, frameRate, targetPlatform, pinnedAt, createdAt, updatedAt)
      VALUES (@id, @name, @rootPath, @aspectRatio, @frameRate, @targetPlatform, @pinnedAt, @createdAt, @updatedAt)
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
      pinnedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO projects (id, name, rootPath, aspectRatio, frameRate, targetPlatform, pinnedAt, createdAt, updatedAt)
      VALUES (@id, @name, @rootPath, @aspectRatio, @frameRate, @targetPlatform, @pinnedAt, @createdAt, @updatedAt)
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

  setProjectPinned(projectId: string, pinned: boolean): Project {
    const project = this.getProject(projectId);
    const updated = { ...project, pinnedAt: pinned ? now() : null, updatedAt: now() };
    this.db.prepare("UPDATE projects SET pinnedAt = @pinnedAt, updatedAt = @updatedAt WHERE id = @id").run(updated);
    return updated;
  }

  deleteProject(input: DeleteProjectInput): void {
    const project = this.getProject(input.projectId);
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(project.id);
    if (input.deleteFiles) {
      rmSync(project.rootPath, { recursive: true, force: true });
    }
  }

  getProjectWorkspace(projectId: string): ProjectWorkspace {
    const project = this.getProject(projectId);
    return {
      project,
      seriesBible: (this.db.prepare("SELECT * FROM series_bibles WHERE projectId = ?").get(projectId) as SeriesBible | undefined) ?? null,
      seriesBibleVersions: this.db.prepare("SELECT * FROM series_bible_versions WHERE projectId = ? ORDER BY versionNumber DESC").all(projectId) as SeriesBibleVersion[],
      characters: this.db.prepare("SELECT * FROM character_profiles WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as CharacterProfile[],
      characterVersions: this.db.prepare("SELECT * FROM character_versions WHERE projectId = ? ORDER BY characterId ASC, versionNumber DESC").all(projectId) as CharacterVersion[],
      episodes: this.db.prepare("SELECT * FROM episodes WHERE projectId = ? ORDER BY episodeNumber ASC").all(projectId) as Episode[],
      episodeVersions: this.db.prepare("SELECT * FROM episode_versions WHERE projectId = ? ORDER BY episodeId ASC, versionNumber DESC").all(projectId) as EpisodeVersion[],
      continuityLedgers: this.db.prepare("SELECT * FROM continuity_ledgers WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as ContinuityLedger[],
      continuityLedgerVersions: this.db.prepare("SELECT * FROM continuity_ledger_versions WHERE projectId = ? ORDER BY ledgerId ASC, versionNumber DESC").all(projectId) as ContinuityLedgerVersion[],
      briefs: this.db.prepare("SELECT * FROM production_briefs WHERE projectId = ? ORDER BY createdAt DESC").all(projectId) as ProjectWorkspace["briefs"],
      scripts: this.db.prepare("SELECT * FROM scripts WHERE projectId = ? ORDER BY updatedAt DESC").all(projectId) as ScriptDocument[],
      scriptVersions: this.db.prepare("SELECT * FROM script_versions WHERE projectId = ? ORDER BY scriptId ASC, versionNumber DESC").all(projectId) as ScriptVersion[],
      scenes: this.db.prepare(`
        SELECT storyboard_scenes.*
        FROM storyboard_scenes
        LEFT JOIN episodes ON episodes.id = storyboard_scenes.episodeId
        LEFT JOIN scripts ON scripts.id = storyboard_scenes.scriptId
        WHERE storyboard_scenes.projectId = ?
        ORDER BY
          COALESCE(episodes.episodeNumber, 9223372036854775807) ASC,
          scripts.createdAt ASC,
          storyboard_scenes.sceneNumber ASC,
          storyboard_scenes.createdAt ASC
      `).all(projectId) as StoryboardScene[],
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

  saveSeriesBible(input: UpsertSeriesBibleInput): SeriesBible {
    this.getProject(input.projectId);
    const timestamp = now();
    const existing = input.bibleId
      ? this.getSeriesBible(input.bibleId)
      : this.db.prepare("SELECT * FROM series_bibles WHERE projectId = ?").get(input.projectId) as SeriesBible | undefined;
    const bible: SeriesBible = {
      id: existing?.id ?? randomUUID(),
      projectId: input.projectId,
      title: input.title.trim(),
      logline: input.logline.trim(),
      genre: input.genre.trim(),
      worldRules: input.worldRules.trim(),
      visualStyle: input.visualStyle.trim(),
      narrativeTone: input.narrativeTone.trim(),
      constraints: input.constraints.trim(),
      confirmedVersionId: existing?.confirmedVersionId ?? null,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    if (!bible.title) throw new Error("世界观标题不能为空。");
    const tx = this.db.transaction(() => {
      if (existing) {
        this.db.prepare(`
          UPDATE series_bibles
          SET title = @title, logline = @logline, genre = @genre, worldRules = @worldRules,
              visualStyle = @visualStyle, narrativeTone = @narrativeTone, constraints = @constraints, updatedAt = @updatedAt
          WHERE id = @id
        `).run(bible);
      } else {
        this.db.prepare(`
          INSERT INTO series_bibles
          (id, projectId, title, logline, genre, worldRules, visualStyle, narrativeTone, constraints, confirmedVersionId, createdAt, updatedAt)
          VALUES (@id, @projectId, @title, @logline, @genre, @worldRules, @visualStyle, @narrativeTone, @constraints, @confirmedVersionId, @createdAt, @updatedAt)
        `).run(bible);
      }
      this.createSeriesBibleVersion(bible, input.source ?? "manual", input.changeSummary ?? "保存世界观设定。");
      this.insertCollaborationEvent({
        projectId: bible.projectId,
        targetType: "seriesBible",
        targetId: bible.id,
        action: "seriesBibleUpdated",
        summary: input.changeSummary?.trim() || "保存世界观设定。",
        metadata: {}
      });
    });
    tx();
    return bible;
  }

  confirmSeriesBibleVersion(bibleId: string, versionId: string): SeriesBible {
    const bible = this.getSeriesBible(bibleId);
    const version = this.db.prepare("SELECT * FROM series_bible_versions WHERE id = ? AND bibleId = ?").get(versionId, bibleId) as SeriesBibleVersion | undefined;
    if (!version) throw new Error("世界观版本不存在。");
    const updated = { ...bible, confirmedVersionId: version.id, updatedAt: now() };
    this.db.prepare("UPDATE series_bibles SET confirmedVersionId = @confirmedVersionId, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: bible.projectId,
      targetType: "seriesBible",
      targetId: bible.id,
      action: "seriesBibleConfirmed",
      summary: `确认世界观版本 v${version.versionNumber}。`,
      metadata: { versionId }
    });
    return updated;
  }

  getSeriesBible(id: string): SeriesBible {
    const row = this.db.prepare("SELECT * FROM series_bibles WHERE id = ?").get(id) as SeriesBible | undefined;
    if (!row) throw new Error("世界观不存在。");
    return row;
  }

  private createSeriesBibleVersion(bible: SeriesBible, source: SeriesBibleVersion["source"], changeSummary: string | null): SeriesBibleVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM series_bible_versions WHERE bibleId = ?").get(bible.id) as { nextVersion: number };
    const version: SeriesBibleVersion = {
      id: randomUUID(),
      bibleId: bible.id,
      projectId: bible.projectId,
      versionNumber: row.nextVersion,
      title: bible.title,
      logline: bible.logline,
      genre: bible.genre,
      worldRules: bible.worldRules,
      visualStyle: bible.visualStyle,
      narrativeTone: bible.narrativeTone,
      constraints: bible.constraints,
      source,
      changeSummary,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO series_bible_versions
      (id, bibleId, projectId, versionNumber, title, logline, genre, worldRules, visualStyle, narrativeTone, constraints, source, changeSummary, createdAt)
      VALUES (@id, @bibleId, @projectId, @versionNumber, @title, @logline, @genre, @worldRules, @visualStyle, @narrativeTone, @constraints, @source, @changeSummary, @createdAt)
    `).run(version);
    return version;
  }

  saveCharacter(input: SaveCharacterInput): CharacterProfile {
    this.getProject(input.projectId);
    const timestamp = now();
    const existing = input.characterId ? this.getCharacter(input.characterId) : undefined;
    const character: CharacterProfile = {
      id: existing?.id ?? randomUUID(),
      projectId: input.projectId,
      name: input.name.trim(),
      roleType: input.roleType,
      age: input.age.trim(),
      gender: input.gender.trim(),
      identity: input.identity.trim(),
      personality: input.personality.trim(),
      speakingStyle: input.speakingStyle.trim(),
      behaviorNotes: input.behaviorNotes.trim(),
      goals: input.goals.trim(),
      appearance: input.appearance.trim(),
      wardrobe: input.wardrobe.trim(),
      relationships: input.relationships.trim(),
      positivePrompt: input.positivePrompt.trim(),
      negativePrompt: input.negativePrompt.trim(),
      referenceAssetId: input.referenceAssetId ?? existing?.referenceAssetId ?? null,
      lockedVersionId: existing?.lockedVersionId ?? null,
      status: existing?.status ?? "draft",
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    if (!character.name) throw new Error("角色名称不能为空。");
    const tx = this.db.transaction(() => {
      if (existing) {
        this.db.prepare(`
          UPDATE character_profiles
          SET name = @name, roleType = @roleType, age = @age, gender = @gender, identity = @identity,
              personality = @personality, speakingStyle = @speakingStyle, behaviorNotes = @behaviorNotes,
              goals = @goals, appearance = @appearance, wardrobe = @wardrobe, relationships = @relationships,
              positivePrompt = @positivePrompt, negativePrompt = @negativePrompt, referenceAssetId = @referenceAssetId,
              updatedAt = @updatedAt
          WHERE id = @id
        `).run(character);
      } else {
        this.db.prepare(`
          INSERT INTO character_profiles
          (id, projectId, name, roleType, age, gender, identity, personality, speakingStyle, behaviorNotes, goals, appearance, wardrobe, relationships, positivePrompt, negativePrompt, referenceAssetId, lockedVersionId, status, createdAt, updatedAt)
          VALUES (@id, @projectId, @name, @roleType, @age, @gender, @identity, @personality, @speakingStyle, @behaviorNotes, @goals, @appearance, @wardrobe, @relationships, @positivePrompt, @negativePrompt, @referenceAssetId, @lockedVersionId, @status, @createdAt, @updatedAt)
        `).run(character);
      }
      this.createCharacterVersion(character, input.source ?? "manual", input.changeSummary ?? "保存角色设定。");
      this.insertCollaborationEvent({
        projectId: character.projectId,
        targetType: "character",
        targetId: character.id,
        action: "characterUpdated",
        summary: input.changeSummary?.trim() || `保存角色：${character.name}`,
        metadata: { status: character.status }
      });
    });
    tx();
    return character;
  }

  setCharacterReferenceAsset(characterId: string, assetId: string): CharacterProfile {
    const current = this.getCharacter(characterId);
    const asset = this.db.prepare("SELECT * FROM assets WHERE id = ?").get(assetId) as Asset | undefined;
    if (!asset || asset.projectId !== current.projectId) throw new Error("角色参考图素材不存在或不属于当前项目。");
    if (asset.type !== "image") throw new Error("角色参考图必须是图片素材。");
    const updated = { ...current, referenceAssetId: assetId, lockedVersionId: null, status: "draft" as const, updatedAt: now() };
    this.db.prepare("UPDATE character_profiles SET referenceAssetId = @referenceAssetId, lockedVersionId = @lockedVersionId, status = @status, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.createCharacterVersion(updated, "manual", "更新角色参考图，等待重新锁定。");
    this.insertCollaborationEvent({
      projectId: current.projectId,
      targetType: "character",
      targetId: current.id,
      action: "characterUpdated",
      summary: `更新角色参考图：${current.name}`,
      metadata: { assetId }
    });
    return updated;
  }

  lockCharacter(characterId: string, versionId?: string): CharacterProfile {
    const current = this.getCharacter(characterId);
    if (!current.referenceAssetId) throw new Error("角色必须先绑定参考图，才能锁定身份。");
    const version = versionId
      ? this.db.prepare("SELECT * FROM character_versions WHERE id = ? AND characterId = ?").get(versionId, characterId) as CharacterVersion | undefined
      : this.db.prepare("SELECT * FROM character_versions WHERE characterId = ? ORDER BY versionNumber DESC LIMIT 1").get(characterId) as CharacterVersion | undefined;
    if (!version) throw new Error("角色版本不存在。");
    if (!version.referenceAssetId) throw new Error("要锁定的角色版本没有参考图。");
    const updated = { ...current, lockedVersionId: version.id, referenceAssetId: version.referenceAssetId, status: "locked" as const, updatedAt: now() };
    this.db.prepare("UPDATE character_profiles SET lockedVersionId = @lockedVersionId, referenceAssetId = @referenceAssetId, status = @status, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: updated.projectId,
      targetType: "character",
      targetId: updated.id,
      action: "characterLocked",
      summary: `锁定角色身份：${updated.name}`,
      metadata: { versionId: version.id, referenceAssetId: version.referenceAssetId }
    });
    return updated;
  }

  getCharacter(id: string): CharacterProfile {
    const row = this.db.prepare("SELECT * FROM character_profiles WHERE id = ?").get(id) as CharacterProfile | undefined;
    if (!row) throw new Error("角色不存在。");
    return row;
  }

  deleteCharacter(characterId: string): void {
    const character = this.getCharacter(characterId);
    const timestamp = now();
    const tx = this.db.transaction(() => {
      const episodes = this.db.prepare("SELECT * FROM episodes WHERE projectId = ?").all(character.projectId) as Episode[];
      episodes.forEach((episode) => {
        const participatingCharacterIds = parseJsonStringArray(episode.participatingCharacterIdsJson).filter((id) => id !== character.id);
        if (participatingCharacterIds.length !== parseJsonStringArray(episode.participatingCharacterIdsJson).length) {
          this.db.prepare("UPDATE episodes SET participatingCharacterIdsJson = ?, updatedAt = ? WHERE id = ?").run(JSON.stringify(participatingCharacterIds), timestamp, episode.id);
        }
      });

      const scenes = this.db.prepare("SELECT * FROM storyboard_scenes WHERE projectId = ?").all(character.projectId) as StoryboardScene[];
      scenes.forEach((scene) => {
        const characterIds = parseJsonStringArray(scene.characterIdsJson);
        if (!characterIds.includes(character.id)) return;
        const nextCharacterIds = characterIds.filter((id) => id !== character.id);
        const identity = this.resolveSceneIdentity(character.projectId, nextCharacterIds);
        this.db.prepare(`
          UPDATE storyboard_scenes
          SET characterIdsJson = @characterIdsJson,
              characterVersionIdsJson = @characterVersionIdsJson,
              referenceAssetIdsJson = @referenceAssetIdsJson,
              updatedAt = @updatedAt
          WHERE id = @id
        `).run({
          id: scene.id,
          characterIdsJson: JSON.stringify(nextCharacterIds),
          characterVersionIdsJson: JSON.stringify(identity.characterVersionIds),
          referenceAssetIdsJson: JSON.stringify(identity.referenceAssetIds),
          updatedAt: timestamp
        });
      });

      this.db.prepare("DELETE FROM character_profiles WHERE id = ?").run(character.id);
      this.insertCollaborationEvent({
        projectId: character.projectId,
        targetType: "character",
        targetId: character.id,
        action: "characterDeleted",
        summary: `删除角色：${character.name}`,
        metadata: {}
      });
    });
    tx();
  }

  private createCharacterVersion(character: CharacterProfile, source: CharacterVersion["source"], changeSummary: string | null): CharacterVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM character_versions WHERE characterId = ?").get(character.id) as { nextVersion: number };
    const version: CharacterVersion = {
      id: randomUUID(),
      characterId: character.id,
      projectId: character.projectId,
      versionNumber: row.nextVersion,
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
      negativePrompt: character.negativePrompt,
      referenceAssetId: character.referenceAssetId,
      source,
      changeSummary,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO character_versions
      (id, characterId, projectId, versionNumber, name, roleType, age, gender, identity, personality, speakingStyle, behaviorNotes, goals, appearance, wardrobe, relationships, positivePrompt, negativePrompt, referenceAssetId, source, changeSummary, createdAt)
      VALUES (@id, @characterId, @projectId, @versionNumber, @name, @roleType, @age, @gender, @identity, @personality, @speakingStyle, @behaviorNotes, @goals, @appearance, @wardrobe, @relationships, @positivePrompt, @negativePrompt, @referenceAssetId, @source, @changeSummary, @createdAt)
    `).run(version);
    return version;
  }

  saveEpisode(input: SaveEpisodeInput): Episode {
    this.getProject(input.projectId);
    const timestamp = now();
    const existing = input.episodeId
      ? this.getEpisode(input.episodeId)
      : this.db.prepare("SELECT * FROM episodes WHERE projectId = ? AND episodeNumber = ?").get(input.projectId, input.episodeNumber) as Episode | undefined;
    const episode: Episode = {
      id: existing?.id ?? randomUUID(),
      projectId: input.projectId,
      episodeNumber: Number(input.episodeNumber),
      title: input.title.trim(),
      goal: input.goal.trim(),
      previousRecap: input.previousRecap.trim(),
      participatingCharacterIdsJson: JSON.stringify(input.participatingCharacterIds),
      newCharacterNotes: input.newCharacterNotes.trim(),
      keyEvents: input.keyEvents.trim(),
      conflict: input.conflict.trim(),
      endingState: input.endingState.trim(),
      nextImpact: input.nextImpact.trim(),
      confirmedVersionId: existing?.confirmedVersionId ?? null,
      status: existing?.status ?? "planning",
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    if (!episode.title) throw new Error("集标题不能为空。");
    if (!Number.isFinite(episode.episodeNumber) || episode.episodeNumber <= 0) throw new Error("集数必须大于 0。");
    const tx = this.db.transaction(() => {
      if (existing) {
        this.db.prepare(`
          UPDATE episodes
          SET episodeNumber = @episodeNumber, title = @title, goal = @goal, previousRecap = @previousRecap,
              participatingCharacterIdsJson = @participatingCharacterIdsJson, newCharacterNotes = @newCharacterNotes,
              keyEvents = @keyEvents, conflict = @conflict, endingState = @endingState, nextImpact = @nextImpact,
              updatedAt = @updatedAt
          WHERE id = @id
        `).run(episode);
      } else {
        this.db.prepare(`
          INSERT INTO episodes
          (id, projectId, episodeNumber, title, goal, previousRecap, participatingCharacterIdsJson, newCharacterNotes, keyEvents, conflict, endingState, nextImpact, confirmedVersionId, status, createdAt, updatedAt)
          VALUES (@id, @projectId, @episodeNumber, @title, @goal, @previousRecap, @participatingCharacterIdsJson, @newCharacterNotes, @keyEvents, @conflict, @endingState, @nextImpact, @confirmedVersionId, @status, @createdAt, @updatedAt)
        `).run(episode);
      }
      this.createEpisodeVersion(episode, input.source ?? "manual", input.changeSummary ?? "保存单集规划。");
      this.insertCollaborationEvent({
        projectId: episode.projectId,
        targetType: "episode",
        targetId: episode.id,
        action: "episodeUpdated",
        summary: input.changeSummary?.trim() || `保存第 ${episode.episodeNumber} 集规划。`,
        metadata: { episodeNumber: episode.episodeNumber }
      });
    });
    tx();
    return episode;
  }

  confirmEpisodeVersion(episodeId: string, versionId: string): Episode {
    const episode = this.getEpisode(episodeId);
    const version = this.db.prepare("SELECT * FROM episode_versions WHERE id = ? AND episodeId = ?").get(versionId, episodeId) as EpisodeVersion | undefined;
    if (!version) throw new Error("单集版本不存在。");
    const updated = { ...episode, confirmedVersionId: version.id, status: "confirmed" as const, updatedAt: now() };
    this.db.prepare("UPDATE episodes SET confirmedVersionId = @confirmedVersionId, status = @status, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: episode.projectId,
      targetType: "episode",
      targetId: episode.id,
      action: "episodeConfirmed",
      summary: `确认第 ${episode.episodeNumber} 集规划 v${version.versionNumber}。`,
      metadata: { versionId }
    });
    return updated;
  }

  getEpisode(id: string): Episode {
    const row = this.db.prepare("SELECT * FROM episodes WHERE id = ?").get(id) as Episode | undefined;
    if (!row) throw new Error("单集规划不存在。");
    return row;
  }

  deleteEpisode(episodeId: string): void {
    const episode = this.getEpisode(episodeId);
    const tx = this.db.transaction(() => {
      this.db.prepare("UPDATE scripts SET episodeId = NULL, updatedAt = ? WHERE episodeId = ?").run(now(), episode.id);
      this.db.prepare("UPDATE storyboard_scenes SET episodeId = NULL, updatedAt = ? WHERE episodeId = ?").run(now(), episode.id);
      this.db.prepare("UPDATE storyboard_scene_versions SET episodeId = NULL WHERE episodeId = ?").run(episode.id);
      this.db.prepare("UPDATE continuity_ledgers SET episodeId = NULL, updatedAt = ? WHERE episodeId = ?").run(now(), episode.id);
      this.db.prepare("UPDATE continuity_ledger_versions SET episodeId = NULL WHERE episodeId = ?").run(episode.id);
      this.db.prepare("DELETE FROM episodes WHERE id = ?").run(episode.id);
      this.insertCollaborationEvent({
        projectId: episode.projectId,
        targetType: "episode",
        targetId: episode.id,
        action: "episodeDeleted",
        summary: `删除第 ${episode.episodeNumber} 集规划：${episode.title}`,
        metadata: { episodeNumber: episode.episodeNumber }
      });
    });
    tx();
  }

  private createEpisodeVersion(episode: Episode, source: EpisodeVersion["source"], changeSummary: string | null): EpisodeVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM episode_versions WHERE episodeId = ?").get(episode.id) as { nextVersion: number };
    const version: EpisodeVersion = {
      id: randomUUID(),
      episodeId: episode.id,
      projectId: episode.projectId,
      versionNumber: row.nextVersion,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      goal: episode.goal,
      previousRecap: episode.previousRecap,
      participatingCharacterIdsJson: episode.participatingCharacterIdsJson,
      newCharacterNotes: episode.newCharacterNotes,
      keyEvents: episode.keyEvents,
      conflict: episode.conflict,
      endingState: episode.endingState,
      nextImpact: episode.nextImpact,
      source,
      changeSummary,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO episode_versions
      (id, episodeId, projectId, versionNumber, episodeNumber, title, goal, previousRecap, participatingCharacterIdsJson, newCharacterNotes, keyEvents, conflict, endingState, nextImpact, source, changeSummary, createdAt)
      VALUES (@id, @episodeId, @projectId, @versionNumber, @episodeNumber, @title, @goal, @previousRecap, @participatingCharacterIdsJson, @newCharacterNotes, @keyEvents, @conflict, @endingState, @nextImpact, @source, @changeSummary, @createdAt)
    `).run(version);
    return version;
  }

  saveContinuityLedger(input: SaveContinuityLedgerInput): ContinuityLedger {
    this.getProject(input.projectId);
    const timestamp = now();
    const existing = input.ledgerId
      ? this.getContinuityLedger(input.ledgerId)
      : undefined;
    const ledger: ContinuityLedger = {
      id: existing?.id ?? randomUUID(),
      projectId: input.projectId,
      episodeId: input.episodeId ?? existing?.episodeId ?? null,
      characterStates: input.characterStates.trim(),
      relationshipStates: input.relationshipStates.trim(),
      propStates: input.propStates.trim(),
      locationStates: input.locationStates.trim(),
      openThreads: input.openThreads.trim(),
      mustContinue: input.mustContinue.trim(),
      confirmedVersionId: existing?.confirmedVersionId ?? null,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp
    };
    const tx = this.db.transaction(() => {
      if (existing) {
        this.db.prepare(`
          UPDATE continuity_ledgers
          SET episodeId = @episodeId, characterStates = @characterStates, relationshipStates = @relationshipStates,
              propStates = @propStates, locationStates = @locationStates, openThreads = @openThreads,
              mustContinue = @mustContinue, updatedAt = @updatedAt
          WHERE id = @id
        `).run(ledger);
      } else {
        this.db.prepare(`
          INSERT INTO continuity_ledgers
          (id, projectId, episodeId, characterStates, relationshipStates, propStates, locationStates, openThreads, mustContinue, confirmedVersionId, createdAt, updatedAt)
          VALUES (@id, @projectId, @episodeId, @characterStates, @relationshipStates, @propStates, @locationStates, @openThreads, @mustContinue, @confirmedVersionId, @createdAt, @updatedAt)
        `).run(ledger);
      }
      this.createContinuityLedgerVersion(ledger, input.source ?? "manual", input.changeSummary ?? "保存连续性账本。");
      this.insertCollaborationEvent({
        projectId: ledger.projectId,
        targetType: "continuity",
        targetId: ledger.id,
        action: "continuityUpdated",
        summary: input.changeSummary?.trim() || "保存连续性账本。",
        metadata: { episodeId: ledger.episodeId }
      });
    });
    tx();
    return ledger;
  }

  confirmContinuityLedgerVersion(ledgerId: string, versionId: string): ContinuityLedger {
    const ledger = this.getContinuityLedger(ledgerId);
    const version = this.db.prepare("SELECT * FROM continuity_ledger_versions WHERE id = ? AND ledgerId = ?").get(versionId, ledgerId) as ContinuityLedgerVersion | undefined;
    if (!version) throw new Error("连续性账本版本不存在。");
    const updated = { ...ledger, confirmedVersionId: version.id, updatedAt: now() };
    this.db.prepare("UPDATE continuity_ledgers SET confirmedVersionId = @confirmedVersionId, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: ledger.projectId,
      targetType: "continuity",
      targetId: ledger.id,
      action: "continuityConfirmed",
      summary: `确认连续性账本 v${version.versionNumber}。`,
      metadata: { versionId }
    });
    return updated;
  }

  private getContinuityLedger(id: string): ContinuityLedger {
    const row = this.db.prepare("SELECT * FROM continuity_ledgers WHERE id = ?").get(id) as ContinuityLedger | undefined;
    if (!row) throw new Error("连续性账本不存在。");
    return row;
  }

  deleteContinuityLedger(ledgerId: string): void {
    const ledger = this.getContinuityLedger(ledgerId);
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM continuity_ledgers WHERE id = ?").run(ledger.id);
      this.insertCollaborationEvent({
        projectId: ledger.projectId,
        targetType: "continuity",
        targetId: ledger.id,
        action: "continuityDeleted",
        summary: "删除连续性账本。",
        metadata: { episodeId: ledger.episodeId }
      });
    });
    tx();
  }

  private createContinuityLedgerVersion(ledger: ContinuityLedger, source: ContinuityLedgerVersion["source"], changeSummary: string | null): ContinuityLedgerVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM continuity_ledger_versions WHERE ledgerId = ?").get(ledger.id) as { nextVersion: number };
    const version: ContinuityLedgerVersion = {
      id: randomUUID(),
      ledgerId: ledger.id,
      projectId: ledger.projectId,
      episodeId: ledger.episodeId,
      versionNumber: row.nextVersion,
      characterStates: ledger.characterStates,
      relationshipStates: ledger.relationshipStates,
      propStates: ledger.propStates,
      locationStates: ledger.locationStates,
      openThreads: ledger.openThreads,
      mustContinue: ledger.mustContinue,
      source,
      changeSummary,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO continuity_ledger_versions
      (id, ledgerId, projectId, episodeId, versionNumber, characterStates, relationshipStates, propStates, locationStates, openThreads, mustContinue, source, changeSummary, createdAt)
      VALUES (@id, @ledgerId, @projectId, @episodeId, @versionNumber, @characterStates, @relationshipStates, @propStates, @locationStates, @openThreads, @mustContinue, @source, @changeSummary, @createdAt)
    `).run(version);
    return version;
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

  createReviewComment(input: CreateReviewCommentInput): ReviewComment {
    this.getProject(input.projectId);
    const body = input.body.trim();
    if (!body) throw new Error("审核评论不能为空。");
    const timestamp = now();
    const comment: ReviewComment = {
      id: randomUUID(),
      projectId: input.projectId,
      targetType: input.targetType,
      targetId: input.targetId,
      body,
      status: "open",
      authorMemberId: input.authorMemberId ?? null,
      locatorJson: input.locator ? JSON.stringify(input.locator) : null,
      resolvedByMemberId: null,
      resolvedAt: null,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO review_comments
      (id, projectId, targetType, targetId, body, status, authorMemberId, locatorJson, resolvedByMemberId, resolvedAt, createdAt, updatedAt)
      VALUES (@id, @projectId, @targetType, @targetId, @body, @status, @authorMemberId, @locatorJson, @resolvedByMemberId, @resolvedAt, @createdAt, @updatedAt)
    `).run(comment);
    this.insertCollaborationEvent({
      projectId: comment.projectId,
      actorMemberId: comment.authorMemberId,
      targetType: "reviewComment",
      targetId: comment.id,
      action: "reviewCommentCreated",
      summary: `创建审核评论：${comment.body.slice(0, 48)}`,
      locator: input.locator ?? null,
      metadata: { targetType: comment.targetType, targetId: comment.targetId }
    });
    return comment;
  }

  resolveReviewComment(commentId: string, memberId: string | null = null): ReviewComment {
    const current = this.getReviewComment(commentId);
    const updated: ReviewComment = {
      ...current,
      status: "resolved",
      resolvedByMemberId: memberId,
      resolvedAt: now(),
      updatedAt: now()
    };
    this.db.prepare(`
      UPDATE review_comments
      SET status = @status, resolvedByMemberId = @resolvedByMemberId, resolvedAt = @resolvedAt, updatedAt = @updatedAt
      WHERE id = @id
    `).run(updated);
    this.insertCollaborationEvent({
      projectId: updated.projectId,
      actorMemberId: memberId,
      targetType: "reviewComment",
      targetId: updated.id,
      action: "reviewCommentResolved",
      summary: `解决审核评论：${updated.body.slice(0, 48)}`,
      statusTransition: { from: current.status, to: updated.status },
      metadata: { targetType: updated.targetType, targetId: updated.targetId }
    });
    return updated;
  }

  locateReviewComment(commentId: string): ReviewComment {
    const comment = this.getReviewComment(commentId);
    this.insertCollaborationEvent({
      projectId: comment.projectId,
      actorMemberId: comment.authorMemberId ?? null,
      targetType: "reviewComment",
      targetId: comment.id,
      action: "reviewCommentLocated",
      summary: `定位审核评论：${comment.body.slice(0, 48)}`,
      locator: comment.locatorJson ? JSON.parse(comment.locatorJson) as Record<string, unknown> : null,
      metadata: { targetType: comment.targetType, targetId: comment.targetId }
    });
    return comment;
  }

  private getReviewComment(id: string): ReviewComment {
    const comment = this.db.prepare("SELECT * FROM review_comments WHERE id = ?").get(id) as ReviewComment | undefined;
    if (!comment) throw new Error("审核评论不存在。");
    return comment;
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

  getAsset(id: string): Asset {
    const asset = this.db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as Asset | undefined;
    if (!asset) throw new Error("素材不存在。");
    return asset;
  }

  deleteAsset(projectId: string, assetId: string): void {
    this.getProject(projectId);
    const asset = this.getAsset(assetId);
    if (asset.projectId !== projectId) throw new Error("素材不属于当前项目。");
    let removedTimelineClips = 0;
    const timelines = this.db.prepare("SELECT * FROM timelines WHERE projectId = ?").all(projectId) as Timeline[];
    const timestamp = now();
    const tx = this.db.transaction(() => {
      for (const timeline of timelines) {
        const tracks = safeJsonArrayValue(timeline.tracksJson);
        let changed = false;
        for (const track of tracks) {
          const before = track.clips.length;
          track.clips = track.clips.filter((clip) => clip.assetId !== asset.id);
          const removed = before - track.clips.length;
          if (removed > 0) {
            removedTimelineClips += removed;
            changed = true;
          }
        }
        if (changed) {
          this.db.prepare("UPDATE timelines SET tracksJson = ?, updatedAt = ? WHERE id = ?").run(JSON.stringify(tracks), timestamp, timeline.id);
        }
      }
      this.db.prepare("UPDATE storyboard_scenes SET assetId = NULL, updatedAt = ? WHERE projectId = ? AND assetId = ?").run(timestamp, projectId, asset.id);
      this.db.prepare("UPDATE video_generation_jobs SET referenceAssetId = NULL, updatedAt = ? WHERE projectId = ? AND referenceAssetId = ?").run(timestamp, projectId, asset.id);
      this.db.prepare("UPDATE video_generation_jobs SET outputAssetId = NULL, updatedAt = ? WHERE projectId = ? AND outputAssetId = ?").run(timestamp, projectId, asset.id);
      this.db.prepare("UPDATE character_profiles SET referenceAssetId = NULL, updatedAt = ? WHERE projectId = ? AND referenceAssetId = ?").run(timestamp, projectId, asset.id);
      this.db.prepare("UPDATE character_versions SET referenceAssetId = NULL WHERE projectId = ? AND referenceAssetId = ?").run(projectId, asset.id);
      this.db.prepare("DELETE FROM assets WHERE id = ?").run(asset.id);
      this.insertCollaborationEvent({
        projectId,
        targetType: "asset",
        targetId: asset.id,
        action: "assetDeleted",
        summary: `删除素材 ${path.basename(asset.filePath)}。`,
        metadata: { type: asset.type, source: asset.source, removedTimelineClips }
      });
    });
    tx();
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

  deleteModel(id: string): void {
    this.getModel(id);
    this.db.prepare("DELETE FROM ai_models WHERE id = ?").run(id);
  }

  updateProviderHealth(id: string, status: "ok" | "failed", message: string) {
    this.db.prepare(`
      UPDATE ai_providers SET lastHealthStatus = ?, lastHealthMessage = ?, lastHealthAt = ?, updatedAt = ? WHERE id = ?
    `).run(status, message, now(), now(), id);
  }

  insertScript(projectId: string, title: string, body: string, providerId: string, modelId: string, episodeId: string | null = null): ScriptDocument {
    const timestamp = now();
    const script: ScriptDocument = {
      id: randomUUID(),
      projectId,
      episodeId,
      title,
      body,
      confirmedVersionId: null,
      status: "draft",
      aiProviderId: providerId,
      aiModelId: modelId,
      createdAt: timestamp,
      updatedAt: timestamp
    };
    this.db.prepare(`
      INSERT INTO scripts (id, projectId, episodeId, title, body, confirmedVersionId, status, aiProviderId, aiModelId, createdAt, updatedAt)
      VALUES (@id, @projectId, @episodeId, @title, @body, @confirmedVersionId, @status, @aiProviderId, @aiModelId, @createdAt, @updatedAt)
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

  previewScriptMerge(input: PreviewScriptMergeInput): ScriptMergePreview {
    const script = this.getScript(input.scriptId);
    const base = this.getScriptVersion(script.id, input.baseVersionId);
    const local = this.getScriptVersion(script.id, input.localVersionId);
    const remote = this.getScriptVersion(script.id, input.remoteVersionId);
    const titleMerge = mergeScalarField("title", base.title, local.title, remote.title);
    const bodyMerge = mergeTextLines(base.body, local.body, remote.body);
    return {
      scriptId: script.id,
      baseVersionId: base.id,
      localVersionId: local.id,
      remoteVersionId: remote.id,
      mergedTitle: titleMerge.value,
      mergedBody: bodyMerge.value,
      hasConflicts: titleMerge.conflicts.length + bodyMerge.conflicts.length > 0,
      conflicts: [...titleMerge.conflicts, ...bodyMerge.conflicts]
    };
  }

  applyScriptMerge(input: ApplyScriptMergeInput): ScriptDocument {
    const preview = this.previewScriptMerge(input);
    const title = input.mergedTitle.trim();
    const body = input.mergedBody.trim();
    if (!title) throw new Error("合并后的脚本标题不能为空。");
    if (!body) throw new Error("合并后的脚本正文不能为空。");
    return this.updateScript({
      scriptId: preview.scriptId,
      title,
      body,
      source: "merge",
      changeSummary: input.changeSummary?.trim() || `合并脚本版本：base=${this.scriptVersionLabel(preview.baseVersionId)}，local=${this.scriptVersionLabel(preview.localVersionId)}，remote=${this.scriptVersionLabel(preview.remoteVersionId)}。`
    });
  }

  confirmScriptVersion(scriptId: string, versionId: string): ScriptDocument {
    const script = this.getScript(scriptId);
    const version = this.db.prepare("SELECT * FROM script_versions WHERE id = ? AND scriptId = ?").get(versionId, scriptId) as ScriptVersion | undefined;
    if (!version) throw new Error("脚本版本不存在。");
    const updated = { ...script, confirmedVersionId: version.id, status: "confirmed" as const, updatedAt: now() };
    this.db.prepare("UPDATE scripts SET confirmedVersionId = @confirmedVersionId, status = @status, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: updated.projectId,
      targetType: "script",
      targetId: updated.id,
      action: "scriptUpdated",
      summary: `确认脚本版本 v${version.versionNumber}。`,
      metadata: { versionId }
    });
    return updated;
  }

  deleteScript(scriptId: string): void {
    const script = this.getScript(scriptId);
    const tx = this.db.transaction(() => {
      this.db.prepare("UPDATE storyboard_scenes SET scriptId = NULL, updatedAt = ? WHERE scriptId = ?").run(now(), script.id);
      this.db.prepare("UPDATE storyboard_scene_versions SET scriptId = NULL WHERE scriptId = ?").run(script.id);
      this.db.prepare("DELETE FROM scripts WHERE id = ?").run(script.id);
      this.insertCollaborationEvent({
        projectId: script.projectId,
        targetType: "script",
        targetId: script.id,
        action: "scriptDeleted",
        summary: `删除脚本：${script.title}`,
        metadata: { episodeId: script.episodeId }
      });
    });
    tx();
  }

  private getScriptVersion(scriptId: string, versionId: string): ScriptVersion {
    const version = this.db.prepare("SELECT * FROM script_versions WHERE id = ? AND scriptId = ?").get(versionId, scriptId) as ScriptVersion | undefined;
    if (!version) throw new Error("脚本版本不存在。");
    return version;
  }

  private scriptVersionLabel(versionId: string) {
    const row = this.db.prepare("SELECT versionNumber FROM script_versions WHERE id = ?").get(versionId) as { versionNumber: number } | undefined;
    return row ? `v${row.versionNumber}` : versionId;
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

  insertScenes(projectId: string, scriptId: string, scenes: Array<{
    sceneNumber: number;
    title: string;
    description: string;
    shotType: string;
    cameraMove: string;
    durationSeconds: number;
    videoPrompt: string;
    audioPrompt: string;
    episodeId?: string | null;
    characterIds?: string[];
    containsFace?: boolean;
    requiresIdentityConsistency?: boolean;
  }>): StoryboardScene[] {
    const timestamp = now();
    const insert = this.db.prepare(`
      INSERT INTO storyboard_scenes
      (id, projectId, scriptId, episodeId, characterIdsJson, characterVersionIdsJson, referenceAssetIdsJson, containsFace, requiresIdentityConsistency, confirmedVersionId, sceneNumber, title, description, shotType, cameraMove, durationSeconds, videoPrompt, audioPrompt, assetId, createdAt, updatedAt)
      VALUES (@id, @projectId, @scriptId, @episodeId, @characterIdsJson, @characterVersionIdsJson, @referenceAssetIdsJson, @containsFace, @requiresIdentityConsistency, @confirmedVersionId, @sceneNumber, @title, @description, @shotType, @cameraMove, @durationSeconds, @videoPrompt, @audioPrompt, @assetId, @createdAt, @updatedAt)
    `);
    const script = this.getScript(scriptId);
    const rows = scenes.map((scene) => {
      const identity = this.resolveSceneIdentity(projectId, scene.characterIds ?? []);
      return {
        ...scene,
        id: randomUUID(),
        projectId,
        scriptId,
        episodeId: scene.episodeId ?? script.episodeId,
        characterIdsJson: JSON.stringify(scene.characterIds ?? []),
        characterVersionIdsJson: JSON.stringify(identity.characterVersionIds),
        referenceAssetIdsJson: JSON.stringify(identity.referenceAssetIds),
        containsFace: scene.containsFace ? 1 : 0,
        requiresIdentityConsistency: scene.requiresIdentityConsistency ? 1 : 0,
        confirmedVersionId: null,
        assetId: null,
        createdAt: timestamp,
        updatedAt: timestamp
      };
    });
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
    const characterIds = input.characterIds ?? parseJsonStringArray(current.characterIdsJson);
    const identity = this.resolveSceneIdentity(current.projectId, characterIds);
    const updated: StoryboardScene = {
      ...current,
      title: input.title.trim(),
      description: input.description.trim(),
      shotType: input.shotType.trim(),
      cameraMove: input.cameraMove.trim(),
      durationSeconds: Number(input.durationSeconds),
      videoPrompt: input.videoPrompt.trim(),
      audioPrompt: input.audioPrompt.trim(),
      characterIdsJson: JSON.stringify(characterIds),
      characterVersionIdsJson: JSON.stringify(identity.characterVersionIds),
      referenceAssetIdsJson: JSON.stringify(identity.referenceAssetIds),
      containsFace: input.containsFace === undefined ? current.containsFace : input.containsFace ? 1 : 0,
      requiresIdentityConsistency: input.requiresIdentityConsistency === undefined ? current.requiresIdentityConsistency : input.requiresIdentityConsistency ? 1 : 0,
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
            characterIdsJson = @characterIdsJson,
            characterVersionIdsJson = @characterVersionIdsJson,
            referenceAssetIdsJson = @referenceAssetIdsJson,
            containsFace = @containsFace,
            requiresIdentityConsistency = @requiresIdentityConsistency,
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

  restoreStoryboardSceneVersion(sceneId: string, versionId: string): StoryboardScene {
    const current = this.getScene(sceneId);
    const version = this.db.prepare("SELECT * FROM storyboard_scene_versions WHERE id = ? AND sceneId = ?").get(versionId, sceneId) as StoryboardSceneVersion | undefined;
    if (!version) throw new Error("分镜版本不存在。");
    const restored: StoryboardScene = {
      ...current,
      scriptId: version.scriptId,
      episodeId: version.episodeId,
      title: version.title,
      description: version.description,
      shotType: version.shotType,
      cameraMove: version.cameraMove,
      durationSeconds: version.durationSeconds,
      videoPrompt: version.videoPrompt,
      audioPrompt: version.audioPrompt,
      characterIdsJson: version.characterIdsJson,
      characterVersionIdsJson: version.characterVersionIdsJson,
      referenceAssetIdsJson: version.referenceAssetIdsJson,
      containsFace: version.containsFace,
      requiresIdentityConsistency: version.requiresIdentityConsistency,
      updatedAt: now()
    };
    const tx = this.db.transaction(() => {
      this.db.prepare(`
        UPDATE storyboard_scenes
        SET scriptId = @scriptId,
            episodeId = @episodeId,
            title = @title,
            description = @description,
            shotType = @shotType,
            cameraMove = @cameraMove,
            durationSeconds = @durationSeconds,
            videoPrompt = @videoPrompt,
            audioPrompt = @audioPrompt,
            characterIdsJson = @characterIdsJson,
            characterVersionIdsJson = @characterVersionIdsJson,
            referenceAssetIdsJson = @referenceAssetIdsJson,
            containsFace = @containsFace,
            requiresIdentityConsistency = @requiresIdentityConsistency,
            updatedAt = @updatedAt
        WHERE id = @id
      `).run(restored);
      this.createStoryboardSceneVersion(restored, "restore", `恢复到 v${version.versionNumber}。`);
      this.insertCollaborationEvent({
        projectId: restored.projectId,
        targetType: "storyboard",
        targetId: restored.id,
        action: "storyboardSceneUpdated",
        summary: `恢复分镜到 v${version.versionNumber}：${restored.title}`,
        metadata: { versionId, scriptId: restored.scriptId, sceneNumber: restored.sceneNumber }
      });
    });
    tx();
    return restored;
  }

  deleteStoryboardScene(sceneId: string): void {
    const scene = this.getScene(sceneId);
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM storyboard_scenes WHERE id = ?").run(scene.id);
      this.insertCollaborationEvent({
        projectId: scene.projectId,
        targetType: "storyboard",
        targetId: scene.id,
        action: "storyboardSceneDeleted",
        summary: `删除分镜：${scene.title}`,
        metadata: { scriptId: scene.scriptId, episodeId: scene.episodeId, sceneNumber: scene.sceneNumber }
      });
    });
    tx();
  }

  private createStoryboardSceneVersion(scene: StoryboardScene, source: StoryboardSceneVersion["source"], changeSummary: string | null): StoryboardSceneVersion {
    const row = this.db.prepare("SELECT COALESCE(MAX(versionNumber), 0) + 1 AS nextVersion FROM storyboard_scene_versions WHERE sceneId = ?").get(scene.id) as { nextVersion: number };
    const version: StoryboardSceneVersion = {
      id: randomUUID(),
      sceneId: scene.id,
      projectId: scene.projectId,
      scriptId: scene.scriptId,
      episodeId: scene.episodeId,
      versionNumber: row.nextVersion,
      title: scene.title,
      description: scene.description,
      shotType: scene.shotType,
      cameraMove: scene.cameraMove,
      durationSeconds: scene.durationSeconds,
      videoPrompt: scene.videoPrompt,
      audioPrompt: scene.audioPrompt,
      characterIdsJson: scene.characterIdsJson,
      characterVersionIdsJson: scene.characterVersionIdsJson,
      referenceAssetIdsJson: scene.referenceAssetIdsJson,
      containsFace: scene.containsFace,
      requiresIdentityConsistency: scene.requiresIdentityConsistency,
      source,
      changeSummary,
      createdAt: now()
    };
    this.db.prepare(`
      INSERT INTO storyboard_scene_versions
      (id, sceneId, projectId, scriptId, episodeId, versionNumber, title, description, shotType, cameraMove, durationSeconds, videoPrompt, audioPrompt, characterIdsJson, characterVersionIdsJson, referenceAssetIdsJson, containsFace, requiresIdentityConsistency, source, changeSummary, createdAt)
      VALUES (@id, @sceneId, @projectId, @scriptId, @episodeId, @versionNumber, @title, @description, @shotType, @cameraMove, @durationSeconds, @videoPrompt, @audioPrompt, @characterIdsJson, @characterVersionIdsJson, @referenceAssetIdsJson, @containsFace, @requiresIdentityConsistency, @source, @changeSummary, @createdAt)
    `).run(version);
    return version;
  }

  private resolveSceneIdentity(projectId: string, characterIds: string[]) {
    const characterVersionIds: string[] = [];
    const referenceAssetIds: string[] = [];
    for (const characterId of characterIds) {
      const character = this.getCharacter(characterId);
      if (character.projectId !== projectId) throw new Error(`角色 ${character.name} 不属于当前项目。`);
      if (character.lockedVersionId) characterVersionIds.push(character.lockedVersionId);
      if (character.referenceAssetId) referenceAssetIds.push(character.referenceAssetId);
    }
    return { characterVersionIds, referenceAssetIds };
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
    const scene = this.getScene(input.sceneId);
    this.validateSceneIdentityForVideo(scene);
    const referenceAssetIds = parseJsonStringArray(scene.referenceAssetIdsJson);
    const characterVersionIds = parseJsonStringArray(scene.characterVersionIdsJson);
    const timestamp = now();
    const job: VideoGenerationJob = {
      id: randomUUID(),
      projectId: input.projectId,
      sceneId: input.sceneId,
      providerId: input.providerId,
      modelId: input.modelId,
      prompt: this.createContinuityVideoPrompt(scene, input.prompt),
      referenceAssetId: referenceAssetIds[0] ?? null,
      referenceAssetIdsJson: JSON.stringify(referenceAssetIds),
      characterVersionIdsJson: JSON.stringify(characterVersionIds),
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
      (id, projectId, sceneId, providerId, modelId, prompt, referenceAssetId, referenceAssetIdsJson, characterVersionIdsJson, durationSeconds, aspectRatio, status, remoteJobId, outputAssetId, errorLog, createdAt, updatedAt)
      VALUES (@id, @projectId, @sceneId, @providerId, @modelId, @prompt, @referenceAssetId, @referenceAssetIdsJson, @characterVersionIdsJson, @durationSeconds, @aspectRatio, @status, @remoteJobId, @outputAssetId, @errorLog, @createdAt, @updatedAt)
    `).run(job);
    return job;
  }

  private createContinuityVideoPrompt(scene: StoryboardScene, rawPrompt: string): string {
    const workspace = this.getProjectWorkspace(scene.projectId);
    const orderedScenes = workspace.scenes;
    const sceneIndex = orderedScenes.findIndex((item) => item.id === scene.id);
    const previousScene = sceneIndex > 0 ? orderedScenes[sceneIndex - 1] : null;
    const nextScene = sceneIndex >= 0 && sceneIndex < orderedScenes.length - 1 ? orderedScenes[sceneIndex + 1] : null;
    const characterIds = parseJsonStringArray(scene.characterIdsJson);
    const characters = workspace.characters
      .filter((character) => characterIds.includes(character.id))
      .map((character) => [
        character.name,
        compactLine(character.appearance || character.identity),
        compactLine(character.wardrobe),
        compactLine(character.positivePrompt)
      ].filter(Boolean).join("，"));
    const bible = workspace.seriesBible;
    const styleRules = [
      compactLine(bible?.visualStyle),
      compactLine(bible?.narrativeTone),
      compactLine(bible?.constraints)
    ].filter(Boolean).join("；");
    const continuityLines = [
      "连续性要求：这是同一条时间线里的单个镜头，必须与相邻镜头保持角色外貌、服装、地点、光线、道具、情绪和运动方向一致。",
      previousScene ? `上一镜头结束状态：${compactLine(previousScene.title)}，${compactLine(previousScene.description)}，景别 ${compactLine(previousScene.shotType)}，运镜 ${compactLine(previousScene.cameraMove)}。` : "上一镜头结束状态：本镜头是当前序列开场，建立稳定的场景、人物和光线基准。",
      `当前镜头目标：${compactLine(scene.title)}，${compactLine(scene.description)}，景别 ${compactLine(scene.shotType)}，运镜 ${compactLine(scene.cameraMove)}，时长约 ${scene.durationSeconds} 秒。`,
      nextScene ? `下一镜头衔接方向：${compactLine(nextScene.title)}，${compactLine(nextScene.description)}，请让当前镜头结尾自然过渡到该动作或视线方向。` : "下一镜头衔接方向：本镜头是当前序列收束，结尾动作和情绪要稳定完整。",
      characters.length > 0 ? `绑定角色：${characters.join("；")}。` : "",
      styleRules ? `统一视觉规则：${styleRules}。` : "",
      "禁止事项：不要突然改变角色身份、服装颜色、发型、地点布局、昼夜状态、镜头比例或整体美术风格；不要加入分镜未要求的新角色和新重大事件。"
    ].filter(Boolean);
    const scenePrompt = compactLine(rawPrompt || scene.videoPrompt || scene.description);
    return [
      scenePrompt,
      "",
      ...continuityLines
    ].join("\n");
  }

  private validateSceneIdentityForVideo(scene: StoryboardScene) {
    if (!scene.containsFace || !scene.requiresIdentityConsistency) return;
    const characterIds = parseJsonStringArray(scene.characterIdsJson);
    if (characterIds.length === 0) throw new Error("含人脸镜头必须绑定角色后才能生成视频。");
    for (const characterId of characterIds) {
      const character = this.getCharacter(characterId);
      if (character.status !== "locked" || !character.lockedVersionId || !character.referenceAssetId) {
        throw new Error(`角色「${character.name}」尚未锁定参考图，不能生成含人脸镜头。`);
      }
    }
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

  confirmVideoCandidate(input: ConfirmVideoCandidateInput): Timeline {
    this.getProject(input.projectId);
    const timeline = this.getTimeline(input.timelineId);
    if (timeline.projectId !== input.projectId) throw new Error("时间线不属于当前项目。");
    const job = this.getVideoJob(input.jobId);
    if (job.projectId !== input.projectId) throw new Error("视频任务不属于当前项目。");
    if (job.status !== "succeeded" || !job.outputAssetId) throw new Error("只能确认已经生成输出素材的视频候选。");
    return this.placeVideoJobOnTimeline(job, timeline);
  }

  placeVideoJobOnPrimaryTimeline(jobId: string): Timeline | null {
    const job = this.getVideoJob(jobId);
    if (job.status !== "succeeded" || !job.outputAssetId) return null;
    const timeline = this.db.prepare("SELECT * FROM timelines WHERE projectId = ? ORDER BY createdAt ASC LIMIT 1").get(job.projectId) as Timeline | undefined;
    if (!timeline) return null;
    return this.placeVideoJobOnTimeline(job, timeline);
  }

  private placeVideoJobOnTimeline(job: VideoGenerationJob, timeline: Timeline): Timeline {
    if (!job.outputAssetId) throw new Error("视频任务缺少输出素材，不能进入时间线。");
    const scene = this.getScene(job.sceneId);
    const tracks = safeJsonArrayValue(timeline.tracksJson);
    const videoTrack = getOrCreateTrack(tracks, "video", "主视频轨");
    const exists = videoTrack.clips.some((clip) => clip.id === job.id || clip.videoJobId === job.id);
    if (!exists) {
      videoTrack.clips.push({
        id: randomUUID(),
        videoJobId: job.id,
        sceneId: scene.id,
        assetId: job.outputAssetId,
        title: scene.title,
        startSeconds: 0,
        durationSeconds: job.durationSeconds
      });
    }
    this.orderGeneratedVideoClips(videoTrack);
    const updated = { ...timeline, tracksJson: JSON.stringify(tracks), updatedAt: now() };
    this.db.prepare("UPDATE timelines SET tracksJson = @tracksJson, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: job.projectId,
      targetType: "timeline",
      targetId: timeline.id,
      action: "timelineUpdated",
      summary: `确认视频候选进入时间线：${scene.title}`,
      metadata: { jobId: job.id, assetId: job.outputAssetId, sceneId: scene.id }
    });
    return updated;
  }

  private orderGeneratedVideoClips(track: TimelineTrack) {
    const generated = track.clips.filter((clip) => clip.videoJobId || clip.sceneId);
    const others = track.clips.filter((clip) => !clip.videoJobId && !clip.sceneId)
      .sort((a, b) => Number(a.startSeconds ?? 0) - Number(b.startSeconds ?? 0));
    generated.sort((a, b) => this.generatedClipSortKey(a).localeCompare(this.generatedClipSortKey(b)));

    let cursor = 0;
    for (const clip of generated) {
      clip.startSeconds = cursor;
      cursor += Number(clip.durationSeconds ?? 0);
    }
    for (const clip of others) {
      clip.startSeconds = Math.max(cursor, Number(clip.startSeconds ?? 0));
      cursor = Number(clip.startSeconds ?? 0) + Number(clip.durationSeconds ?? 0);
    }
    track.clips = [...generated, ...others];
  }

  private generatedClipSortKey(clip: TimelineTrack["clips"][number]) {
    const sceneId = typeof clip.sceneId === "string"
      ? clip.sceneId
      : typeof clip.videoJobId === "string"
        ? ((this.db.prepare("SELECT sceneId FROM video_generation_jobs WHERE id = ?").get(clip.videoJobId) as { sceneId: string } | undefined)?.sceneId ?? "")
        : "";
    if (!sceneId) return "999999999999|9999-99-99T99:99:99.999Z|999999|9999-99-99T99:99:99.999Z";
    const row = this.db.prepare(`
      SELECT
        storyboard_scenes.sceneNumber AS sceneNumber,
        storyboard_scenes.createdAt AS sceneCreatedAt,
        COALESCE(episodes.episodeNumber, 9223372036854775807) AS episodeNumber,
        COALESCE(scripts.createdAt, '9999-99-99T99:99:99.999Z') AS scriptCreatedAt
      FROM storyboard_scenes
      LEFT JOIN episodes ON episodes.id = storyboard_scenes.episodeId
      LEFT JOIN scripts ON scripts.id = storyboard_scenes.scriptId
      WHERE storyboard_scenes.id = ?
    `).get(sceneId) as { episodeNumber: number; scriptCreatedAt: string; sceneNumber: number; sceneCreatedAt: string } | undefined;
    if (!row) return "999999999999|9999-99-99T99:99:99.999Z|999999|9999-99-99T99:99:99.999Z";
    return `${String(row.episodeNumber).padStart(12, "0")}|${row.scriptCreatedAt}|${String(row.sceneNumber).padStart(6, "0")}|${row.sceneCreatedAt}`;
  }

  addAssetToTimeline(input: AddAssetToTimelineInput): Timeline {
    this.getProject(input.projectId);
    const timeline = this.getTimeline(input.timelineId);
    if (timeline.projectId !== input.projectId) throw new Error("时间线不属于当前项目。");
    const asset = this.getAsset(input.assetId);
    if (asset.projectId !== input.projectId) throw new Error("素材不属于当前项目。");
    const trackType = input.trackType ?? trackTypeForAsset(asset);
    const tracks = safeJsonArrayValue(timeline.tracksJson);
    const track = getOrCreateTrack(tracks, trackType, timelineTrackName(trackType));
    const startSeconds = normalizeSeconds(
      input.startSeconds,
      track.clips.reduce((max, clip) => Math.max(max, Number(clip.startSeconds ?? 0) + Number(clip.durationSeconds ?? 0)), 0)
    );
    const durationSeconds = normalizeSeconds(input.durationSeconds, trackType === "subtitle" ? 3 : 5);
    const clip = {
      id: randomUUID(),
      assetId: asset.id,
      title: input.title?.trim() || path.basename(asset.filePath),
      startSeconds,
      durationSeconds,
      inSeconds: 0,
      outSeconds: durationSeconds,
      volume: trackType === "audio" || trackType === "voiceover" ? 1 : undefined,
      transition: ""
    };
    track.clips.push(clip);
    track.clips.sort((a, b) => Number(a.startSeconds ?? 0) - Number(b.startSeconds ?? 0));
    const updated = { ...timeline, tracksJson: JSON.stringify(tracks), updatedAt: now() };
    this.db.prepare("UPDATE timelines SET tracksJson = @tracksJson, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: input.projectId,
      targetType: "timeline",
      targetId: timeline.id,
      action: "timelineUpdated",
      summary: `素材加入${timelineTrackName(trackType)}：${clip.title}`,
      metadata: { assetId: asset.id, clipId: clip.id, trackType }
    });
    return updated;
  }

  updateTimelineClip(input: UpdateTimelineClipInput): Timeline {
    this.getProject(input.projectId);
    const timeline = this.getTimeline(input.timelineId);
    if (timeline.projectId !== input.projectId) throw new Error("时间线不属于当前项目。");
    const tracks = safeJsonArrayValue(timeline.tracksJson);
    const clip = tracks.flatMap((track) => track.clips).find((item) => item.id === input.clipId);
    if (!clip) throw new Error("时间线片段不存在。");
    if (input.title !== undefined) clip.title = input.title?.trim() || clip.title;
    if (input.startSeconds !== undefined) clip.startSeconds = normalizeSeconds(input.startSeconds, Number(clip.startSeconds ?? 0));
    if (input.durationSeconds !== undefined) clip.durationSeconds = Math.max(0.1, normalizeSeconds(input.durationSeconds, Number(clip.durationSeconds ?? 1)));
    if (input.inSeconds !== undefined) clip.inSeconds = normalizeSeconds(input.inSeconds, Number(clip.inSeconds ?? 0));
    if (input.outSeconds !== undefined) clip.outSeconds = Math.max(Number(clip.inSeconds ?? 0), normalizeSeconds(input.outSeconds, Number(clip.outSeconds ?? clip.durationSeconds ?? 1)));
    if (input.volume !== undefined) clip.volume = Math.min(2, normalizeSeconds(input.volume, Number(clip.volume ?? 1)));
    if (input.transition !== undefined) clip.transition = input.transition?.trim() ?? "";
    for (const track of tracks) {
      track.clips.sort((a, b) => Number(a.startSeconds ?? 0) - Number(b.startSeconds ?? 0));
    }
    const updated = { ...timeline, tracksJson: JSON.stringify(tracks), updatedAt: now() };
    this.db.prepare("UPDATE timelines SET tracksJson = @tracksJson, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: input.projectId,
      targetType: "timeline",
      targetId: timeline.id,
      action: "timelineUpdated",
      summary: `更新时间线片段：${clip.title ?? input.clipId}`,
      metadata: { clipId: input.clipId }
    });
    return updated;
  }

  removeTimelineClip(input: RemoveTimelineClipInput): Timeline {
    this.getProject(input.projectId);
    const timeline = this.getTimeline(input.timelineId);
    if (timeline.projectId !== input.projectId) throw new Error("时间线不属于当前项目。");
    const tracks = safeJsonArrayValue(timeline.tracksJson);
    let removed: TimelineTrack["clips"][number] | null = null;
    for (const track of tracks) {
      const index = track.clips.findIndex((clip) => clip.id === input.clipId);
      if (index >= 0) {
        removed = track.clips.splice(index, 1)[0];
        break;
      }
    }
    if (!removed) throw new Error("时间线片段不存在。");
    const updated = { ...timeline, tracksJson: JSON.stringify(tracks), updatedAt: now() };
    this.db.prepare("UPDATE timelines SET tracksJson = @tracksJson, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: input.projectId,
      targetType: "timeline",
      targetId: timeline.id,
      action: "timelineUpdated",
      summary: `删除时间线片段：${removed.title ?? input.clipId}`,
      metadata: { clipId: input.clipId, assetId: removed.assetId }
    });
    return updated;
  }

  restoreTimelineTracks(input: RestoreTimelineTracksInput): Timeline {
    this.getProject(input.projectId);
    const timeline = this.getTimeline(input.timelineId);
    if (timeline.projectId !== input.projectId) throw new Error("时间线不属于当前项目。");
    const tracks = safeJsonArrayValue(input.tracksJson);
    const updated = { ...timeline, tracksJson: JSON.stringify(tracks), updatedAt: now() };
    this.db.prepare("UPDATE timelines SET tracksJson = @tracksJson, updatedAt = @updatedAt WHERE id = @id").run(updated);
    this.insertCollaborationEvent({
      projectId: input.projectId,
      targetType: "timeline",
      targetId: timeline.id,
      action: "timelineUpdated",
      summary: input.summary?.trim() || "恢复时间线轨道快照。",
      metadata: { source: "history" }
    });
    return updated;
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
