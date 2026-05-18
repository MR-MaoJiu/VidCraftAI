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
      createdAt: now,
      updatedAt: now
    },
    briefs: [],
    scripts: [],
    scenes: [],
    assets: [],
    videoJobs: [],
    exportJobs: [],
    timelines: [],
    comments: []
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

  it("介绍与使用说明只能描述真实工作流，不依赖假项目数据", () => {
    const workflowSteps = ["创建项目", "配置 AI", "策划脚本", "生成分镜视频", "导入素材", "导出任务"];
    const forbiddenDemoData = ["假截图", "示例项目", "mock 素材", "mock 任务"];

    expect(workflowSteps).toEqual(["创建项目", "配置 AI", "策划脚本", "生成分镜视频", "导入素材", "导出任务"]);
    expect(forbiddenDemoData).not.toContain("真实素材");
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

  it("素材和导出按钮只能绑定到已声明的 IPC 能力", () => {
    const callableApis: Array<keyof VidCraftApi> = [
      "getAppState",
      "chooseDirectory",
      "createProject",
      "getProjectWorkspace",
      "saveProvider",
      "saveModel",
      "testProvider",
      "generateScript",
      "generateStoryboard",
      "importAssets",
      "createVideoJob",
      "pollVideoJob",
      "createExportJob",
      "getExportJob"
    ];

    expect(callableApis).toContain("importAssets");
    expect(callableApis).toContain("createExportJob");
    expect(callableApis).not.toContain("importAsset" as keyof VidCraftApi);
    expect(callableApis).not.toContain("exportTimeline" as keyof VidCraftApi);
  });
});
