import Database from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Repository } from "../electron/repository";

let tempDir: string;
let db: Database.Database;
let repo: Repository;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "vidcraft-sync-"));
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  createBaseSchema(db);
  repo = new Repository(db);
});

afterEach(async () => {
  db.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe("云同步与多人协作仓储", () => {
  it("创建项目后默认不伪造云同步配置", () => {
    const project = repo.createProject({
      name: "sync-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const workspace = repo.getProjectWorkspace(project.id);

    expect(workspace.syncConfig).toBeNull();
    expect(workspace.collaborators).toHaveLength(0);
    expect(workspace.collaborationEvents).toHaveLength(0);
  });

  it("保存同步配置和协作者时只写入真实本地协作数据", () => {
    const project = repo.createProject({
      name: "team-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });

    const config = repo.saveProjectSyncConfig({
      projectId: project.id,
      endpointUrl: "https://sync.example.test/projects",
      enabled: true
    });
    const member = repo.addCollaborationMember({
      projectId: project.id,
      displayName: "审核同事",
      email: "reviewer@example.test",
      role: "reviewer"
    });
    const workspace = repo.getProjectWorkspace(project.id);

    expect(config.lastSyncStatus).toBe("idle");
    expect(member.status).toBe("active");
    expect(workspace.syncConfig?.endpointUrl).toBe("https://sync.example.test/projects");
    expect(workspace.collaborators).toHaveLength(1);
    expect(workspace.comments).toHaveLength(0);
    expect(workspace.collaborationEvents.map((event) => event.action).sort()).toEqual(["memberAdded", "syncConfigured"]);
  });

  it("导入已有项目目录时补齐工作区并登记导入事件", () => {
    const project = repo.importProject({
      rootPath: path.join(tempDir, "existing-project"),
      aspectRatio: "9:16",
      frameRate: 24,
      targetPlatform: "抖音"
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id);
    const workspace = repo.getProjectWorkspace(project.id);

    expect(project.name).toBe("existing-project");
    expect(project.aspectRatio).toBe("9:16");
    expect(project.frameRate).toBe(24);
    expect(timeline).toBeTruthy();
    expect(workspace.assets).toHaveLength(0);
    expect(workspace.collaborationEvents.map((event) => event.action)).toContain("projectImported");
  });

  it("旧审核评论表会补齐后续流转兼容字段", () => {
    const columns = new Set((db.prepare("PRAGMA table_info(review_comments)").all() as Array<{ name: string }>).map((column) => column.name));

    expect(columns.has("authorMemberId")).toBe(true);
    expect(columns.has("locatorJson")).toBe(true);
    expect(columns.has("resolvedByMemberId")).toBe(true);
    expect(columns.has("resolvedAt")).toBe(true);
  });

  it("脚本生成、手动修改和恢复都会创建版本记录", () => {
    const project = repo.createProject({
      name: "script-version-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });

    const script = repo.insertScript(project.id, "初版脚本", "# 初版\n- 开场", "provider-1", "model-1");
    const edited = repo.updateScript({
      scriptId: script.id,
      title: "修改后脚本",
      body: "# 修改后\n- 开场更紧凑",
      changeSummary: "手动压缩开场。"
    });
    const workspaceAfterEdit = repo.getProjectWorkspace(project.id);
    const firstVersion = workspaceAfterEdit.scriptVersions.find((version) => version.versionNumber === 1);

    repo.restoreScriptVersion(edited.id, firstVersion!.id);
    const workspaceAfterRestore = repo.getProjectWorkspace(project.id);

    expect(workspaceAfterEdit.scriptVersions.map((version) => version.source).sort()).toEqual(["generated", "manual"]);
    expect(workspaceAfterRestore.scripts[0].title).toBe("初版脚本");
    expect(workspaceAfterRestore.scriptVersions).toHaveLength(3);
    expect(workspaceAfterRestore.scriptVersions[0].source).toBe("restore");
  });

  it("分镜生成和手动修改都会创建版本记录", () => {
    const project = repo.createProject({
      name: "storyboard-version-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const script = repo.insertScript(project.id, "脚本", "正文", "provider-1", "model-1");
    const [scene] = repo.insertScenes(project.id, script.id, [{
      sceneNumber: 1,
      title: "开场",
      description: "人物进入画面。",
      shotType: "中景",
      cameraMove: "推镜",
      durationSeconds: 5,
      videoPrompt: "cinematic opening",
      audioPrompt: "ambient sound"
    }]);

    repo.updateStoryboardScene({
      sceneId: scene.id,
      title: "开场强化",
      description: "人物快速进入画面。",
      shotType: "近景",
      cameraMove: "快速推镜",
      durationSeconds: 4,
      videoPrompt: "fast cinematic opening",
      audioPrompt: "strong hit"
    });
    const workspace = repo.getProjectWorkspace(project.id);

    expect(workspace.sceneVersions.map((version) => version.source).sort()).toEqual(["generated", "manual"]);
    expect(workspace.scenes[0].title).toBe("开场强化");
    expect(workspace.collaborationEvents.map((event) => event.action)).toContain("storyboardSceneUpdated");
  });
});

function createBaseSchema(database: Database.Database) {
  database.exec(`
    CREATE TABLE projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      rootPath TEXT NOT NULL,
      aspectRatio TEXT NOT NULL,
      frameRate INTEGER NOT NULL,
      targetPlatform TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE production_briefs (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      topic TEXT NOT NULL,
      audience TEXT NOT NULL,
      durationSeconds INTEGER NOT NULL,
      platform TEXT NOT NULL,
      style TEXT NOT NULL,
      constraints TEXT NOT NULL,
      resultJson TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE scripts (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      aiProviderId TEXT,
      aiModelId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE storyboard_scenes (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      scriptId TEXT REFERENCES scripts(id) ON DELETE SET NULL,
      sceneNumber INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      shotType TEXT NOT NULL,
      cameraMove TEXT NOT NULL,
      durationSeconds INTEGER NOT NULL,
      videoPrompt TEXT NOT NULL,
      audioPrompt TEXT NOT NULL,
      assetId TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE assets (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      source TEXT NOT NULL,
      filePath TEXT NOT NULL,
      hash TEXT NOT NULL,
      metadataJson TEXT NOT NULL,
      license TEXT,
      createdAt TEXT NOT NULL
    );

    CREATE TABLE video_generation_jobs (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      sceneId TEXT NOT NULL REFERENCES storyboard_scenes(id) ON DELETE CASCADE,
      providerId TEXT NOT NULL,
      modelId TEXT NOT NULL,
      prompt TEXT NOT NULL,
      referenceAssetId TEXT,
      durationSeconds INTEGER NOT NULL,
      aspectRatio TEXT NOT NULL,
      status TEXT NOT NULL,
      remoteJobId TEXT,
      outputAssetId TEXT,
      errorLog TEXT,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE timelines (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      tracksJson TEXT NOT NULL,
      renderConfigJson TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );

    CREATE TABLE review_comments (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      targetType TEXT NOT NULL,
      targetId TEXT NOT NULL,
      body TEXT NOT NULL,
      status TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
  `);
}
