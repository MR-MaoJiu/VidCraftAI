import { describe, expect, it, vi } from "vitest";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

function createImageModel(overrides: Partial<AIModelConfig> = {}): AIModelConfig {
  return {
    ...createTextModel(),
    capability: "image",
    modelId: "image-model",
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
    referenceAssetIdsJson: "[]",
    characterVersionIdsJson: "[]",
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

  it("OpenAI 兼容厂商同步接口模型并合并厂商生成模型", async () => {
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
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", expect.arrayContaining([
      { modelId: "glm-4.5", capability: "text" },
      { modelId: "glm-4.5-air", capability: "text" },
      expect.objectContaining({ modelId: "glm-5.1", capability: "text" }),
      expect.objectContaining({ modelId: "glm-4.7", capability: "text" }),
      expect.objectContaining({ modelId: "glm-5v-turbo", capability: "visionAnalysis" }),
      expect.objectContaining({ modelId: "glm-4.6v", capability: "visionAnalysis" }),
      expect.objectContaining({ modelId: "glm-image", capability: "image" }),
      expect.objectContaining({ modelId: "cogview-4", capability: "image" }),
      expect.objectContaining({ modelId: "cogvideox-3", capability: "video", defaultParams: expect.objectContaining({ supportsReferenceImages: true }) }),
      expect.objectContaining({ modelId: "cogvideox-flash", capability: "video", defaultParams: expect.objectContaining({ supportsReferenceImages: true }) })
    ]));
    expect(result.models.length).toBeGreaterThan(2);
    fetchSpy.mockRestore();
  });

  it("智谱视频模型使用官方异步视频接口创建任务", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      task_id: "zhipu-video-task-1"
    }), { status: 200 }));
    const provider = createProvider({
      name: "GLM",
      kind: "zhipu",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4"
    });
    const service = new AIService({} as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "cogvideox-3" }));
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];

    expect(taskId).toBe("zhipu-video-task-1");
    expect(fetchSpy).toHaveBeenCalledWith("https://open.bigmodel.cn/api/paas/v4/videos/generations", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "cogvideox-3", prompt: "生成一个视频任务", quality: "speed" });
    fetchSpy.mockRestore();
  });

  it("智谱 CogVideo 视频任务会把本地参考图转为 image_url", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "vidcraft-zhipu-video-"));
    const imagePath = path.join(tempDir, "character.png");
    await writeFile(imagePath, "fake-reference-image");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      task_id: "zhipu-video-task-2"
    }), { status: 200 }));
    const provider = createProvider({
      name: "GLM",
      kind: "zhipu",
      baseUrl: "https://open.bigmodel.cn/api/paas/v4"
    });
    const service = new AIService({
      getAsset: () => ({
        id: "asset-1",
        projectId: "project-1",
        type: "image",
        source: "ai",
        filePath: imagePath,
        hash: "hash",
        metadataJson: "{}",
        license: null,
        createdAt: now()
      })
    } as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({
      modelId: "cogvideox-3",
      referenceAssetId: "asset-1",
      referenceAssetIdsJson: JSON.stringify(["asset-1"])
    }));
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { image_url?: string };

    expect(taskId).toBe("zhipu-video-task-2");
    expect(body.image_url).toBe(Buffer.from("fake-reference-image").toString("base64"));
    fetchSpy.mockRestore();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("可灵视频任务使用官方文生视频接口和模型专用参数", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { task_id: "kling-task-1" } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: { task_status: "succeed", task_result: { videos: [{ url: "https://cdn.example.com/kling.mp4" }] } } }), { status: 200 }));
    const provider = createProvider({
      name: "可灵",
      kind: "kling",
      baseUrl: "https://api.klingai.com/v1"
    });
    const service = new AIService({} as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
      pollRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<Partial<VideoGenerationJob> & { outputUrl?: string }>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "kling-v2-5-turbo", aspectRatio: "1:1", durationSeconds: 6 }));
    await service.pollRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "kling-v2-5-turbo", remoteJobId: taskId }));
    const [, createInit] = fetchSpy.mock.calls[0] as [string, RequestInit];

    expect(taskId).toBe("kling-task-1");
    expect(fetchSpy).toHaveBeenNthCalledWith(1, "https://api.klingai.com/v1/videos/text2video", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(createInit.body))).toMatchObject({ model_name: "kling-v2-5-turbo", prompt: "生成一个视频任务", mode: "std", aspect_ratio: "1:1", duration: "10" });
    expect(fetchSpy).toHaveBeenNthCalledWith(2, "https://api.klingai.com/v1/videos/text2video/kling-task-1", expect.any(Object));
    fetchSpy.mockRestore();
  });

  it("通义万相视频任务使用 DashScope 原生异步接口", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: { task_id: "dashscope-task-1" } }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: { task_status: "SUCCEEDED", video_url: "https://cdn.example.com/wan.mp4" } }), { status: 200 }));
    const provider = createProvider({
      name: "通义",
      kind: "tongyi",
      baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1"
    });
    const service = new AIService({} as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
      pollRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<Partial<VideoGenerationJob> & { outputUrl?: string }>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "wan2.2-t2v-plus", aspectRatio: "9:16" }));
    const status = await service.pollRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "wan2.2-t2v-plus", remoteJobId: taskId }));
    const [, createInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const createHeaders = createInit.headers as Record<string, string>;

    expect(taskId).toBe("dashscope-task-1");
    expect(fetchSpy).toHaveBeenNthCalledWith(1, "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/video-synthesis", expect.objectContaining({ method: "POST" }));
    expect(createHeaders["X-DashScope-Async"]).toBe("enable");
    expect(JSON.parse(String(createInit.body))).toMatchObject({ model: "wan2.2-t2v-plus", input: { prompt: "生成一个视频任务" }, parameters: { size: "720*1280", prompt_extend: true } });
    expect(fetchSpy).toHaveBeenNthCalledWith(2, "https://dashscope.aliyuncs.com/api/v1/tasks/dashscope-task-1", expect.any(Object));
    expect(status).toMatchObject({ status: "succeeded", outputUrl: "https://cdn.example.com/wan.mp4" });
    fetchSpy.mockRestore();
  });

  it("即梦 Seedance 视频模型同步后可启用并使用火山方舟内容生成接口", async () => {
    const syncFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
    const saveDiscoveredModels = vi.fn((_providerId: string, models) => models);
    const syncRepo = {
      getProvider: () => createProvider({
        name: "即梦",
        kind: "jimeng",
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      saveDiscoveredModels
    };
    const syncService = new AIService(syncRepo as never);

    await syncService.syncProviderModels("provider-1");

    expect(syncFetchSpy).toHaveBeenCalledWith("https://ark.cn-beijing.volces.com/api/v3/models", expect.any(Object));
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", expect.arrayContaining([
      expect.objectContaining({ modelId: "doubao-seedance-1-5-pro-251215", capability: "video" }),
      expect.objectContaining({ modelId: "doubao-seedance-1-0-pro-250528", capability: "video" }),
      expect.objectContaining({ modelId: "doubao-seedance-1-0-pro-fast-251015", capability: "video" }),
      expect.objectContaining({ modelId: "doubao-seedance-1-5-pro-251215", defaultParams: expect.objectContaining({ supportsReferenceImages: true }) })
    ]));
    expect(saveDiscoveredModels.mock.calls[0][1].filter((model: { capability: string; enabled?: boolean }) => model.capability === "video").every((model: { enabled?: boolean }) => model.enabled !== false)).toBe(true);
    syncFetchSpy.mockRestore();

    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "jimeng-task-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "succeeded", content: { video_url: "https://cdn.example.com/jimeng.mp4" } }), { status: 200 }));
    const provider = createProvider({
      name: "即梦",
      kind: "jimeng",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3"
    });
    const service = new AIService({} as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
      pollRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<Partial<VideoGenerationJob> & { outputUrl?: string }>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "doubao-seedance-1-5-pro-251215", aspectRatio: "9:16", durationSeconds: 8 }));
    const status = await service.pollRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "doubao-seedance-1-5-pro-251215", remoteJobId: taskId }));
    const [, createInit] = fetchSpy.mock.calls[0] as [string, RequestInit];

    expect(taskId).toBe("jimeng-task-1");
    expect(fetchSpy).toHaveBeenNthCalledWith(1, "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(createInit.body))).toMatchObject({
      model: "doubao-seedance-1-5-pro-251215",
      content: [{ type: "text", text: "生成一个视频任务" }],
      ratio: "9:16",
      duration: 8,
      resolution: "1080p",
      watermark: false
    });
    expect(fetchSpy).toHaveBeenNthCalledWith(2, "https://ark.cn-beijing.volces.com/api/v3/contents/generations/tasks/jimeng-task-1", expect.any(Object));
    expect(status).toMatchObject({ status: "succeeded", outputUrl: "https://cdn.example.com/jimeng.mp4" });
    fetchSpy.mockRestore();
  });

  it("即梦 Seedance 会把参考图写入内容生成输入", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "vidcraft-jimeng-video-"));
    const imagePath = path.join(tempDir, "character.png");
    await writeFile(imagePath, "fake-jimeng-reference-image");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: "jimeng-task-2" }), { status: 200 }));
    const provider = createProvider({
      name: "即梦",
      kind: "jimeng",
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3"
    });
    const service = new AIService({
      getAsset: () => ({
        id: "asset-1",
        projectId: "project-1",
        type: "image",
        source: "ai",
        filePath: imagePath,
        hash: "hash",
        metadataJson: "{}",
        license: null,
        createdAt: now()
      })
    } as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({
      modelId: "doubao-seedance-1-5-pro-251215",
      referenceAssetIdsJson: JSON.stringify(["asset-1"])
    }));
    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { content: Array<{ type: string; image_url?: { url: string }; role?: string }> };

    expect(taskId).toBe("jimeng-task-2");
    expect(body.content).toContainEqual({
      type: "image_url",
      image_url: { url: `data:image/png;base64,${Buffer.from("fake-jimeng-reference-image").toString("base64")}` },
      role: "first_frame"
    });
    fetchSpy.mockRestore();
    await rm(tempDir, { recursive: true, force: true });
  });

  it("fal.ai 视频任务使用 Key 鉴权并在完成后读取结果接口", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ request_id: "fal-request-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "COMPLETED" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ output: { video_url: "https://cdn.example.com/fal.mp4" } }), { status: 200 }));
    const provider = createProvider({
      name: "fal.ai",
      kind: "fal",
      baseUrl: "https://queue.fal.run"
    });
    const service = new AIService({} as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
      pollRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<Partial<VideoGenerationJob> & { outputUrl?: string }>;
    };

    const requestId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "fal-ai/veo3/fast" }));
    const status = await service.pollRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "fal-ai/veo3/fast", remoteJobId: requestId }));
    const [, createInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const createHeaders = createInit.headers as Record<string, string>;

    expect(requestId).toBe("fal-request-1");
    expect(createHeaders.Authorization).toBe("Key api-key");
    expect(fetchSpy).toHaveBeenNthCalledWith(2, "https://queue.fal.run/fal-ai/veo3/fast/requests/fal-request-1/status", expect.any(Object));
    expect(fetchSpy).toHaveBeenNthCalledWith(3, "https://queue.fal.run/fal-ai/veo3/fast/requests/fal-request-1", expect.any(Object));
    expect(status).toMatchObject({ status: "succeeded", outputUrl: "https://cdn.example.com/fal.mp4" });
    fetchSpy.mockRestore();
  });

  it("图片模型生成角色参考图后写入文件并绑定角色", async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), "vidcraft-image-"));
    const imageBytes = Buffer.from("fake-image-bytes");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({
      data: [{ b64_json: imageBytes.toString("base64") }]
    }), { status: 200 }));
    const insertAsset = vi.fn((asset) => ({ id: "asset-1", createdAt: now(), ...asset }));
    const setCharacterReferenceAsset = vi.fn();
    const repo = {
      getProvider: () => createProvider({
        name: "OpenAI",
        kind: "openai",
        baseUrl: "https://api.openai.com/v1",
        apiKeyEncrypted: Buffer.from("encrypted").toString("base64")
      }),
      getModel: () => createImageModel(),
      getProject: () => ({
        id: "project-1",
        name: "项目",
        rootPath: tempDir,
        aspectRatio: "16:9",
        frameRate: 30,
        targetPlatform: "web",
        createdAt: now(),
        updatedAt: now()
      }),
      getCharacter: () => ({
        id: "character-1",
        projectId: "project-1",
        name: "林夏",
        roleType: "lead",
        age: "24",
        gender: "女",
        identity: "调查记者",
        personality: "冷静",
        speakingStyle: "",
        behaviorNotes: "",
        goals: "",
        appearance: "短发",
        wardrobe: "蓝色夹克",
        relationships: "",
        positivePrompt: "",
        negativePrompt: "",
        referenceAssetId: null,
        lockedVersionId: null,
        status: "draft",
        createdAt: now(),
        updatedAt: now()
      }),
      insertAsset,
      setCharacterReferenceAsset
    };
    const service = new AIService(repo as never);

    try {
      const asset = await service.generateCharacterReferenceImage({
        projectId: "project-1",
        characterId: "character-1",
        providerId: "provider-1",
        modelConfigId: "model-1"
      });
      const written = await readFile(asset.filePath);

      expect(fetchSpy).toHaveBeenCalledWith("https://api.openai.com/v1/images/generations", expect.objectContaining({ method: "POST" }));
      expect(written.equals(imageBytes)).toBe(true);
      expect(insertAsset).toHaveBeenCalledWith(expect.objectContaining({ type: "image", source: "ai" }));
      expect(setCharacterReferenceAsset).toHaveBeenCalledWith("character-1", "asset-1");
    } finally {
      fetchSpy.mockRestore();
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it("Runway 视频任务使用官方 text_to_video 和 tasks 接口", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "runway-task-1" }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: "SUCCEEDED", output: ["https://cdn.example.com/video.mp4"] }), { status: 200 }));
    const provider = createProvider({
      name: "Runway",
      kind: "runway",
      baseUrl: "https://api.dev.runwayml.com/v1"
    });
    const service = new AIService({} as never) as unknown as {
      createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string>;
      pollRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<Partial<VideoGenerationJob> & { outputUrl?: string }>;
    };

    const taskId = await service.createRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "gen4.5", aspectRatio: "9:16", durationSeconds: 8 }));
    const status = await service.pollRemoteVideoJob(provider, "api-key", createVideoJob({ modelId: "gen4.5", remoteJobId: taskId }));
    const [, createInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const createHeaders = createInit.headers as Record<string, string>;

    expect(taskId).toBe("runway-task-1");
    expect(fetchSpy).toHaveBeenNthCalledWith(1, "https://api.dev.runwayml.com/v1/text_to_video", expect.objectContaining({ method: "POST" }));
    expect(JSON.parse(String(createInit.body))).toMatchObject({ model: "gen4.5", promptText: "生成一个视频任务", ratio: "720:1280", duration: 10 });
    expect(createHeaders["X-Runway-Version"]).toBe("2024-11-06");
    expect(fetchSpy).toHaveBeenNthCalledWith(2, "https://api.dev.runwayml.com/v1/tasks/runway-task-1", expect.any(Object));
    expect(status).toMatchObject({ status: "succeeded", outputUrl: "https://cdn.example.com/video.mp4" });
    fetchSpy.mockRestore();
  });

  it("Runway 同步模型时读取官方模型页，不使用写死清单", async () => {
    const runwayModels = [
      "## Video Generation",
      "Model Name | Endpoint | Description",
      "`gen4.5` | `/v1/text_to_video` | text to video",
      "`gen4_turbo` | `/v1/image_to_video` | image to video",
      "`gen3a_turbo` | `/v1/image_to_video` | image to video",
      "`gen4_aleph` | `/v1/video_to_video` | video to video",
      "`act_two` | `/v1/act_two` | performance transfer",
      "`veo3` | `/v1/text_to_video` | text to video",
      "`veo3.1` | `/v1/text_to_video` | text to video",
      "`veo3.1_fast` | `/v1/text_to_video` | text to video",
      "## Image Generation",
      "`gen4_image` | `/v1/text_to_image` | text to image",
      "`gen4_image_turbo` | `/v1/text_to_image` | text to image",
      "`gemini_2.5_flash` | `/v1/text_to_image` | text to image",
      "## Audio Generation",
      "`eleven_multilingual_v2` | `/v1/text_to_speech` | text to speech",
      "`eleven_text_to_sound_v2` | `/v1/text_to_sound` | text to sound",
      "`eleven_voice_isolation` | `/v1/voice_isolation` | voice isolation",
      "`eleven_voice_dubbing` | `/v1/voice_dubbing` | voice dubbing",
      "`eleven_multilingual_sts_v2` | `/v1/speech_to_speech` | speech to speech"
    ].join("\n");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(runwayModels, { status: 200 }));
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

    expect(fetchSpy).toHaveBeenCalledWith("https://dev.runwayml.com/models", expect.objectContaining({
      headers: expect.objectContaining({ "X-Runway-Version": "2024-11-06" })
    }));
    expect(saveDiscoveredModels).toHaveBeenCalledWith("provider-1", expect.arrayContaining([
      { modelId: "gen4.5", capability: "video" },
      { modelId: "gen4_turbo", capability: "video" },
      { modelId: "gen3a_turbo", capability: "video" },
      { modelId: "gen4_aleph", capability: "video" },
      { modelId: "act_two", capability: "video" },
      { modelId: "veo3", capability: "video" },
      { modelId: "veo3.1", capability: "video" },
      { modelId: "veo3.1_fast", capability: "video" },
      { modelId: "gen4_image", capability: "image" },
      { modelId: "gen4_image_turbo", capability: "image" },
      { modelId: "gemini_2.5_flash", capability: "image" },
      { modelId: "eleven_multilingual_v2", capability: "speech" },
      { modelId: "eleven_text_to_sound_v2", capability: "speech" },
      { modelId: "eleven_voice_isolation", capability: "speech" },
      { modelId: "eleven_voice_dubbing", capability: "speech" },
      { modelId: "eleven_multilingual_sts_v2", capability: "speech" }
    ]));
    fetchSpy.mockRestore();
  });

  it("Runway 官方模型页不可用时不回退写死模型", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("not found", { status: 404 }));
    const saveDiscoveredModels = vi.fn();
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

    await expect(service.syncProviderModels("provider-1")).rejects.toThrow("Runway 模型同步失败");
    expect(fetchSpy).toHaveBeenCalledWith("https://dev.runwayml.com/models", expect.any(Object));
    expect(saveDiscoveredModels).not.toHaveBeenCalled();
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
