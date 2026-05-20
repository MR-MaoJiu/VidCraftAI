import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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

  it("上传角色参考图时会复制到项目角色素材目录并沿用角色命名", async () => {
    const sourceFile = path.join(tempDir, "local-reference.png");
    const fileContent = "角色参考图内容";
    await writeFile(sourceFile, fileContent);
    const project = repo.createProject({
      name: "character-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const character = repo.saveCharacter({
      projectId: project.id,
      name: "林夏",
      roleType: "lead",
      age: "",
      gender: "",
      identity: "",
      personality: "",
      speakingStyle: "",
      behaviorNotes: "",
      goals: "",
      appearance: "",
      wardrobe: "",
      relationships: "",
      positivePrompt: "",
      negativePrompt: ""
    });

    const [asset] = await new MediaService(repo).importAssets({
      projectId: project.id,
      filePaths: [sourceFile],
      type: "image",
      license: "角色参考图",
      characterId: character.id
    });

    const expectedHash = createHash("sha256").update(fileContent).digest("hex");
    const metadata = JSON.parse(asset.metadataJson) as { assetRole: string; linkedCharacterId: string; originalBasename: string };
    expect(asset.filePath).not.toBe(sourceFile);
    expect(asset.filePath).toContain(path.join("assets", "characters", "林夏-"));
    expect(asset.filePath.endsWith(".png")).toBe(true);
    expect(await readFile(asset.filePath, "utf8")).toBe(fileContent);
    expect(asset.hash).toBe(expectedHash);
    expect(asset.source).toBe("local");
    expect(metadata.assetRole).toBe("character_reference");
    expect(metadata.linkedCharacterId).toBe(character.id);
    expect(metadata.originalBasename).toBe("local-reference.png");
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

  it("创建导出任务时会按时间线视频轨调用 FFmpeg concat 输出", async () => {
    const project = repo.createProject({
      name: "render-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const ffmpegPath = path.join(tempDir, "ffmpeg-test");
    const argsLogPath = path.join(tempDir, "ffmpeg-args.txt");
    await writeFile(ffmpegPath, `#!/bin/sh\nprintf "%s\\n" "$@" > "${argsLogPath}"\nexit 0\n`);
    await chmod(ffmpegPath, 0o755);
    const clipPath = path.join(tempDir, "render-source.mp4");
    await writeFile(clipPath, "video");
    const asset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: clipPath,
      hash: "hash",
      metadataJson: "{}",
      license: null
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    db.prepare("UPDATE timelines SET tracksJson = ? WHERE id = ?").run(JSON.stringify([{ type: "video", clips: [{ assetId: asset.id, startSeconds: 0, durationSeconds: 5, inSeconds: 1, outSeconds: 4 }] }]), timeline.id);
    const service = new MediaService(repo, { ffmpegPath });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const args = await readFile(argsLogPath, "utf8");

    expect(job.status).toBe("succeeded");
    expect(args).toContain("concat");
    expect(args).toContain("final.mp4");
    const concatListPath = args.split(/\r?\n/).find((line) => line.includes(".vidcraft-concat"));
    expect(concatListPath).toBeTruthy();
    const concatList = await readFile(concatListPath!, "utf8");
    expect(concatList).toContain("inpoint 1");
    expect(concatList).toContain("outpoint 4");
  });

  it("时间线包含音频轨时会走 FFmpeg filter_complex 多轨渲染", async () => {
    const project = repo.createProject({
      name: "multitrack-render-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const ffmpegPath = path.join(tempDir, "ffmpeg-multitrack-test");
    const argsLogPath = path.join(tempDir, "ffmpeg-multitrack-args.txt");
    await writeFile(ffmpegPath, `#!/bin/sh\nprintf "%s\\n" "$@" > "${argsLogPath}"\nexit 0\n`);
    await chmod(ffmpegPath, 0o755);
    const videoPath = path.join(tempDir, "render-source.mp4");
    const audioPath = path.join(tempDir, "music.wav");
    await writeFile(videoPath, "video");
    await writeFile(audioPath, "audio");
    const videoAsset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: videoPath,
      hash: "hash-video",
      metadataJson: "{}",
      license: null
    });
    const audioAsset = repo.insertAsset({
      projectId: project.id,
      type: "audio",
      source: "local",
      filePath: audioPath,
      hash: "hash-audio",
      metadataJson: "{}",
      license: null
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    db.prepare("UPDATE timelines SET tracksJson = ? WHERE id = ?").run(JSON.stringify([
      { type: "video", clips: [{ assetId: videoAsset.id, startSeconds: 0, durationSeconds: 5, inSeconds: 0, outSeconds: 5 }] },
      { type: "audio", clips: [{ assetId: audioAsset.id, startSeconds: 1, durationSeconds: 4, inSeconds: 0, outSeconds: 4, volume: 0.5 }] }
    ]), timeline.id);
    const service = new MediaService(repo, { ffmpegPath });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const args = await readFile(argsLogPath, "utf8");

    expect(job.status).toBe("succeeded");
    expect(args).toContain("filter_complex");
    expect(args).toContain("amix");
    expect(args).toContain("libx264");
    expect(args).toContain("aac");
  });

  it("时间线视频片段设置转场时会生成 FFmpeg xfade 滤镜", async () => {
    const project = repo.createProject({
      name: "transition-render-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const ffmpegPath = path.join(tempDir, "ffmpeg-transition-test");
    const argsLogPath = path.join(tempDir, "ffmpeg-transition-args.txt");
    await writeFile(ffmpegPath, `#!/bin/sh\nprintf "%s\\n" "$@" > "${argsLogPath}"\nexit 0\n`);
    await chmod(ffmpegPath, 0o755);
    const firstPath = path.join(tempDir, "first.mp4");
    const secondPath = path.join(tempDir, "second.mp4");
    await writeFile(firstPath, "video-1");
    await writeFile(secondPath, "video-2");
    const firstAsset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: firstPath,
      hash: "hash-first",
      metadataJson: "{}",
      license: null
    });
    const secondAsset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: secondPath,
      hash: "hash-second",
      metadataJson: "{}",
      license: null
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    db.prepare("UPDATE timelines SET tracksJson = ? WHERE id = ?").run(JSON.stringify([
      { type: "video", clips: [
        { assetId: firstAsset.id, startSeconds: 0, durationSeconds: 5, inSeconds: 0, outSeconds: 5 },
        { assetId: secondAsset.id, startSeconds: 5, durationSeconds: 5, inSeconds: 0, outSeconds: 5, transition: "wipeleft" }
      ] }
    ]), timeline.id);
    const service = new MediaService(repo, { ffmpegPath });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const args = await readFile(argsLogPath, "utf8");

    expect(job.status).toBe("succeeded");
    expect(args).toContain("filter_complex");
    expect(args).toContain("xfade=transition=wipeleft");
  });

  it("时间线前一个片段设置转场时也会在边界生成 FFmpeg xfade 滤镜", async () => {
    const project = repo.createProject({
      name: "outgoing-transition-render-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const ffmpegPath = path.join(tempDir, "ffmpeg-outgoing-transition-test");
    const argsLogPath = path.join(tempDir, "ffmpeg-outgoing-transition-args.txt");
    await writeFile(ffmpegPath, `#!/bin/sh\nprintf "%s\\n" "$@" > "${argsLogPath}"\nexit 0\n`);
    await chmod(ffmpegPath, 0o755);
    const firstPath = path.join(tempDir, "first.mp4");
    const secondPath = path.join(tempDir, "second.mp4");
    await writeFile(firstPath, "video-1");
    await writeFile(secondPath, "video-2");
    const firstAsset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: firstPath,
      hash: "hash-first",
      metadataJson: "{}",
      license: null
    });
    const secondAsset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: secondPath,
      hash: "hash-second",
      metadataJson: "{}",
      license: null
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    db.prepare("UPDATE timelines SET tracksJson = ? WHERE id = ?").run(JSON.stringify([
      { type: "video", clips: [
        { assetId: firstAsset.id, startSeconds: 0, durationSeconds: 5, inSeconds: 0, outSeconds: 5, transition: "smoothleft" },
        { assetId: secondAsset.id, startSeconds: 5, durationSeconds: 5, inSeconds: 0, outSeconds: 5 }
      ] }
    ]), timeline.id);
    const service = new MediaService(repo, { ffmpegPath });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const args = await readFile(argsLogPath, "utf8");

    expect(job.status).toBe("succeeded");
    expect(args).toContain("xfade=transition=smoothleft");
  });

  it("时间线混合硬切和转场时只在设置转场的边界生成 xfade", async () => {
    const project = repo.createProject({
      name: "mixed-transition-render-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const ffmpegPath = path.join(tempDir, "ffmpeg-mixed-transition-test");
    const argsLogPath = path.join(tempDir, "ffmpeg-mixed-transition-args.txt");
    await writeFile(ffmpegPath, `#!/bin/sh\nprintf "%s\\n" "$@" > "${argsLogPath}"\nexit 0\n`);
    await chmod(ffmpegPath, 0o755);
    const assetIds = [];
    for (let index = 1; index <= 3; index += 1) {
      const filePath = path.join(tempDir, `mixed-${index}.mp4`);
      await writeFile(filePath, `video-${index}`);
      assetIds.push(repo.insertAsset({
        projectId: project.id,
        type: "video",
        source: "local",
        filePath,
        hash: `hash-${index}`,
        metadataJson: "{}",
        license: null
      }).id);
    }
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    db.prepare("UPDATE timelines SET tracksJson = ? WHERE id = ?").run(JSON.stringify([
      { type: "video", clips: [
        { assetId: assetIds[0], startSeconds: 0, durationSeconds: 5, inSeconds: 0, outSeconds: 5 },
        { assetId: assetIds[1], startSeconds: 5, durationSeconds: 5, inSeconds: 0, outSeconds: 5, transition: "wipeleft" },
        { assetId: assetIds[2], startSeconds: 10, durationSeconds: 5, inSeconds: 0, outSeconds: 5 }
      ] }
    ]), timeline.id);
    const service = new MediaService(repo, { ffmpegPath });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const args = await readFile(argsLogPath, "utf8");

    expect(job.status).toBe("succeeded");
    expect(args).toContain("xfade=transition=wipeleft");
    expect(args).not.toContain("xfade=transition=fade");
    expect(args).toContain("concat=n=2:v=1:a=0");
  });

  it("时间线图片片段设置转场时会生成可导出的 FFmpeg xfade 滤镜", async () => {
    const project = repo.createProject({
      name: "image-transition-render-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const ffmpegPath = path.join(tempDir, "ffmpeg-image-transition-test");
    const argsLogPath = path.join(tempDir, "ffmpeg-image-transition-args.txt");
    await writeFile(ffmpegPath, `#!/bin/sh\nprintf "%s\\n" "$@" > "${argsLogPath}"\nexit 0\n`);
    await chmod(ffmpegPath, 0o755);
    const firstPath = path.join(tempDir, "first.mp4");
    const secondPath = path.join(tempDir, "second.png");
    await writeFile(firstPath, "video-1");
    await writeFile(secondPath, "image-2");
    const firstAsset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: firstPath,
      hash: "hash-first",
      metadataJson: "{}",
      license: null
    });
    const secondAsset = repo.insertAsset({
      projectId: project.id,
      type: "image",
      source: "local",
      filePath: secondPath,
      hash: "hash-second",
      metadataJson: "{}",
      license: null
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    db.prepare("UPDATE timelines SET tracksJson = ? WHERE id = ?").run(JSON.stringify([
      { type: "video", clips: [
        { assetId: firstAsset.id, startSeconds: 0, durationSeconds: 5, inSeconds: 0, outSeconds: 5 },
        { assetId: secondAsset.id, startSeconds: 5, durationSeconds: 3, inSeconds: 0, outSeconds: 3, transition: "fade" }
      ] }
    ]), timeline.id);
    const service = new MediaService(repo, { ffmpegPath });

    const job = await service.createExportJob({
      projectId: project.id,
      timelineId: timeline.id,
      outputPath: path.join(project.rootPath, "exports", "final.mp4")
    });
    const args = await readFile(argsLogPath, "utf8");

    expect(job.status).toBe("succeeded");
    expect(args).toContain("-loop");
    expect(args).toContain("scale=1280:720");
    expect(args).toContain("xfade=transition=fade");
  });
});
