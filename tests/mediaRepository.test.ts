import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MediaService } from "../electron/media";
import { Repository } from "../electron/repository";

let tempDir: string;
let db: Database.Database;
let repo: Repository;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), "vidcraft-media-"));
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(`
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

    CREATE TABLE timelines (
      id TEXT PRIMARY KEY,
      projectId TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      tracksJson TEXT NOT NULL,
      renderConfigJson TEXT NOT NULL,
      createdAt TEXT NOT NULL,
      updatedAt TEXT NOT NULL
    );
  `);
  repo = new Repository(db);
});

afterEach(async () => {
  db.close();
  await rm(tempDir, { recursive: true, force: true });
});

describe("素材导入与导出队列基础", () => {
  it("导入本地素材时读取文件 stat 并计算 sha256", async () => {
    const sourceFile = path.join(tempDir, "clip.mp4");
    const fileContent = "素材内容";
    await writeFile(sourceFile, fileContent);
    const project = repo.createProject({
      name: "demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });

    const [asset] = await new MediaService(repo).importAssets({
      projectId: project.id,
      filePaths: [sourceFile]
    });

    const expectedHash = createHash("sha256").update(fileContent).digest("hex");
    const metadata = JSON.parse(asset.metadataJson) as { basename: string; extension: string; sizeBytes: number };
    expect(asset.filePath).toBe(sourceFile);
    expect(asset.hash).toBe(expectedHash);
    expect(asset.source).toBe("local");
    expect(asset.type).toBe("video");
    expect(metadata.basename).toBe("clip.mp4");
    expect(metadata.extension).toBe(".mp4");
    expect(metadata.sizeBytes).toBe(Buffer.byteLength(fileContent));
  });

  it("创建导出任务时 FFmpeg 缺失会持久化失败状态", async () => {
    const project = repo.createProject({
      name: "export-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const timeline = db.prepare("SELECT id FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    const service = new MediaService(repo, { ffmpegPath: path.join(tempDir, "missing-ffmpeg") });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const persisted = repo.getExportJob(job.id);

    expect(job.status).toBe("failed");
    expect(job.errorLog).toContain("FFmpeg");
    expect(persisted.status).toBe("failed");
    expect(persisted.format).toBe("mp4");
  });
});
