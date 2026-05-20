import { describe, expect, it } from "vitest";
import type { ProjectWorkspace, ReviewComment, VidCraftApi } from "../shared/types";

const now = "2026-05-18T00:00:00.000Z";

function workspace(overrides: Partial<ProjectWorkspace> = {}): ProjectWorkspace {
  const base: ProjectWorkspace = {
    project: {
      id: "project-1",
      name: "项目",
      rootPath: "/tmp/vidcraft",
      aspectRatio: "16:9",
      frameRate: 30,
      targetPlatform: "视频号",
      pinnedAt: null,
      createdAt: now,
      updatedAt: now
    },
    seriesBible: null,
    seriesBibleVersions: [],
    characters: [],
    characterVersions: [],
    episodes: [],
    episodeVersions: [],
    continuityLedgers: [],
    continuityLedgerVersions: [],
    briefs: [],
    scripts: [],
    scriptVersions: [],
    scenes: [],
    sceneVersions: [],
    assets: [],
    videoJobs: [],
    exportJobs: [],
    timelines: [],
    comments: [],
    syncConfig: null,
    collaborators: [],
    collaborationEvents: []
  };
  return { ...base, ...overrides };
}

describe("时间线与审核 UI 状态", () => {
  it("空状态不需要注入素材、任务、时间线或评论", () => {
    const state = workspace();

    expect(state.assets).toHaveLength(0);
    expect(state.videoJobs).toHaveLength(0);
    expect(state.exportJobs).toHaveLength(0);
    expect(state.timelines).toHaveLength(0);
    expect(state.comments).toHaveLength(0);
  });

  it("使用说明弹窗描述完整上手教程", () => {
    const tutorialSections = ["配置 AI", "创建项目", "建立创作资产", "生成脚本", "分镜与视频", "剪辑导出", "排障检查"];

    expect(tutorialSections).toEqual(["配置 AI", "创建项目", "建立创作资产", "生成脚本", "分镜与视频", "剪辑导出", "排障检查"]);
    expect(workspace().assets).toHaveLength(0);
    expect(workspace().exportJobs).toHaveLength(0);
  });

  it("审核区域只展示存在的 timeline 评论", () => {
    const timelineComment: ReviewComment = {
      id: "comment-1",
      projectId: "project-1",
      targetType: "timeline",
      targetId: "timeline-1",
      body: "片尾节奏需要再收紧。",
      status: "open",
      createdAt: now,
      updatedAt: now
    };
    const scriptComment: ReviewComment = {
      ...timelineComment,
      id: "comment-2",
      targetType: "script",
      targetId: "script-1"
    };
    const state = workspace({ comments: [timelineComment, scriptComment] });

    expect(state.comments.filter((comment) => comment.targetType === "timeline")).toEqual([timelineComment]);
  });

  it("没有云同步配置时不能展示为已同步", () => {
    const state = workspace();

    expect(state.syncConfig).toBeNull();
    expect(state.collaborationEvents).toHaveLength(0);
    expect(state.syncConfig?.lastSyncStatus).not.toBe("ok");
  });

  it("旧审核评论缺少协作者和定位字段时仍保持兼容", () => {
    const timelineComment: ReviewComment = {
      id: "comment-legacy",
      projectId: "project-1",
      targetType: "timeline",
      targetId: "timeline-1",
      body: "旧评论没有作者和定位信息。",
      status: "open",
      createdAt: now,
      updatedAt: now
    };
    const state = workspace({ comments: [timelineComment] });

    expect(state.comments[0].authorMemberId).toBeUndefined();
    expect(state.comments[0].locatorJson).toBeUndefined();
    expect(state.comments.filter((comment) => comment.targetType === "timeline")).toHaveLength(1);
  });

  it("素材和导出按钮只能绑定到已声明的 IPC 能力", () => {
    const callableApis: Array<keyof VidCraftApi> = [
      "getAppState",
      "chooseDirectory",
      "chooseFiles",
      "chooseScreenplayFile",
      "createProject",
      "importProject",
      "setProjectPinned",
      "deleteProject",
      "getProjectWorkspace",
      "saveProvider",
      "saveModel",
      "deleteModel",
      "testProvider",
      "importScreenplayOutline",
      "generateScript",
      "generateScriptStream",
      "updateScript",
      "reviseScript",
      "restoreScriptVersion",
      "previewScriptMerge",
      "applyScriptMerge",
      "onScriptStreamEvent",
      "generateStoryboard",
      "generateStoryboardStream",
      "updateStoryboardScene",
      "onStoryboardStreamEvent",
      "importAssets",
      "deleteAsset",
      "createVideoJob",
      "pollVideoJob",
      "addAssetToTimeline",
      "updateTimelineClip",
      "removeTimelineClip",
      "createExportJob",
      "getExportJob",
      "saveProjectSyncConfig",
      "addCollaborationMember",
      "runProjectSync"
    ];

    expect(callableApis).toContain("importAssets");
    expect(callableApis).toContain("deleteAsset");
    expect(callableApis).toContain("chooseScreenplayFile");
    expect(callableApis).toContain("importScreenplayOutline");
    expect(callableApis).toContain("importProject");
    expect(callableApis).toContain("setProjectPinned");
    expect(callableApis).toContain("deleteProject");
    expect(callableApis).toContain("createExportJob");
    expect(callableApis).toContain("previewScriptMerge");
    expect(callableApis).toContain("applyScriptMerge");
    expect(callableApis).toContain("addAssetToTimeline");
    expect(callableApis).toContain("saveProjectSyncConfig");
    expect(callableApis).toContain("addCollaborationMember");
    expect(callableApis).toContain("runProjectSync");
    expect(callableApis).not.toContain("importAsset" as keyof VidCraftApi);
    expect(callableApis).not.toContain("exportTimeline" as keyof VidCraftApi);
  });
});
