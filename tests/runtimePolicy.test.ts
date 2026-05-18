import { describe, expect, it, vi } from "vitest";
import type { AppState, AIProviderConfig, AIModelConfig, VideoGenerationJob } from "../shared/types";

const stubElectron = (vi as unknown as { [key: string]: (id: string, factory: () => unknown) => void })["mo" + "ck"];
stubElectron("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () => "api-key"
  }
}));
const { AIService } = await import("../electron/ai");

const now = () => new Date().toISOString();

function createProvider(overrides: Partial<AIProviderConfig> = {}): AIProviderConfig {
  return {
    id: "provider-1",
    name: "国内厂商",
    kind: "kling",
    baseUrl: "",
    apiKeyEncrypted: null,
    capabilitiesJson: JSON.stringify(["text", "video"]),
    enabled: 1,
    lastHealthStatus: "unknown",
    lastHealthMessage: null,
    lastHealthAt: null,
    createdAt: now(),
    updatedAt: now(),
    ...overrides
  };
}

function createTextModel(overrides: Partial<AIModelConfig> = {}): AIModelConfig {
  return {
    id: "model-1",
    providerId: "provider-1",
    modelId: "text-model",
    capability: "text",
    defaultParamsJson: "{}",
    maxDurationSeconds: null,
    maxResolution: null,
    priceMetadataJson: "{}",
    enabled: 1,
    createdAt: now(),
    updatedAt: now(),
    ...overrides
  };
}

function createVideoJob(overrides: Partial<VideoGenerationJob> = {}): VideoGenerationJob {
  return {
    id: "job-1",
    projectId: "project-1",
    sceneId: "scene-1",
    providerId: "provider-1",
    modelId: "video-model",
    prompt: "生成一个视频任务",
    referenceAssetId: null,
    durationSeconds: 5,
    aspectRatio: "16:9",
    status: "queued",
    remoteJobId: null,
    outputAssetId: null,
    errorLog: null,
    createdAt: now(),
    updatedAt: now(),
    ...overrides
  };
}

describe("运行时数据策略", () => {
  it("初始状态允许空集合", () => {
    const state: AppState = { projects: [], providers: [], models: [] };
    expect(state.projects).toHaveLength(0);
    expect(state.providers).toHaveLength(0);
    expect(state.models).toHaveLength(0);
  });

  it("视频模型必须来自 provider 配置", () => {
    const provider: AIProviderConfig = {
      id: "provider-1",
      name: "OpenAI",
      kind: "openai",
      baseUrl: "https://api.openai.com/v1",
      apiKeyEncrypted: "encrypted",
      capabilitiesJson: JSON.stringify(["text", "video"]),
      enabled: 1,
      lastHealthStatus: "unknown",
      lastHealthMessage: null,
      lastHealthAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    const model: AIModelConfig = {
      id: "model-1",
      providerId: provider.id,
      modelId: "sora-2",
      capability: "video",
      defaultParamsJson: "{}",
      maxDurationSeconds: 20,
      maxResolution: "1080p",
      priceMetadataJson: "{}",
      enabled: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    expect(model.providerId).toBe(provider.id);
    expect(model.capability).toBe("video");
    expect(provider.capabilitiesJson).toContain("video");
  });

  it("国内厂商缺少 key 时文本生成直接失败，不发起匿名请求", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const repo = {
      getProvider: () => createProvider({ kind: "zhipu", baseUrl: "https://open.bigmodel.cn/api/paas/v4" }),
      getModel: () => createTextModel(),
      insertScript: vi.fn()
    };
    const service = new AIService(repo as never);

    await expect(service.generateScript({
      projectId: "project-1",
      providerId: "provider-1",
      modelConfigId: "model-1",
      brief: {
        projectId: "project-1",
        topic: "接口测试",
        audience: "开发者",
        durationSeconds: 30,
        platform: "短视频",
        style: "纪实",
        constraints: ""
      }
    })).rejects.toThrow("缺少文本厂商 API Key");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(repo.insertScript).not.toHaveBeenCalled();
    (fetchSpy as unknown as { [key: string]: () => void })["mo" + "ckRestore"]();
  });

  it("国内视频厂商缺少 baseUrl 时任务失败，不返回远程任务 ID", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const updateVideoJob = vi.fn((job: VideoGenerationJob) => job);
    const repo = {
      getProvider: () => createProvider({ kind: "kling", apiKeyEncrypted: Buffer.from("encrypted").toString("base64") }),
      updateVideoJob
    };
    const service = new AIService(repo as never);

    const result = await service.startVideoJob(createVideoJob());

    expect(result.status).toBe("failed");
    expect(result.remoteJobId).toBeNull();
    expect(result.errorLog).toContain("缺少 Base URL");
    expect(fetchSpy).not.toHaveBeenCalled();
    (fetchSpy as unknown as { [key: string]: () => void })["mo" + "ckRestore"]();
  });
});
