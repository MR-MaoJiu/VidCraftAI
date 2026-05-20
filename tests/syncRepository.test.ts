import Database from "better-sqlite3";
import { access, mkdtemp, rm } from "node:fs/promises";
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

  it("保存同步配置和协作者时只写入本地协作数据", () => {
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

  it("项目置顶后会优先出现在项目列表顶部", () => {
    const first = repo.createProject({
      name: "first-project",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const second = repo.createProject({
      name: "second-project",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });

    const pinned = repo.setProjectPinned(first.id, true);
    const projects = repo.getProjects();

    expect(pinned.pinnedAt).toBeTruthy();
    expect(projects[0].id).toBe(first.id);
    expect(projects.map((project) => project.id)).toContain(second.id);
  });

  it("删除项目记录时保留本地项目目录", async () => {
    const project = repo.createProject({
      name: "keep-files-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });

    repo.deleteProject({ projectId: project.id });

    expect(repo.getProjects()).toHaveLength(0);
    await expect(access(project.rootPath)).resolves.toBeUndefined();
  });

  it("删除并清空文件时会移除本地项目目录", async () => {
    const project = repo.createProject({
      name: "delete-files-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });

    repo.deleteProject({ projectId: project.id, deleteFiles: true });

    expect(repo.getProjects()).toHaveLength(0);
    await expect(access(project.rootPath)).rejects.toThrow();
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

  it("脚本版本支持三方合并预览并应用为 merge 版本", () => {
    const project = repo.createProject({
      name: "script-merge-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const script = repo.insertScript(project.id, "标题", "A\nB\nC", "provider-1", "model-1");
    repo.updateScript({ scriptId: script.id, title: "本地标题", body: "A\nB local\nC", changeSummary: "本地修改。" });
    const localVersion = repo.getProjectWorkspace(project.id).scriptVersions[0];
    const baseVersion = repo.getProjectWorkspace(project.id).scriptVersions.find((version) => version.versionNumber === 1)!;
    repo.restoreScriptVersion(script.id, baseVersion.id);
    repo.updateScript({ scriptId: script.id, title: "远端标题", body: "A\nB remote\nC", changeSummary: "远端修改。" });
    const remoteVersion = repo.getProjectWorkspace(project.id).scriptVersions[0];

    const preview = repo.previewScriptMerge({
      scriptId: script.id,
      baseVersionId: baseVersion.id,
      localVersionId: localVersion.id,
      remoteVersionId: remoteVersion.id
    });

    expect(preview.hasConflicts).toBe(true);
    expect(preview.mergedBody).toContain("<<<<<<< LOCAL");

    repo.applyScriptMerge({
      scriptId: script.id,
      baseVersionId: baseVersion.id,
      localVersionId: localVersion.id,
      remoteVersionId: remoteVersion.id,
      mergedTitle: "合并标题",
      mergedBody: "A\nB merged\nC",
      changeSummary: "处理冲突后合并。"
    });
    const afterMerge = repo.getProjectWorkspace(project.id);

    expect(afterMerge.scripts[0].body).toBe("A\nB merged\nC");
    expect(afterMerge.scriptVersions[0].source).toBe("merge");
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

  it("分镜版本可以恢复且会追加 restore 版本", () => {
    const project = repo.createProject({
      name: "storyboard-restore-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const script = repo.insertScript(project.id, "脚本", "正文", "provider-1", "model-1");
    const [scene] = repo.insertScenes(project.id, script.id, [{
      sceneNumber: 1,
      title: "初版",
      description: "人物进入画面。",
      shotType: "中景",
      cameraMove: "推镜",
      durationSeconds: 5,
      videoPrompt: "opening",
      audioPrompt: ""
    }]);
    repo.updateStoryboardScene({
      sceneId: scene.id,
      title: "修改版",
      description: "人物快速进入画面。",
      shotType: "近景",
      cameraMove: "快速推镜",
      durationSeconds: 4,
      videoPrompt: "fast opening",
      audioPrompt: ""
    });
    const firstVersion = repo.getProjectWorkspace(project.id).sceneVersions.find((version) => version.sceneId === scene.id && version.versionNumber === 1)!;

    const restored = repo.restoreStoryboardSceneVersion(scene.id, firstVersion.id);
    const versions = repo.getProjectWorkspace(project.id).sceneVersions.filter((version) => version.sceneId === scene.id);

    expect(restored.title).toBe("初版");
    expect(versions[0].source).toBe("restore");
    expect(versions).toHaveLength(3);
  });

  it("审核评论可以创建、定位和解决并写入协作事件", () => {
    const project = repo.createProject({
      name: "review-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const timeline = db.prepare("SELECT id FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    const comment = repo.createReviewComment({
      projectId: project.id,
      targetType: "timeline",
      targetId: timeline.id,
      body: "这里节奏需要收紧。",
      locator: { time: 12 }
    });
    repo.locateReviewComment(comment.id);
    const resolved = repo.resolveReviewComment(comment.id);
    const actions = repo.getProjectWorkspace(project.id).collaborationEvents.map((event) => event.action);

    expect(comment.status).toBe("open");
    expect(comment.locatorJson).toContain("12");
    expect(resolved.status).toBe("resolved");
    expect(actions).toEqual(expect.arrayContaining(["reviewCommentCreated", "reviewCommentLocated", "reviewCommentResolved"]));
  });

  it("角色参考图锁定后会写入角色版本并允许含人脸镜头创建视频任务", () => {
    const project = repo.createProject({
      name: "character-lock-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const asset = repo.insertAsset({
      projectId: project.id,
      type: "image",
      source: "local",
      filePath: path.join(tempDir, "face.png"),
      hash: "hash-face",
      metadataJson: "{}",
      license: "角色参考图"
    });
    const character = repo.saveCharacter({
      projectId: project.id,
      name: "林夏",
      roleType: "lead",
      age: "24",
      gender: "女",
      identity: "调查记者",
      personality: "冷静",
      speakingStyle: "短句",
      behaviorNotes: "",
      goals: "查明真相",
      appearance: "短发",
      wardrobe: "蓝色夹克",
      relationships: "",
      positivePrompt: "short black hair",
      negativePrompt: ""
    });
    const withReference = repo.setCharacterReferenceAsset(character.id, asset.id);
    const locked = repo.lockCharacter(withReference.id);
    const script = repo.insertScript(project.id, "脚本", "正文", "provider-1", "model-1");
    const [scene] = repo.insertScenes(project.id, script.id, [{
      sceneNumber: 1,
      title: "正脸",
      description: "林夏看向镜头。",
      shotType: "近景",
      cameraMove: "固定",
      durationSeconds: 5,
      videoPrompt: "locked face shot",
      audioPrompt: "",
      characterIds: [locked.id],
      containsFace: true,
      requiresIdentityConsistency: true
    }]);
    const job = repo.createVideoJob({
      projectId: project.id,
      sceneId: scene.id,
      providerId: "provider-1",
      modelId: "video-model",
      prompt: scene.videoPrompt,
      durationSeconds: scene.durationSeconds,
      aspectRatio: project.aspectRatio
    });

    expect(locked.status).toBe("locked");
    expect(job.referenceAssetId).toBe(asset.id);
    expect(JSON.parse(job.characterVersionIdsJson)).toContain(locked.lockedVersionId);
  });

  it("未锁定角色不能创建需要人脸一致性的镜头视频任务", () => {
    const project = repo.createProject({
      name: "character-block-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const character = repo.saveCharacter({
      projectId: project.id,
      name: "陈默",
      roleType: "supporting",
      age: "",
      gender: "",
      identity: "线人",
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
    const script = repo.insertScript(project.id, "脚本", "正文", "provider-1", "model-1");
    const [scene] = repo.insertScenes(project.id, script.id, [{
      sceneNumber: 1,
      title: "正脸",
      description: "陈默出现。",
      shotType: "近景",
      cameraMove: "固定",
      durationSeconds: 5,
      videoPrompt: "face shot",
      audioPrompt: "",
      characterIds: [character.id],
      containsFace: true,
      requiresIdentityConsistency: true
    }]);

    expect(() => repo.createVideoJob({
      projectId: project.id,
      sceneId: scene.id,
      providerId: "provider-1",
      modelId: "video-model",
      prompt: scene.videoPrompt,
      durationSeconds: scene.durationSeconds,
      aspectRatio: project.aspectRatio
    })).toThrow("尚未锁定参考图");
  });

  it("成功视频候选有输出素材后可以确认进入时间线", () => {
    const project = repo.createProject({
      name: "timeline-candidate-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    const script = repo.insertScript(project.id, "脚本", "正文", "provider-1", "model-1");
    const [scene] = repo.insertScenes(project.id, script.id, [{
      sceneNumber: 1,
      title: "开场",
      description: "城市夜景。",
      shotType: "远景",
      cameraMove: "横移",
      durationSeconds: 5,
      videoPrompt: "city night",
      audioPrompt: ""
    }]);
    const asset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "ai",
      filePath: path.join(tempDir, "clip.mp4"),
      hash: "hash-video",
      metadataJson: "{}",
      license: "AI 生成视频"
    });
    const job = repo.updateVideoJob({
      ...repo.createVideoJob({
        projectId: project.id,
        sceneId: scene.id,
        providerId: "provider-1",
        modelId: "video-model",
        prompt: scene.videoPrompt,
        durationSeconds: scene.durationSeconds,
        aspectRatio: project.aspectRatio
      }),
      status: "succeeded",
      outputAssetId: asset.id
    });

    const updatedTimeline = repo.confirmVideoCandidate({
      projectId: project.id,
      jobId: job.id,
      timelineId: timeline.id
    });
    const tracks = JSON.parse(updatedTimeline.tracksJson) as Array<{ clips: Array<{ videoJobId: string; assetId: string }> }>;

    expect(tracks[0].clips[0].videoJobId).toBe(job.id);
    expect(tracks[0].clips[0].assetId).toBe(asset.id);
  });

  it("根据分镜创建视频任务时会补充相邻镜头连续性上下文", () => {
    const project = repo.createProject({
      name: "video-continuity-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    repo.saveSeriesBible({
      projectId: project.id,
      title: "连续性测试",
      logline: "同一场戏连续推进。",
      genre: "短剧",
      worldRules: "",
      visualStyle: "冷色夜景，手持纪实质感",
      narrativeTone: "紧张克制",
      constraints: "角色服装和室内灯光不能跳变"
    });
    const script = repo.insertScript(project.id, "脚本", "正文", "provider-1", "model-1");
    const [, middle] = repo.insertScenes(project.id, script.id, [{
      sceneNumber: 1,
      title: "推门进入",
      description: "林夏推开仓库铁门，冷光从门缝切入。",
      shotType: "中景",
      cameraMove: "缓慢推进",
      durationSeconds: 5,
      videoPrompt: "first shot",
      audioPrompt: ""
    }, {
      sceneNumber: 2,
      title: "查看证据",
      description: "林夏蹲下查看地上的旧照片。",
      shotType: "近景",
      cameraMove: "轻微下摇",
      durationSeconds: 6,
      videoPrompt: "middle shot",
      audioPrompt: ""
    }, {
      sceneNumber: 3,
      title: "抬头警觉",
      description: "林夏听见脚步声后抬头看向走廊。",
      shotType: "特写",
      cameraMove: "固定",
      durationSeconds: 4,
      videoPrompt: "next shot",
      audioPrompt: ""
    }]);

    const job = repo.createVideoJob({
      projectId: project.id,
      sceneId: middle.id,
      providerId: "provider-1",
      modelId: "video-model",
      prompt: middle.videoPrompt,
      durationSeconds: middle.durationSeconds,
      aspectRatio: project.aspectRatio
    });

    expect(job.prompt).toContain("middle shot");
    expect(job.prompt).toContain("上一镜头结束状态：推门进入");
    expect(job.prompt).toContain("当前镜头目标：查看证据");
    expect(job.prompt).toContain("下一镜头衔接方向：抬头警觉");
    expect(job.prompt).toContain("统一视觉规则：冷色夜景，手持纪实质感");
    expect(job.prompt).toContain("不要突然改变角色身份、服装颜色、发型、地点布局");
  });

  it("生成视频会按集数、脚本和分镜顺序自动插入主时间线", () => {
    const project = repo.createProject({
      name: "ordered-video-timeline-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const episodeTwo = repo.saveEpisode({
      projectId: project.id,
      episodeNumber: 2,
      title: "第二集",
      goal: "",
      previousRecap: "",
      participatingCharacterIds: [],
      newCharacterNotes: "",
      keyEvents: "",
      conflict: "",
      endingState: "",
      nextImpact: ""
    });
    const episodeOne = repo.saveEpisode({
      projectId: project.id,
      episodeNumber: 1,
      title: "第一集",
      goal: "",
      previousRecap: "",
      participatingCharacterIds: [],
      newCharacterNotes: "",
      keyEvents: "",
      conflict: "",
      endingState: "",
      nextImpact: ""
    });
    const scriptTwo = repo.insertScript(project.id, "第二集脚本", "正文", "provider-1", "model-1", episodeTwo.id);
    const scriptOne = repo.insertScript(project.id, "第一集脚本", "正文", "provider-1", "model-1", episodeOne.id);
    const [sceneTwoOne] = repo.insertScenes(project.id, scriptTwo.id, [{
      sceneNumber: 1,
      title: "第二集第一镜",
      description: "后续剧情。",
      shotType: "中景",
      cameraMove: "固定",
      durationSeconds: 7,
      videoPrompt: "episode two scene one",
      audioPrompt: ""
    }]);
    const [sceneOneOne, sceneOneTwo] = repo.insertScenes(project.id, scriptOne.id, [{
      sceneNumber: 1,
      title: "第一集第一镜",
      description: "开场。",
      shotType: "远景",
      cameraMove: "推进",
      durationSeconds: 5,
      videoPrompt: "episode one scene one",
      audioPrompt: ""
    }, {
      sceneNumber: 2,
      title: "第一集第二镜",
      description: "承接。",
      shotType: "近景",
      cameraMove: "横移",
      durationSeconds: 6,
      videoPrompt: "episode one scene two",
      audioPrompt: ""
    }]);

    const createSucceededJob = (sceneId: string, fileName: string) => {
      const asset = repo.insertAsset({
        projectId: project.id,
        type: "video",
        source: "ai",
        filePath: path.join(tempDir, fileName),
        hash: `hash-${fileName}`,
        metadataJson: "{}",
        license: "AI 生成视频"
      });
      return repo.updateVideoJob({
        ...repo.createVideoJob({
          projectId: project.id,
          sceneId,
          providerId: "provider-1",
          modelId: "video-model",
          prompt: fileName,
          durationSeconds: sceneId === sceneTwoOne.id ? 7 : sceneId === sceneOneTwo.id ? 6 : 5,
          aspectRatio: project.aspectRatio
        }),
        status: "succeeded",
        outputAssetId: asset.id
      });
    };

    const jobTwoOne = createSucceededJob(sceneTwoOne.id, "episode-2-scene-1.mp4");
    const jobOneTwo = createSucceededJob(sceneOneTwo.id, "episode-1-scene-2.mp4");
    const jobOneOne = createSucceededJob(sceneOneOne.id, "episode-1-scene-1.mp4");

    repo.placeVideoJobOnPrimaryTimeline(jobTwoOne.id);
    repo.placeVideoJobOnPrimaryTimeline(jobOneTwo.id);
    const updatedTimeline = repo.placeVideoJobOnPrimaryTimeline(jobOneOne.id);
    const tracks = JSON.parse(updatedTimeline?.tracksJson ?? "[]") as Array<{ clips: Array<{ videoJobId: string; title: string; startSeconds: number; durationSeconds: number }> }>;

    expect(tracks[0].clips.map((clip) => clip.videoJobId)).toEqual([jobOneOne.id, jobOneTwo.id, jobTwoOne.id]);
    expect(tracks[0].clips.map((clip) => clip.title)).toEqual(["第一集第一镜", "第一集第二镜", "第二集第一镜"]);
    expect(tracks[0].clips.map((clip) => clip.startSeconds)).toEqual([0, 5, 11]);
  });

  it("素材可以加入时间线并支持裁切排序和删除", () => {
    const project = repo.createProject({
      name: "timeline-edit-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    const asset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: path.join(tempDir, "local-clip.mp4"),
      hash: "hash-local-video",
      metadataJson: "{}",
      license: null
    });

    const withClip = repo.addAssetToTimeline({
      projectId: project.id,
      timelineId: timeline.id,
      assetId: asset.id,
      startSeconds: 12,
      durationSeconds: 4
    });
    const addedTracks = JSON.parse(withClip.tracksJson) as Array<{ clips: Array<{ id: string; assetId: string; startSeconds: number; durationSeconds: number }> }>;
    const clipId = addedTracks[0].clips[0].id;

    const edited = repo.updateTimelineClip({
      projectId: project.id,
      timelineId: timeline.id,
      clipId,
      startSeconds: 2,
      durationSeconds: 3,
      inSeconds: 1,
      outSeconds: 4,
      transition: "fade"
    });
    const editedTracks = JSON.parse(edited.tracksJson) as Array<{ clips: Array<{ id: string; startSeconds: number; durationSeconds: number; inSeconds: number; outSeconds: number; transition: string }> }>;

    expect(editedTracks[0].clips[0]).toMatchObject({ startSeconds: 2, durationSeconds: 3, inSeconds: 1, outSeconds: 4, transition: "fade" });

    const removed = repo.removeTimelineClip({ projectId: project.id, timelineId: timeline.id, clipId });
    const removedTracks = JSON.parse(removed.tracksJson) as Array<{ clips: unknown[] }>;
    const actions = repo.getProjectWorkspace(project.id).collaborationEvents.map((event) => event.action);

    expect(removedTracks[0].clips).toHaveLength(0);
    expect(actions.filter((action) => action === "timelineUpdated")).toHaveLength(3);
  });

  it("时间线轨道快照可以恢复用于撤销和恢复", () => {
    const project = repo.createProject({
      name: "timeline-history-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    const asset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: path.join(tempDir, "history-clip.mp4"),
      hash: "hash-history-video",
      metadataJson: "{}",
      license: null
    });
    const withClip = repo.addAssetToTimeline({
      projectId: project.id,
      timelineId: timeline.id,
      assetId: asset.id,
      startSeconds: 3,
      durationSeconds: 4
    });
    const snapshot = withClip.tracksJson;
    const addedTracks = JSON.parse(snapshot) as Array<{ clips: Array<{ id: string }> }>;
    const clipId = addedTracks[0].clips[0].id;

    repo.removeTimelineClip({ projectId: project.id, timelineId: timeline.id, clipId });
    const restored = repo.restoreTimelineTracks({
      projectId: project.id,
      timelineId: timeline.id,
      tracksJson: snapshot,
      summary: "撤销删除片段。"
    });
    const restoredTracks = JSON.parse(restored.tracksJson) as Array<{ clips: Array<{ id: string; assetId: string; startSeconds: number }> }>;

    expect(restoredTracks[0].clips).toHaveLength(1);
    expect(restoredTracks[0].clips[0]).toMatchObject({ id: clipId, assetId: asset.id, startSeconds: 3 });
  });

  it("删除素材时会移除素材库记录并清理时间线引用", () => {
    const project = repo.createProject({
      name: "asset-delete-demo",
      rootPath: tempDir,
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "web"
    });
    const timeline = db.prepare("SELECT * FROM timelines WHERE projectId = ?").get(project.id) as { id: string };
    const asset = repo.insertAsset({
      projectId: project.id,
      type: "video",
      source: "local",
      filePath: path.join(tempDir, "delete-me.mp4"),
      hash: "hash-delete-me",
      metadataJson: "{}",
      license: null
    });
    const withClip = repo.addAssetToTimeline({
      projectId: project.id,
      timelineId: timeline.id,
      assetId: asset.id,
      startSeconds: 0,
      durationSeconds: 5
    });
    const beforeTracks = JSON.parse(withClip.tracksJson) as Array<{ clips: Array<{ assetId: string }> }>;
    expect(beforeTracks[0].clips[0].assetId).toBe(asset.id);

    repo.deleteAsset(project.id, asset.id);
    const workspace = repo.getProjectWorkspace(project.id);
    const updatedTimeline = workspace.timelines.find((item) => item.id === timeline.id);
    const afterTracks = JSON.parse(updatedTimeline?.tracksJson ?? "[]") as Array<{ clips: unknown[] }>;

    expect(workspace.assets).toHaveLength(0);
    expect(afterTracks[0].clips).toHaveLength(0);
    expect(workspace.collaborationEvents.map((event) => event.action)).toContain("assetDeleted");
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
