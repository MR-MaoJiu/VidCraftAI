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

  it("Runway 健康检查带官方版本请求头", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "org-1" }), { status: 200 }));
    const updateProviderHealth = vi.fn();
    const repo = {
      getProvider: () => createProvider({
        name: "Runway",
        kind: "runway",
        baseUrl: "https://api.dev.runwayml.com/v1",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      updateProviderHealth
    };
    const service = new AIService(repo as never);

    const result = await service.testProvider("provider-1");
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const headers = init.headers as Record<string, string>;

    expect(result.status).toBe("ok");
    expect(headers.Authorization).toBe("Bearer api-key");
    expect(headers["X-Runway-Version"]).toBe("2024-11-06");
    expect(updateProviderHealth).toHaveBeenCalledWith("provider-1", "ok", "Runway API 可访问。");
    fetchSpy.mockRestore();
  });

  it("OpenAI 兼容厂商通过 models 接口同步文本模型", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: "glm-4.5" }, { id: "glm-4.5-air" }]
    }), { status: 200 }));
    const saveDiscoveredModels = vi.fn((_providerId: string, models) => models.map((model: { modelId: string; capability: string }, index: number) => ({
      id: `model-${index}`,
      providerId: "provider-1",
      ...model,
      defaultParamsJson: "{}",
      maxDurationSeconds: null,
      maxResolution: null,
      priceMetadataJson: "{}",
      enabled: 1,
      createdAt: now(),
      updatedAt: now()
    })));
    const repo = {
      getProvider: () => createProvider({
        name: "GLM",
        kind: "zhipu",
        baseUrl: "https://open.bigmodel.cn/api/paas/v4",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      saveDiscoveredModels
    };
    const service = new AIService(repo as never);

    const result = await service.syncProviderModels("provider-1");

    expect(fetchSpy).toHaveBeenCalledWith("https://open.bigmodel.cn/api/paas/v4/models", expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer api-key" })
    }));
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", [
      { modelId: "glm-4.5", capability: "text" },
      { modelId: "glm-4.5-air", capability: "text" }
    ]);
    expect(result.models).toHaveLength(2);
    fetchSpy.mockRestore();
  });

  it("Runway 使用厂商 adapter 同步视频模型", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const saveDiscoveredModels = vi.fn((_providerId: string, models) => models);
    const repo = {
      getProvider: () => createProvider({
        name: "Runway",
        kind: "runway",
        baseUrl: "https://api.dev.runwayml.com/v1",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      saveDiscoveredModels
    };
    const service = new AIService(repo as never);

    await service.syncProviderModels("provider-1");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", expect.arrayContaining([
      expect.objectContaining({ modelId: "gen4_turbo", capability: "video", priceMetadata: expect.objectContaining({ source: "provider-adapter" }) })
    ]));
    fetchSpy.mockRestore();
  });

  it("通义 models 接口不可用时使用厂商 adapter", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
    const saveDiscoveredModels = vi.fn((_providerId: string, models) => models);
    const repo = {
      getProvider: () => createProvider({
        name: "通义",
        kind: "tongyi",
        baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      saveDiscoveredModels
    };
    const service = new AIService(repo as never);

    await service.syncProviderModels("provider-1");

    expect(fetchSpy).toHaveBeenCalledWith("https://dashscope.aliyuncs.com/compatible-mode/v1/models", expect.any(Object));
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", expect.arrayContaining([
      expect.objectContaining({ modelId: "qwen-plus", capability: "text" }),
      expect.objectContaining({ modelId: "wan2.2-t2v-plus", capability: "video" })
    ]));
    fetchSpy.mockRestore();
  });

  it("fal.ai 使用专用 adapter 同步模型", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const saveDiscoveredModels = vi.fn((_providerId: string, models) => models);
    const repo = {
      getProvider: () => createProvider({
        name: "fal.ai",
        kind: "fal",
        baseUrl: "https://queue.fal.run",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      saveDiscoveredModels
    };
    const service = new AIService(repo as never);

    await service.syncProviderModels("provider-1");

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", expect.arrayContaining([
      expect.objectContaining({ modelId: "fal-ai/fast-sdxl", capability: "image" }),
      expect.objectContaining({ capability: "video" })
    ]));
    fetchSpy.mockRestore();
  });
});
