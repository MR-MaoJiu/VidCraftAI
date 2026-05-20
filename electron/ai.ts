import type {
  AICapability,
  AIModelConfig,
  AIProviderConfig,
  Asset,
  DiscoveredModelInput,
  GenerateCharacterReferenceImageInput,
  GenerateContinuityLedgerInput,
  GenerateScriptInput,
  ImportScreenplayOutlineInput,
  ImportScreenplayOutlineResult,
  ProviderHealthResult,
  ReviseCharacterInput,
  ReviseEpisodeInput,
  ReviseScriptInput,
  ReviseSeriesBibleInput,
  ScriptDocument,
  SyncProviderModelsResult,
  StoryboardScene,
  VideoGenerationJob
} from "../shared/types";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { decryptSecret } from "./crypto";
import type { Repository } from "./repository";

const domesticProviderKinds = new Set<AIProviderConfig["kind"]>([
  "kling",
  "jimeng",
  "tongyi",
  "hunyuan",
  "zhipu",
  "deepseek",
  "volcengine"
]);

const jsonHeaders = (apiKey: string | null) => ({
  "Content-Type": "application/json",
  ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
});

const falHeaders = (apiKey: string | null) => ({
  "Content-Type": "application/json",
  ...(apiKey ? { Authorization: `Key ${apiKey}` } : {})
});

const runwayHeaders = (apiKey: string | null) => ({
  ...jsonHeaders(apiKey),
  "X-Runway-Version": "2024-11-06"
});

const adapterModelCatalog: Partial<Record<AIProviderConfig["kind"], DiscoveredModelInput[]>> = {
  kling: [
    { modelId: "kling-v2-5-turbo", capability: "video", maxDurationSeconds: 10, defaultParams: { mode: "std" } },
    { modelId: "kling-v2-1", capability: "video", maxDurationSeconds: 10, defaultParams: { mode: "std" } },
    { modelId: "kling-v1-6", capability: "video", maxDurationSeconds: 10, defaultParams: { mode: "std" } },
    { modelId: "kling-image", capability: "image" }
  ],
  jimeng: [
    { modelId: "doubao-seedance-1-5-pro-251215", capability: "video", maxDurationSeconds: 10, defaultParams: { resolution: "1080p", watermark: false, supportsReferenceImages: true } },
    { modelId: "doubao-seedance-1-0-pro-250528", capability: "video", maxDurationSeconds: 10, defaultParams: { resolution: "1080p", watermark: false, supportsReferenceImages: true } },
    { modelId: "doubao-seedance-1-0-pro-fast-251015", capability: "video", maxDurationSeconds: 10, defaultParams: { resolution: "1080p", watermark: false, supportsReferenceImages: true } },
    { modelId: "doubao-seedream-4-0", capability: "image", enabled: false }
  ],
  tongyi: [
    { modelId: "qwen-plus", capability: "text" },
    { modelId: "qwen-turbo", capability: "text" },
    { modelId: "wan2.7-t2v-2026-04-25", capability: "video", maxDurationSeconds: 10, defaultParams: { prompt_extend: true } },
    { modelId: "wan2.2-t2v-plus", capability: "video", maxDurationSeconds: 10, defaultParams: { prompt_extend: true } },
    { modelId: "wan2.2-i2v-flash", capability: "video", maxDurationSeconds: 10, enabled: false },
    { modelId: "qwen-image-2.0-pro", capability: "image", enabled: false },
    { modelId: "qwen-image", capability: "image", enabled: false }
  ],
  hunyuan: [
    { modelId: "hunyuan-turbos-latest", capability: "text" },
    { modelId: "hunyuan-lite", capability: "text" },
    { modelId: "hunyuan-video", capability: "video", enabled: false },
    { modelId: "hunyuan-image", capability: "image", enabled: false }
  ],
  zhipu: [
    { modelId: "glm-5.1", capability: "text" },
    { modelId: "glm-5-turbo", capability: "text" },
    { modelId: "glm-5", capability: "text" },
    { modelId: "glm-4.7", capability: "text" },
    { modelId: "glm-4.7-flash", capability: "text" },
    { modelId: "glm-4.7-flashx", capability: "text" },
    { modelId: "glm-4.6", capability: "text" },
    { modelId: "glm-4.5", capability: "text" },
    { modelId: "glm-4.5-air", capability: "text" },
    { modelId: "glm-4.5-airx", capability: "text" },
    { modelId: "glm-4-long", capability: "text" },
    { modelId: "glm-5v-turbo", capability: "visionAnalysis" },
    { modelId: "glm-4.6v", capability: "visionAnalysis" },
    { modelId: "glm-4.6v-flash", capability: "visionAnalysis" },
    { modelId: "glm-4.1v-thinking-flashx", capability: "visionAnalysis" },
    { modelId: "glm-4.1v-thinking-flash", capability: "visionAnalysis" },
    { modelId: "glm-4v-flash", capability: "visionAnalysis" },
    { modelId: "glm-ocr", capability: "visionAnalysis" },
    { modelId: "glm-image", capability: "image", maxResolution: "2048x2048" },
    { modelId: "cogview-4-250304", capability: "image", maxResolution: "2048x2048" },
    { modelId: "cogview-4", capability: "image", maxResolution: "2048x2048" },
    { modelId: "cogview-3-flash", capability: "image", maxResolution: "2048x2048" },
    {
      modelId: "cogvideox-3",
      capability: "video",
      maxDurationSeconds: 10,
      maxResolution: "3840x2160",
      defaultParams: { quality: "speed", with_audio: false, size: "1920x1080", fps: 30, supportsReferenceImages: true }
    },
    { modelId: "vidu-q1", capability: "video", maxDurationSeconds: 10, maxResolution: "1920x1080" },
    { modelId: "vidu-2", capability: "video", maxDurationSeconds: 10, maxResolution: "1920x1080" },
    {
      modelId: "cogvideox-flash",
      capability: "video",
      maxDurationSeconds: 10,
      maxResolution: "3840x2160",
      defaultParams: { quality: "speed", with_audio: false, size: "1920x1080", fps: 30, supportsReferenceImages: true }
    }
  ],
  deepseek: [
    { modelId: "deepseek-v4-flash", capability: "text" },
    { modelId: "deepseek-v4-pro", capability: "text" },
    { modelId: "deepseek-chat", capability: "text" },
    { modelId: "deepseek-reasoner", capability: "text" }
  ],
  volcengine: [
    { modelId: "doubao-seed-1-6", capability: "text" },
    { modelId: "doubao-seed-1-6-thinking", capability: "text" },
    { modelId: "doubao-seedance-1-0-pro", capability: "video", maxDurationSeconds: 10, enabled: false },
    { modelId: "doubao-seedream-4-0", capability: "image", enabled: false }
  ],
  fal: [
    { modelId: "fal-ai/fast-sdxl", capability: "image" },
    { modelId: "fal-ai/flux/dev", capability: "image" },
    { modelId: "fal-ai/veo3/fast", capability: "video" },
    { modelId: "fal-ai/kling-video/v2.1/master/text-to-video", capability: "video" }
  ]
};

async function parseJsonResponse(response: Response) {
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!response.ok) {
    const detail = typeof data === "string" ? data : JSON.stringify(data);
    throw new Error(`HTTP ${response.status}: ${detail}`);
  }
  return data;
}

function cleanBaseUrl(provider: AIProviderConfig) {
  return provider.baseUrl.replace(/\/+$/, "");
}

function requireBaseUrl(provider: AIProviderConfig) {
  const baseUrl = cleanBaseUrl(provider);
  if (!baseUrl) throw new Error(`${provider.name} 缺少 Base URL，无法调用 HTTP 接口。`);
  return baseUrl;
}

function isDomesticProvider(provider: AIProviderConfig) {
  return domesticProviderKinds.has(provider.kind);
}

function getApiKey(provider: AIProviderConfig) {
  return decryptSecret(provider.apiKeyEncrypted);
}

function extractOpenAIText(data: unknown): string {
  const typed = data as {
    output_text?: string;
    output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
    choices?: Array<{ message?: { content?: string } }>;
  };
  if (typed.output_text) return typed.output_text;
  const outputText = typed.output
    ?.flatMap((item) => item.content ?? [])
    .map((content) => content.text)
    .filter(Boolean)
    .join("\n");
  if (outputText) return outputText;
  const chatText = typed.choices?.[0]?.message?.content;
  if (chatText) return chatText;
  throw new Error("AI 响应中没有可读取的文本内容。");
}

function extractStreamingText(data: unknown): string {
  const typed = data as {
    delta?: string;
    text?: string;
    type?: string;
    response?: { output_text?: { delta?: string } };
    choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
  };
  return typed.choices?.[0]?.delta?.content
    ?? typed.choices?.[0]?.message?.content
    ?? typed.response?.output_text?.delta
    ?? (typed.type?.includes("output_text") ? typed.delta : undefined)
    ?? typed.delta
    ?? typed.text
    ?? "";
}

async function readTextStream(response: Response, onChunk: (delta: string) => void): Promise<string> {
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`HTTP ${response.status}: ${detail}`);
  }
  if (!response.body) return "";

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let content = "";

  const consumeEvent = (eventText: string) => {
    const lines = eventText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith("data:"));
    for (const line of lines) {
      const payload = line.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        const delta = extractStreamingText(JSON.parse(payload));
        if (delta) {
          content += delta;
          onChunk(delta);
        }
      } catch {
        // 非 JSON data 行通常是心跳或 provider 自定义事件，忽略即可。
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop() ?? "";
    for (const eventText of events) consumeEvent(eventText);
    if (done) break;
  }
  if (buffer.trim()) consumeEvent(buffer);
  return content;
}

function extractRemoteJobId(data: unknown): string {
  const typed = data as {
    id?: string;
    job_id?: string;
    task_id?: string;
    request_id?: string;
    data?: { id?: string; job_id?: string; task_id?: string; request_id?: string };
    output?: { id?: string; job_id?: string; task_id?: string; request_id?: string };
  };
  const id = typed.id ?? typed.job_id ?? typed.task_id ?? typed.request_id
    ?? typed.data?.id ?? typed.data?.job_id ?? typed.data?.task_id ?? typed.data?.request_id
    ?? typed.output?.id ?? typed.output?.job_id ?? typed.output?.task_id ?? typed.output?.request_id;
  if (!id) throw new Error("视频服务未返回任务 ID。");
  return id;
}

function extractRemoteStatus(data: unknown) {
  const typed = data as {
    status?: string;
    state?: string;
    task_status?: string;
    error?: unknown;
    message?: unknown;
    data?: { status?: string; state?: string; task_status?: string; error?: unknown; message?: unknown };
    output?: { status?: string; state?: string; task_status?: string; error?: unknown; message?: unknown };
  };
  return {
    status: typed.status ?? typed.state ?? typed.task_status ?? typed.data?.status ?? typed.data?.state ?? typed.data?.task_status ?? typed.output?.status ?? typed.output?.state ?? typed.output?.task_status,
    error: typed.error ?? typed.message ?? typed.data?.error ?? typed.data?.message ?? typed.output?.error ?? typed.output?.message
  };
}

function extractRemoteVideoOutputUrl(data: unknown): string | null {
  const typed = data as {
    output?: unknown;
    video?: { url?: string };
    video_result?: Array<{ url?: string; cover_image_url?: string }>;
    result?: { url?: string; video_url?: string };
    task_result?: { videos?: Array<{ url?: string }> };
    content?: { video_url?: string; url?: string };
    data?: { output?: unknown; video?: { url?: string }; video_result?: Array<{ url?: string; cover_image_url?: string }>; result?: { url?: string; video_url?: string }; task_result?: { videos?: Array<{ url?: string }> }; content?: { video_url?: string; url?: string }; url?: string; video_url?: string };
    url?: string;
    video_url?: string;
  };
  const candidates: unknown[] = [
    typed.url,
    typed.video_url,
    typed.video?.url,
    typed.video_result?.[0]?.url,
    typed.task_result?.videos?.[0]?.url,
    typed.content?.video_url,
    typed.content?.url,
    typed.result?.url,
    typed.result?.video_url,
    typed.data?.url,
    typed.data?.video_url,
    typed.data?.video?.url,
    typed.data?.video_result?.[0]?.url,
    typed.data?.task_result?.videos?.[0]?.url,
    typed.data?.content?.video_url,
    typed.data?.content?.url,
    typed.data?.result?.url,
    typed.data?.result?.video_url
  ];
  const output = typed.output ?? typed.data?.output;
  if (typeof output === "string") candidates.push(output);
  if (Array.isArray(output)) candidates.push(...output);
  if (output && typeof output === "object") {
    const row = output as { url?: string; video_url?: string };
    candidates.push(row.url, row.video_url);
  }
  return candidates.find((item): item is string => typeof item === "string" && /^https?:\/\//.test(item)) ?? null;
}

function runwayBaseUrl(provider: AIProviderConfig) {
  return cleanBaseUrl(provider) || "https://api.dev.runwayml.com/v1";
}

function runwayRatio(aspectRatio: string) {
  const normalized = aspectRatio.trim().replace("/", ":");
  const ratioMap: Record<string, string> = {
    "16:9": "1280:720",
    "9:16": "720:1280",
    "1:1": "960:960",
    "4:3": "1104:832",
    "3:4": "832:1104",
    "21:9": "1584:672"
  };
  return ratioMap[normalized] ?? "1280:720";
}

function runwayDuration(durationSeconds: number) {
  return durationSeconds > 5 ? 10 : 5;
}

function dashScopeNativeBaseUrl(provider: AIProviderConfig) {
  const baseUrl = cleanBaseUrl(provider);
  if (!baseUrl || baseUrl.includes("/compatible-mode/")) return "https://dashscope.aliyuncs.com/api/v1";
  return baseUrl.replace(/\/compatible-mode\/v\d+$/, "/api/v1");
}

function videoSizeFromAspectRatio(aspectRatio: string) {
  const normalized = aspectRatio.trim().replace("/", ":");
  const sizeMap: Record<string, string> = {
    "16:9": "1280*720",
    "9:16": "720*1280",
    "1:1": "960*960",
    "4:3": "960*720",
    "3:4": "720*960"
  };
  return sizeMap[normalized] ?? "1280*720";
}

function arkVideoRatio(aspectRatio: string) {
  const normalized = aspectRatio.trim().replace("/", ":");
  return new Set(["16:9", "9:16", "1:1", "4:3", "3:4"]).has(normalized) ? normalized : "16:9";
}

function arkVideoDuration(durationSeconds: number) {
  return Math.min(10, Math.max(5, Math.round(durationSeconds)));
}

function klingAspectRatio(aspectRatio: string) {
  const normalized = aspectRatio.trim().replace("/", ":");
  return new Set(["16:9", "9:16", "1:1"]).has(normalized) ? normalized : "16:9";
}

function klingDuration(durationSeconds: number) {
  return durationSeconds > 5 ? "10" : "5";
}

function runwayCapabilityFromSection(section: string, modelId: string): AICapability {
  const normalizedSection = section.toLowerCase();
  const normalizedModel = modelId.toLowerCase();
  if (normalizedSection.includes("image")) return "image";
  if (normalizedSection.includes("audio") || normalizedModel.startsWith("eleven_")) return "speech";
  return "video";
}

function extractRunwayModelsFromMarkdown(source: string): DiscoveredModelInput[] {
  const models: DiscoveredModelInput[] = [];
  let section = "";
  for (const line of source.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+)$/);
    if (heading) {
      section = heading[1].trim();
      continue;
    }
    const match = line.match(/`([^`]+)`\s*\|/);
    if (!match || /model name/i.test(line)) continue;
    const modelId = match[1].trim();
    models.push({
      modelId,
      capability: runwayCapabilityFromSection(section, modelId)
    });
  }
  return models;
}

function extractModelIds(data: unknown): string[] {
  const typed = data as {
    data?: Array<{ id?: string; name?: string; owner?: string }>;
    results?: Array<{ id?: string; name?: string; owner?: string }>;
    models?: Array<{ id?: string; name?: string; owner?: string }>;
  };
  const rows = typed.data ?? typed.results ?? typed.models ?? [];
  return rows
    .map((row) => row.id ?? (row.owner && row.name ? `${row.owner}/${row.name}` : row.name))
    .filter((modelId): modelId is string => Boolean(modelId));
}

function extractImageCandidate(data: unknown): { b64?: string; url?: string; mimeType?: string } {
  const typed = data as {
    data?: Array<{ b64_json?: string; url?: string; mime_type?: string; content_type?: string }>;
    images?: Array<{ url?: string; content_type?: string; mime_type?: string } | string>;
    image?: { url?: string; b64_json?: string; content_type?: string; mime_type?: string };
    output?: Array<{ url?: string; b64_json?: string } | string>;
    request_id?: string;
  };
  const firstData = typed.data?.[0];
  if (firstData?.b64_json || firstData?.url) {
    return { b64: firstData.b64_json, url: firstData.url, mimeType: firstData.mime_type ?? firstData.content_type };
  }
  if (typed.image?.b64_json || typed.image?.url) {
    return { b64: typed.image.b64_json, url: typed.image.url, mimeType: typed.image.mime_type ?? typed.image.content_type };
  }
  const firstImage = typed.images?.[0];
  if (typeof firstImage === "string") return { url: firstImage };
  if (firstImage?.url) return { url: firstImage.url, mimeType: firstImage.mime_type ?? firstImage.content_type };
  const firstOutput = typed.output?.[0];
  if (typeof firstOutput === "string") return { url: firstOutput };
  if (firstOutput?.url || firstOutput?.b64_json) return { url: firstOutput.url, b64: firstOutput.b64_json };
  if (typed.request_id) throw new Error("图片服务返回了异步任务 ID，但当前适配器未返回图片 URL 或 b64 内容，无法安全落库。");
  throw new Error("图片服务未返回可读取的图片内容。");
}

function imageExtensionFromMime(mimeType: string | null | undefined) {
  const mime = String(mimeType ?? "").toLowerCase();
  if (mime.includes("jpeg") || mime.includes("jpg")) return ".jpg";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("gif")) return ".gif";
  return ".png";
}

function imageMimeTypeFromPath(filePath: string) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  return "image/png";
}

function inferCapability(provider: AIProviderConfig, modelId: string): AICapability {
  const value = `${provider.kind}:${modelId}`.toLowerCase();
  if (value.includes("whisper") || value.includes("transcription") || value.includes("transcribe")) return "transcription";
  if (value.includes("tts") || value.includes("speech") || value.includes("audio")) return "speech";
  if (value.includes("glm-5v") || value.includes("glm-4.6v") || value.includes("glm-4.5v") || value.includes("glm-4.1v") || value.includes("glm-4v") || value.includes("glm-ocr")) return "visionAnalysis";
  if (value.includes("dall") || value.includes("image") || value.includes("cogview") || value.includes("flux") || value.includes("sdxl") || value.includes("stable-diffusion")) return "image";
  if (value.includes("sora") || value.includes("video") || value.includes("cogvideo") || value.includes("runway") || value.includes("gen3") || value.includes("gen4") || value.includes("kling") || value.includes("veo") || value.includes("vidu")) return "video";
  return "text";
}

function adapterModels(kind: AIProviderConfig["kind"]): DiscoveredModelInput[] {
  return (adapterModelCatalog[kind] ?? []).map((model) => ({
    ...model,
    priceMetadata: {
      ...(model.priceMetadata ?? {}),
      source: "provider-adapter"
    }
  }));
}

function zhipuVideoDefaultParams(modelId: string): Record<string, unknown> {
  if (!modelId.toLowerCase().includes("cogvideo")) return {};
  return { quality: "speed", with_audio: false, size: "1920x1080", fps: 30 };
}

function mergeDiscoveredWithAdapterModels(kind: AIProviderConfig["kind"], discovered: DiscoveredModelInput[]) {
  const merged = [...discovered];
  const seen = new Set(merged.map((model) => `${model.modelId}:${model.capability}`));
  for (const model of adapterModels(kind)) {
    const key = `${model.modelId}:${model.capability}`;
    if (!seen.has(key)) {
      merged.push(model);
      seen.add(key);
    }
  }
  return merged;
}

function safeJsonArray(text: string): unknown[] {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i)?.[1];
  const source = fenced ?? text;
  const start = source.indexOf("[");
  const end = source.lastIndexOf("]");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("AI 返回内容不是 JSON 数组，无法安全写入分镜。");
  }
  const parsed = JSON.parse(source.slice(start, end + 1));
  if (!Array.isArray(parsed)) throw new Error("AI 返回内容不是 JSON 数组。");
  return parsed;
}

function safeJsonObject(text: string): Record<string, unknown> {
  const fenced = text.match(/```json\s*([\s\S]*?)```/i)?.[1];
  const source = fenced ?? text;
  const start = source.indexOf("{");
  const end = source.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("AI 返回内容不是 JSON 对象，无法安全写入。");
  }
  const parsed = JSON.parse(source.slice(start, end + 1));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("AI 返回内容不是 JSON 对象。");
  return parsed as Record<string, unknown>;
}

function field(data: Record<string, unknown>, key: string, fallback = "") {
  const value = data[key];
  return typeof value === "string" ? value : fallback;
}

function objectField(data: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = data[key];
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function arrayField(data: Record<string, unknown>, key: string): Record<string, unknown>[] {
  const value = data[key];
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && !Array.isArray(item))
    : [];
}

function stringArrayField(data: Record<string, unknown>, key: string): string[] {
  const value = data[key];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function positiveIntegerField(data: Record<string, unknown>, key: string, fallback: number) {
  const value = Number(data[key]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

export class AIService {
  constructor(private readonly repo: Repository) {}

  async testProvider(providerId: string): Promise<ProviderHealthResult> {
    const provider = this.repo.getProvider(providerId);
    const apiKey = getApiKey(provider);
    const checkedAt = new Date().toISOString();
    try {
      if (!provider.enabled) throw new Error("该厂商配置已停用。");
      if (provider.kind !== "local" && !apiKey) throw new Error("缺少 API Key。");
      const result = await this.healthCheck(provider, apiKey);
      this.repo.updateProviderHealth(provider.id, "ok", result.message);
      return { ...result, checkedAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.repo.updateProviderHealth(provider.id, "failed", message);
      return { status: "failed", message, checkedAt };
    }
  }

  async syncProviderModels(providerId: string): Promise<SyncProviderModelsResult> {
    const provider = this.repo.getProvider(providerId);
    const apiKey = getApiKey(provider);
    if (!provider.enabled) throw new Error("该厂商配置已停用。");
    if (provider.kind !== "local" && !apiKey) throw new Error("缺少 API Key。");
    const discovered = await this.fetchProviderModels(provider, apiKey);
    if (discovered.length === 0) throw new Error(`${provider.name} 未返回可用模型。`);
    const models = this.repo.saveDiscoveredModels(provider.id, discovered);
    return { providerId: provider.id, models, syncedAt: new Date().toISOString() };
  }

  async generateCharacterReferenceImage(input: GenerateCharacterReferenceImageInput): Promise<Asset> {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "image");
    this.ensureProviderReady(provider, "图片");
    const project = this.repo.getProject(input.projectId);
    const character = this.repo.getCharacter(input.characterId);
    if (character.projectId !== input.projectId) throw new Error("角色不属于当前项目。");

    const prompt = input.prompt?.trim() || [
      "为视频短剧生成一张可作为角色身份锁定用的正面参考图。",
      "要求：单人半身或胸像，正脸清晰，五官稳定，背景干净，电影感写实风格，不要多人，不要文字，不要水印。",
      `角色名称：${character.name}`,
      `身份：${character.identity || "未填写"}`,
      `年龄/性别：${character.age || "未填写"} / ${character.gender || "未填写"}`,
      `外貌：${character.appearance || "未填写"}`,
      `服装：${character.wardrobe || "未填写"}`,
      `性格气质：${character.personality || "未填写"}`,
      character.positivePrompt ? `正向提示词：${character.positivePrompt}` : "",
      character.negativePrompt ? `避免：${character.negativePrompt}` : ""
    ].filter(Boolean).join("\n");

    const image = await this.callImageModel(provider, model, prompt);
    const directory = path.join(project.rootPath, "assets", "characters");
    await mkdir(directory, { recursive: true });
    const fileName = `${character.name.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "character"}-${Date.now()}${image.extension}`;
    const filePath = path.join(directory, fileName);
    await writeFile(filePath, image.bytes);

    const asset = this.repo.insertAsset({
      projectId: input.projectId,
      type: "image",
      source: "ai",
      filePath,
      hash: createHash("sha256").update(image.bytes).digest("hex"),
      metadataJson: JSON.stringify({
        assetRole: "character_reference",
        linkedCharacterId: character.id,
        providerId: provider.id,
        modelConfigId: model.id,
        modelId: model.modelId,
        prompt,
        mimeType: image.mimeType,
        generatedAt: new Date().toISOString()
      }),
      license: "AI 生成角色参考图"
    });
    this.repo.setCharacterReferenceAsset(character.id, asset.id);
    return asset;
  }

  async reviseSeriesBible(input: ReviseSeriesBibleInput) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const bible = this.repo.getSeriesBible(input.bibleId);
    const text = await this.callTextModel(provider, model, [
      "你是系列短剧世界观编辑。请按要求修改世界观，并且只输出 JSON 对象。",
      "字段：title,logline,genre,worldRules,visualStyle,narrativeTone,constraints。",
      `修改要求：${input.instruction}`,
      `当前世界观：${JSON.stringify(bible)}`
    ].join("\n"));
    const data = safeJsonObject(text);
    return this.repo.saveSeriesBible({
      projectId: bible.projectId,
      bibleId: bible.id,
      title: field(data, "title", bible.title),
      logline: field(data, "logline", bible.logline),
      genre: field(data, "genre", bible.genre),
      worldRules: field(data, "worldRules", bible.worldRules),
      visualStyle: field(data, "visualStyle", bible.visualStyle),
      narrativeTone: field(data, "narrativeTone", bible.narrativeTone),
      constraints: field(data, "constraints", bible.constraints),
      source: "ai_revision",
      changeSummary: input.instruction
    });
  }

  async reviseCharacter(input: ReviseCharacterInput) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const character = this.repo.getCharacter(input.characterId);
    const text = await this.callTextModel(provider, model, [
      "你是角色设定编辑。请按要求修改角色档案，并且只输出 JSON 对象。",
      "字段：name,roleType,age,gender,identity,personality,speakingStyle,behaviorNotes,goals,appearance,wardrobe,relationships,positivePrompt,negativePrompt。",
      "roleType 只能是 lead、supporting、guest、extra。",
      `修改要求：${input.instruction}`,
      `当前角色：${JSON.stringify(character)}`
    ].join("\n"));
    const data = safeJsonObject(text);
    const roleType = field(data, "roleType", character.roleType) as typeof character.roleType;
    return this.repo.saveCharacter({
      projectId: character.projectId,
      characterId: character.id,
      name: field(data, "name", character.name),
      roleType: ["lead", "supporting", "guest", "extra"].includes(roleType) ? roleType : character.roleType,
      age: field(data, "age", character.age),
      gender: field(data, "gender", character.gender),
      identity: field(data, "identity", character.identity),
      personality: field(data, "personality", character.personality),
      speakingStyle: field(data, "speakingStyle", character.speakingStyle),
      behaviorNotes: field(data, "behaviorNotes", character.behaviorNotes),
      goals: field(data, "goals", character.goals),
      appearance: field(data, "appearance", character.appearance),
      wardrobe: field(data, "wardrobe", character.wardrobe),
      relationships: field(data, "relationships", character.relationships),
      positivePrompt: field(data, "positivePrompt", character.positivePrompt),
      negativePrompt: field(data, "negativePrompt", character.negativePrompt),
      referenceAssetId: character.referenceAssetId,
      source: "ai_revision",
      changeSummary: input.instruction
    });
  }

  async reviseEpisode(input: ReviseEpisodeInput) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const episode = this.repo.getEpisode(input.episodeId);
    const workspace = this.repo.getProjectWorkspace(episode.projectId);
    const text = await this.callTextModel(provider, model, [
      "你是系列短剧分集策划。请按要求修改单集规划，并且只输出 JSON 对象。",
      "字段：episodeNumber,title,goal,previousRecap,participatingCharacterIds,newCharacterNotes,keyEvents,conflict,endingState,nextImpact。",
      "participatingCharacterIds 必须是角色库中已有 id 的数组。",
      `修改要求：${input.instruction}`,
      `角色库：${JSON.stringify(workspace.characters.map((item) => ({ id: item.id, name: item.name, identity: item.identity })))}`,
      `当前单集：${JSON.stringify(episode)}`
    ].join("\n"));
    const data = safeJsonObject(text);
    const characterIds = Array.isArray(data.participatingCharacterIds)
      ? data.participatingCharacterIds.filter((item): item is string => typeof item === "string")
      : JSON.parse(episode.participatingCharacterIdsJson) as string[];
    return this.repo.saveEpisode({
      projectId: episode.projectId,
      episodeId: episode.id,
      episodeNumber: Number(data.episodeNumber ?? episode.episodeNumber),
      title: field(data, "title", episode.title),
      goal: field(data, "goal", episode.goal),
      previousRecap: field(data, "previousRecap", episode.previousRecap),
      participatingCharacterIds: characterIds,
      newCharacterNotes: field(data, "newCharacterNotes", episode.newCharacterNotes),
      keyEvents: field(data, "keyEvents", episode.keyEvents),
      conflict: field(data, "conflict", episode.conflict),
      endingState: field(data, "endingState", episode.endingState),
      nextImpact: field(data, "nextImpact", episode.nextImpact),
      source: "ai_revision",
      changeSummary: input.instruction
    });
  }

  async generateContinuityLedger(input: GenerateContinuityLedgerInput) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const workspace = this.repo.getProjectWorkspace(input.projectId);
    const episode = input.episodeId ? workspace.episodes.find((item) => item.id === input.episodeId) : null;
    if (input.episodeId && !episode) throw new Error("关联集数不存在，无法生成连续性账本。");
    const scripts = workspace.scripts.filter((script) => !episode || script.episodeId === episode.id);
    const scenes = workspace.scenes.filter((scene) => !episode || scene.episodeId === episode.id);
    const text = await this.callTextModel(provider, model, [
      "你是连续性场记。请根据当前集规划、脚本和分镜生成连续性账本，只输出 JSON 对象。",
      "字段：characterStates,relationshipStates,propStates,locationStates,openThreads,mustContinue。",
      input.instruction ? `额外要求：${input.instruction}` : "",
      `角色库：${JSON.stringify(workspace.characters)}`,
      `当前集：${JSON.stringify(episode)}`,
      `脚本：${JSON.stringify(scripts)}`,
      `分镜：${JSON.stringify(scenes)}`
    ].filter(Boolean).join("\n"));
    const data = safeJsonObject(text);
    return this.repo.saveContinuityLedger({
      projectId: input.projectId,
      episodeId: episode?.id ?? input.episodeId ?? null,
      characterStates: field(data, "characterStates"),
      relationshipStates: field(data, "relationshipStates"),
      propStates: field(data, "propStates"),
      locationStates: field(data, "locationStates"),
      openThreads: field(data, "openThreads"),
      mustContinue: field(data, "mustContinue"),
      source: "generated",
      changeSummary: input.instruction || "AI 生成连续性账本。"
    });
  }

  async importScreenplayOutline(input: ImportScreenplayOutlineInput): Promise<ImportScreenplayOutlineResult> {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const project = this.repo.getProject(input.projectId);
    const raw = await readFile(input.filePath, "utf8");
    const screenplay = raw.slice(0, 120_000);
    const text = await this.callTextModel(provider, model, [
      "你是系列短剧制片统筹。请阅读用户导入的剧本，抽取可进入 VidCraftAI 工作流的世界观、角色库、单集规划和脚本初稿。",
      "必须只输出 JSON 对象，不要输出 Markdown、解释或代码块。",
      "JSON 字段：bible, characters, episodes, scripts。",
      "bible 字段：title,logline,genre,worldRules,visualStyle,narrativeTone,constraints。",
      "characters 是数组，每项字段：name,roleType,age,gender,identity,personality,speakingStyle,behaviorNotes,goals,appearance,wardrobe,relationships,positivePrompt,negativePrompt。roleType 只能是 lead、supporting、guest、extra。",
      "episodes 是数组，每项字段：episodeNumber,title,goal,previousRecap,participatingCharacterNames,newCharacterNotes,keyEvents,conflict,endingState,nextImpact。participatingCharacterNames 必须引用 characters 中的 name。",
      "scripts 是数组，每项字段：episodeNumber,title,body。body 必须是完整 Markdown 脚本初稿，包含标题、本集钩子、剧情节拍、旁白、对白、镜头建议、连续性备注和结尾悬念。",
      "如果原剧本没有明确集数，请按剧情段落拆成 1-3 集；如果信息缺失，用空字符串，不要编造具体未出现的事实。",
      `项目名称：${project.name}`,
      `目标平台：${project.targetPlatform}`,
      `导入剧本路径：${input.filePath}`,
      `剧本文本：\n${screenplay}`
    ].join("\n"));
    const data = safeJsonObject(text);
    const bibleData = objectField(data, "bible");
    const characterRows = arrayField(data, "characters");
    const episodeRows = arrayField(data, "episodes");
    const scriptRows = arrayField(data, "scripts");

    const bible = this.repo.saveSeriesBible({
      projectId: input.projectId,
      title: field(bibleData, "title", project.name),
      logline: field(bibleData, "logline"),
      genre: field(bibleData, "genre"),
      worldRules: field(bibleData, "worldRules"),
      visualStyle: field(bibleData, "visualStyle"),
      narrativeTone: field(bibleData, "narrativeTone"),
      constraints: field(bibleData, "constraints"),
      source: "generated",
      changeSummary: "从导入剧本 AI 解析生成世界观。"
    });

    const roleTypes = new Set(["lead", "supporting", "guest", "extra"]);
    const characters = characterRows
      .map((row, index) => {
        const roleType = field(row, "roleType", index === 0 ? "lead" : "supporting");
        return this.repo.saveCharacter({
          projectId: input.projectId,
          name: field(row, "name", `角色 ${index + 1}`),
          roleType: roleTypes.has(roleType) ? roleType as "lead" | "supporting" | "guest" | "extra" : "supporting",
          age: field(row, "age"),
          gender: field(row, "gender"),
          identity: field(row, "identity"),
          personality: field(row, "personality"),
          speakingStyle: field(row, "speakingStyle"),
          behaviorNotes: field(row, "behaviorNotes"),
          goals: field(row, "goals"),
          appearance: field(row, "appearance"),
          wardrobe: field(row, "wardrobe"),
          relationships: field(row, "relationships"),
          positivePrompt: field(row, "positivePrompt"),
          negativePrompt: field(row, "negativePrompt"),
          source: "generated",
          changeSummary: "从导入剧本 AI 解析生成角色档案。"
        });
      });
    const characterIdByName = new Map(characters.map((character) => [character.name, character.id]));

    const episodeIdByNumber = new Map<number, string>();
    const episodes = episodeRows.map((row, index) => {
      const names = stringArrayField(row, "participatingCharacterNames");
      const participatingCharacterIds = names
        .map((name) => characterIdByName.get(name))
        .filter((id): id is string => Boolean(id));
      const episodeNumber = positiveIntegerField(row, "episodeNumber", index + 1);
      const episode = this.repo.saveEpisode({
        projectId: input.projectId,
        episodeNumber,
        title: field(row, "title", `第 ${index + 1} 集`),
        goal: field(row, "goal"),
        previousRecap: field(row, "previousRecap"),
        participatingCharacterIds,
        newCharacterNotes: field(row, "newCharacterNotes"),
        keyEvents: field(row, "keyEvents"),
        conflict: field(row, "conflict"),
        endingState: field(row, "endingState"),
        nextImpact: field(row, "nextImpact"),
        source: "generated",
        changeSummary: "从导入剧本 AI 解析生成单集规划。"
      });
      episodeIdByNumber.set(episodeNumber, episode.id);
      return episode;
    });

    const scripts = scriptRows
      .map((row, index) => {
        const title = field(row, "title", episodes[index]?.title ?? `第 ${index + 1} 集脚本`);
        const body = field(row, "body");
        if (!body.trim()) return null;
        const episodeNumber = positiveIntegerField(row, "episodeNumber", episodes[index]?.episodeNumber ?? index + 1);
        return this.repo.insertScript(input.projectId, title, body, provider.id, model.id, episodeIdByNumber.get(episodeNumber) ?? null);
      })
      .filter((script): script is ScriptDocument => Boolean(script));

    return { bible, characters, episodes, scripts };
  }

  async generateScript(input: GenerateScriptInput) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const content = await this.callTextModel(provider, model, this.createScriptPrompt(input));
    return this.repo.insertScript(input.projectId, input.brief.topic, content, provider.id, model.id, input.episodeId ?? null);
  }

  async generateScriptStream(input: GenerateScriptInput, onChunk: (delta: string) => void): Promise<ScriptDocument> {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    this.ensureProviderReady(provider, "文本");
    const content = await this.streamTextModel(provider, model, this.createScriptPrompt(input), onChunk);
    return this.repo.insertScript(input.projectId, input.brief.topic, content, provider.id, model.id, input.episodeId ?? null);
  }

  async reviseScript(input: ReviseScriptInput, onChunk?: (delta: string) => void): Promise<ScriptDocument> {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    const script = this.repo.getScript(input.scriptId);
    const prompt = [
      "你是专业视频脚本编辑。请在保留原脚本核心意图的前提下，按修改要求输出完整新版 Markdown 脚本。",
      "不要只输出差异说明，不要省略原脚本中仍然有效的段落。",
      `修改要求：${input.instruction}`,
      `原脚本标题：${script.title}`,
      `原脚本：\n${script.body}`
    ].join("\n");
    const content = onChunk
      ? await this.streamTextModel(provider, model, prompt, onChunk)
      : await this.callTextModel(provider, model, prompt);
    return this.repo.updateScript({
      scriptId: script.id,
      title: script.title,
      body: content,
      source: "ai_revision",
      aiProviderId: provider.id,
      aiModelId: model.id,
      changeSummary: input.instruction
    });
  }

  private createScriptPrompt(input: GenerateScriptInput) {
    const workspace = this.repo.getProjectWorkspace(input.projectId);
    const episode = input.episodeId ? workspace.episodes.find((item) => item.id === input.episodeId) : null;
    const characters = workspace.characters
      .map((character) => [
        `- ${character.name}（${character.roleType}）：${character.identity}`,
        `  外貌：${character.appearance || "未填写"}`,
        `  服装：${character.wardrobe || "未填写"}`,
        `  性格/说话方式：${character.personality || "未填写"} / ${character.speakingStyle || "未填写"}`,
        `  身份锁定：${character.status === "locked" ? "已锁定参考图" : "未锁定"}`
      ].join("\n"))
      .join("\n");
    return [
      "你是系列短剧编剧和视频制片策划。请生成当前集的中文脚本，而不是单条产品宣传片或教程视频。",
      "必须尊重已确认世界观、角色设定和单集规划；如果用户输入与已确认资料冲突，优先保持已确认资料，不要擅自推翻既有状态。",
      `本集脚本目标：${input.brief.topic}`,
      `观众预期：${input.brief.audience}`,
      `目标时长：${input.brief.durationSeconds} 秒`,
      `发布平台：${input.brief.platform}`,
      `本集风格：${input.brief.style}`,
      `脚本约束：${input.brief.constraints}`,
      workspace.seriesBible ? `已确认世界观：\n标题：${workspace.seriesBible.title}\n一句话：${workspace.seriesBible.logline}\n类型：${workspace.seriesBible.genre}\n世界规则：${workspace.seriesBible.worldRules}\n视觉风格：${workspace.seriesBible.visualStyle}\n叙事语气：${workspace.seriesBible.narrativeTone}\n限制：${workspace.seriesBible.constraints}` : "已确认世界观：未填写。",
      characters ? `角色库：\n${characters}` : "角色库：暂无角色。",
      episode ? `当前集规划：\n第 ${episode.episodeNumber} 集《${episode.title}》\n目标：${episode.goal}\n前情：${episode.previousRecap}\n关键事件：${episode.keyEvents}\n冲突：${episode.conflict}\n结尾状态：${episode.endingState}\n后续影响：${episode.nextImpact}` : "当前集规划：未绑定具体集数。",
      "输出结构：标题、本集钩子、剧情节拍、旁白、对白、镜头建议、角色/道具/地点连续性备注、结尾悬念。"
    ].join("\n");
  }

  async generateStoryboard(input: { projectId: string; providerId: string; modelConfigId: string; scriptId: string }) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    const script = this.repo.getScript(input.scriptId);
    const text = await this.callTextModel(provider, model, this.createStoryboardPrompt(input.projectId, script));
    return this.insertStoryboardFromText(input.projectId, script.id, text);
  }

  async generateStoryboardStream(input: { projectId: string; providerId: string; modelConfigId: string; scriptId: string }, onChunk: (delta: string) => void) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    const script = this.repo.getScript(input.scriptId);
    const text = await this.streamTextModel(provider, model, this.createStoryboardPrompt(input.projectId, script), onChunk);
    return this.insertStoryboardFromText(input.projectId, script.id, text);
  }

  private createStoryboardPrompt(projectId: string, script: ScriptDocument) {
    const workspace = this.repo.getProjectWorkspace(projectId);
    const characterCatalog = workspace.characters
      .map((character) => `- id=${character.id}, name=${character.name}, status=${character.status}, appearance=${character.appearance}, wardrobe=${character.wardrobe}`)
      .join("\n");
    return [
      "你是专业分镜导演。请把脚本拆成可执行分镜。必须只输出 JSON 数组，不要输出额外说明。",
      "必须把脚本正文中的角色/道具/地点连续性备注作为约束，不能让镜头拆解与脚本连续性备注冲突。",
      "数组元素字段：sceneNumber,title,description,shotType,cameraMove,durationSeconds,videoPrompt,audioPrompt,characterIds,containsFace,requiresIdentityConsistency。",
      "characterIds 必须只使用角色库里的 id；没有角色就输出空数组。",
      "如果镜头出现角色正脸，containsFace 和 requiresIdentityConsistency 都必须为 true。",
      "videoPrompt 必须适合视频生成模型，audioPrompt 描述旁白、音乐或音效。",
      characterCatalog ? `角色库：\n${characterCatalog}` : "角色库：暂无角色。",
      `脚本：\n${script.body}`
    ].join("\n");
  }

  private insertStoryboardFromText(projectId: string, scriptId: string, text: string) {
    const scenes = safeJsonArray(text).map((item, index) => {
      const row = item as Partial<StoryboardScene>;
      return {
        sceneNumber: Number(row.sceneNumber ?? index + 1),
        title: String(row.title ?? `镜头 ${index + 1}`),
        description: String(row.description ?? ""),
        shotType: String(row.shotType ?? ""),
        cameraMove: String(row.cameraMove ?? ""),
        durationSeconds: Number(row.durationSeconds ?? 5),
        videoPrompt: String(row.videoPrompt ?? row.description ?? ""),
        audioPrompt: String(row.audioPrompt ?? ""),
        characterIds: Array.isArray((row as { characterIds?: unknown }).characterIds)
          ? ((row as { characterIds: unknown[] }).characterIds).filter((item): item is string => typeof item === "string")
          : [],
        containsFace: Boolean((row as { containsFace?: unknown }).containsFace),
        requiresIdentityConsistency: Boolean((row as { requiresIdentityConsistency?: unknown }).requiresIdentityConsistency)
      };
    });
    return this.repo.insertScenes(projectId, scriptId, scenes);
  }

  async startVideoJob(job: VideoGenerationJob) {
    const provider = this.repo.getProvider(job.providerId);
    const apiKey = getApiKey(provider);
    if (!provider.enabled) throw new Error("视频厂商配置已停用。");
    if (provider.kind !== "local" && !apiKey) throw new Error("缺少视频厂商 API Key。");
    const started = { ...job, status: "running" as const };
    this.repo.updateVideoJob(started);
    try {
      const remoteJobId = await this.createRemoteVideoJob(provider, apiKey, job);
      return this.repo.updateVideoJob({ ...started, remoteJobId });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.repo.updateVideoJob({ ...job, status: "failed", errorLog: message });
    }
  }

  async pollVideoJob(job: VideoGenerationJob) {
    const provider = this.repo.getProvider(job.providerId);
    const apiKey = getApiKey(provider);
    if (!job.remoteJobId) return job;
    if (!provider.enabled) throw new Error("视频厂商配置已停用。");
    if (provider.kind !== "local" && !apiKey) throw new Error("缺少视频厂商 API Key。");
    try {
      const status = await this.pollRemoteVideoJob(provider, apiKey, job);
      const updated = this.repo.updateVideoJob({ ...job, ...status });
      if (updated.status === "succeeded" && !updated.outputAssetId && (status as { outputUrl?: string }).outputUrl) {
        return this.attachVideoOutputAsset(updated, (status as { outputUrl: string }).outputUrl);
      }
      return updated;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.repo.updateVideoJob({ ...job, status: "failed", errorLog: message });
    }
  }

  private async attachVideoOutputAsset(job: VideoGenerationJob, outputUrl: string) {
    const response = await fetch(outputUrl);
    if (!response.ok) throw new Error(`下载生成视频失败：HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const project = this.repo.getProject(job.projectId);
    const directory = path.join(project.rootPath, "assets", "generated-videos");
    await mkdir(directory, { recursive: true });
    const filePath = path.join(directory, `${job.id}.mp4`);
    await writeFile(filePath, bytes);
    const asset = this.repo.insertAsset({
      projectId: job.projectId,
      type: "video",
      source: "ai",
      filePath,
      hash: createHash("sha256").update(bytes).digest("hex"),
      metadataJson: JSON.stringify({
        assetRole: "generated_video",
        videoJobId: job.id,
        sceneId: job.sceneId,
        providerId: job.providerId,
        modelId: job.modelId,
        remoteJobId: job.remoteJobId,
        outputUrl,
        downloadedAt: new Date().toISOString()
      }),
      license: "AI 生成视频"
    });
    const updated = this.repo.updateVideoJob({ ...job, outputAssetId: asset.id, errorLog: null });
    this.repo.placeVideoJobOnPrimaryTimeline(updated.id);
    return updated;
  }

  private ensureCapability(model: AIModelConfig, capability: string) {
    if (model.capability !== capability || !model.enabled) {
      throw new Error(`模型 ${model.modelId} 未启用 ${capability} 能力。`);
    }
  }

  private ensureProviderReady(provider: AIProviderConfig, label: string) {
    if (!provider.enabled) throw new Error(`${label}厂商配置已停用。`);
    if (provider.kind !== "local" && !getApiKey(provider)) throw new Error(`缺少${label}厂商 API Key。`);
  }

  private async healthCheck(provider: AIProviderConfig, apiKey: string | null): Promise<Omit<ProviderHealthResult, "checkedAt">> {
    const baseUrl = cleanBaseUrl(provider);
    if (provider.kind === "openai") {
      await parseJsonResponse(await fetch(`${baseUrl || "https://api.openai.com/v1"}/models`, { headers: jsonHeaders(apiKey) }));
      return { status: "ok", message: "OpenAI 模型列表可访问。" };
    }
    if (provider.kind === "replicate") {
      await parseJsonResponse(await fetch(`${baseUrl || "https://api.replicate.com/v1"}/account`, { headers: jsonHeaders(apiKey) }));
      return { status: "ok", message: "Replicate 账号接口可访问。" };
    }
    if (provider.kind === "fal") {
      await parseJsonResponse(await fetch(`${baseUrl || "https://queue.fal.run"}/fal-ai/fast-sdxl`, { method: "OPTIONS", headers: falHeaders(apiKey) }));
      return { status: "ok", message: "fal.ai 队列入口可访问。" };
    }
    if (provider.kind === "runway") {
      await parseJsonResponse(await fetch(`${baseUrl || "https://api.dev.runwayml.com/v1"}/organization`, { headers: runwayHeaders(apiKey) }));
      return { status: "ok", message: "Runway API 可访问。" };
    }
    if (isDomesticProvider(provider)) {
      await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/models`, { headers: jsonHeaders(apiKey) }));
      return { status: "ok", message: `${provider.name} OpenAI 兼容模型列表可访问。` };
    }
    await parseJsonResponse(await fetch(`${baseUrl}/health`, { headers: jsonHeaders(apiKey) }));
    return { status: "ok", message: "本地或自定义服务健康检查通过。" };
  }

  private async fetchProviderModels(provider: AIProviderConfig, apiKey: string | null): Promise<DiscoveredModelInput[]> {
    const baseUrl = cleanBaseUrl(provider);
    if (provider.kind === "runway") {
      try {
        const response = await fetch("https://dev.runwayml.com/models", { headers: runwayHeaders(apiKey) });
        if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
        const models = extractRunwayModelsFromMarkdown(await response.text());
        if (models.length === 0) throw new Error("官方模型页没有解析到模型表。");
        return models;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Runway 模型同步失败，无法从 https://dev.runwayml.com/models 读取官方模型列表：${message}`);
      }
    }
    if (provider.kind === "fal" || provider.kind === "kling") return adapterModels(provider.kind);
    if (provider.kind === "replicate") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.replicate.com/v1"}/models`, { headers: jsonHeaders(apiKey) }));
      return extractModelIds(data).map((modelId) => ({
        modelId,
        capability: inferCapability(provider, modelId)
      }));
    }
    const modelBaseUrl = provider.kind === "openai"
      ? baseUrl || "https://api.openai.com/v1"
      : requireBaseUrl(provider);
    try {
      const data = await parseJsonResponse(await fetch(`${modelBaseUrl}/models`, { headers: jsonHeaders(apiKey) }));
      const models = extractModelIds(data).map((modelId) => ({
        modelId,
        capability: inferCapability(provider, modelId)
      }));
      return models.length > 0 ? mergeDiscoveredWithAdapterModels(provider.kind, models) : adapterModels(provider.kind);
    } catch (error) {
      const fallback = adapterModels(provider.kind);
      if (fallback.length > 0) return fallback;
      throw error;
    }
  }

  private async callTextModel(provider: AIProviderConfig, model: AIModelConfig, prompt: string): Promise<string> {
    const apiKey = getApiKey(provider);
    const baseUrl = cleanBaseUrl(provider);
    if (!provider.enabled) throw new Error("文本厂商配置已停用。");
    if (provider.kind !== "local" && !apiKey) throw new Error("缺少文本厂商 API Key。");
    if (provider.kind === "openai" || provider.kind === "custom") {
      const url = `${baseUrl || "https://api.openai.com/v1"}/responses`;
      const data = await parseJsonResponse(await fetch(url, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify({
          model: model.modelId,
          input: prompt,
          ...JSON.parse(model.defaultParamsJson)
        })
      }));
      return extractOpenAIText(data);
    }
    if (isDomesticProvider(provider)) {
      const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/chat/completions`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify({
          model: model.modelId,
          messages: [{ role: "user", content: prompt }],
          ...JSON.parse(model.defaultParamsJson)
        })
      }));
      return extractOpenAIText(data);
    }
    if (provider.kind === "local") {
      const data = await parseJsonResponse(await fetch(`${baseUrl}/v1/responses`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify({ model: model.modelId, input: prompt, ...JSON.parse(model.defaultParamsJson) })
      }));
      return extractOpenAIText(data);
    }
    throw new Error(`${provider.kind} 当前未实现文本生成能力，请配置 OpenAI 兼容厂商或本地兼容服务。`);
  }

  private async callImageModel(provider: AIProviderConfig, model: AIModelConfig, prompt: string): Promise<{ bytes: Buffer; mimeType: string; extension: string }> {
    const apiKey = getApiKey(provider);
    const baseUrl = cleanBaseUrl(provider);
    const defaultParams = JSON.parse(model.defaultParamsJson || "{}");
    const body = {
      model: model.modelId,
      prompt,
      response_format: "b64_json",
      ...defaultParams
    };
    let data: unknown;
    if (provider.kind === "openai" || provider.kind === "custom") {
      data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.openai.com/v1"}/images/generations`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(body)
      }));
    } else if (isDomesticProvider(provider)) {
      if (provider.kind === "deepseek" || provider.kind === "hunyuan" || provider.kind === "kling" || provider.kind === "jimeng") {
        throw new Error(`${provider.name} 当前没有已接入的图片生成适配器，请选择 OpenAI 兼容图片接口、智谱、火山方舟、通义或 fal.ai。`);
      }
      data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/images/generations`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(body)
      }));
    } else if (provider.kind === "local") {
      data = await parseJsonResponse(await fetch(`${baseUrl}/v1/images/generations`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(body)
      }));
    } else if (provider.kind === "fal") {
      data = await parseJsonResponse(await fetch(`${baseUrl || "https://fal.run"}/${model.modelId}`, {
        method: "POST",
        headers: falHeaders(apiKey),
        body: JSON.stringify({ prompt, ...defaultParams })
      }));
    } else {
      throw new Error(`${provider.kind} 当前未实现图片生成能力，请配置 OpenAI 兼容厂商、fal 同步接口或本地兼容服务。`);
    }

    const candidate = extractImageCandidate(data);
    if (candidate.b64) {
      const mimeType = candidate.mimeType ?? "image/png";
      return {
        bytes: Buffer.from(candidate.b64, "base64"),
        mimeType,
        extension: imageExtensionFromMime(mimeType)
      };
    }
    if (!candidate.url) throw new Error("图片服务没有返回图片 URL 或 b64 内容。");
    const response = await fetch(candidate.url, { headers: baseUrl && candidate.url.startsWith(baseUrl) ? jsonHeaders(apiKey) : undefined });
    if (!response.ok) throw new Error(`下载生成图片失败：HTTP ${response.status}`);
    const mimeType = response.headers.get("content-type") ?? candidate.mimeType ?? "image/png";
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      mimeType,
      extension: imageExtensionFromMime(mimeType)
    };
  }

  private async streamTextModel(provider: AIProviderConfig, model: AIModelConfig, prompt: string, onChunk: (delta: string) => void): Promise<string> {
    const apiKey = getApiKey(provider);
    const baseUrl = cleanBaseUrl(provider);
    if (!provider.enabled) throw new Error("文本厂商配置已停用。");
    if (provider.kind !== "local" && !apiKey) throw new Error("缺少文本厂商 API Key。");
    const defaultParams = JSON.parse(model.defaultParamsJson);
    try {
      if (provider.kind === "openai" || provider.kind === "custom") {
        const content = await readTextStream(await fetch(`${baseUrl || "https://api.openai.com/v1"}/responses`, {
          method: "POST",
          headers: jsonHeaders(apiKey),
          body: JSON.stringify({
            model: model.modelId,
            input: prompt,
            stream: true,
            ...defaultParams
          })
        }), onChunk);
        if (content.trim()) return content;
      }
      if (isDomesticProvider(provider)) {
        const content = await readTextStream(await fetch(`${requireBaseUrl(provider)}/chat/completions`, {
          method: "POST",
          headers: jsonHeaders(apiKey),
          body: JSON.stringify({
            model: model.modelId,
            messages: [{ role: "user", content: prompt }],
            stream: true,
            ...defaultParams
          })
        }), onChunk);
        if (content.trim()) return content;
      }
      if (provider.kind === "local") {
        const content = await readTextStream(await fetch(`${baseUrl}/v1/responses`, {
          method: "POST",
          headers: jsonHeaders(apiKey),
          body: JSON.stringify({ model: model.modelId, input: prompt, stream: true, ...defaultParams })
        }), onChunk);
        if (content.trim()) return content;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes("HTTP 400") && !message.includes("stream")) throw error;
    }
    const content = await this.callTextModel(provider, model, prompt);
    onChunk(content);
    return content;
  }

  private async createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string> {
    const baseUrl = cleanBaseUrl(provider);
    const payload = {
      model: job.modelId,
      prompt: job.prompt,
      duration: job.durationSeconds,
      aspect_ratio: job.aspectRatio,
      reference_asset_ids: JSON.parse(job.referenceAssetIdsJson || "[]"),
      character_version_ids: JSON.parse(job.characterVersionIdsJson || "[]")
    };
    if (provider.kind === "openai") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.openai.com/v1"}/videos`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(payload)
      })) as { id?: string };
      if (!data.id) throw new Error("OpenAI 视频接口未返回任务 ID。");
      return data.id;
    }
    if (provider.kind === "replicate") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.replicate.com/v1"}/predictions`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify({ version: job.modelId, input: payload })
      })) as { id?: string };
      if (!data.id) throw new Error("Replicate 未返回 prediction ID。");
      return data.id;
    }
    if (provider.kind === "fal") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://queue.fal.run"}/${job.modelId}`, {
        method: "POST",
        headers: falHeaders(apiKey),
        body: JSON.stringify(payload)
      })) as { request_id?: string };
      if (!data.request_id) throw new Error("fal.ai 未返回 request_id。");
      return data.request_id;
    }
    if (isDomesticProvider(provider)) {
      if (provider.kind === "kling") {
        const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/videos/text2video`, {
          method: "POST",
          headers: jsonHeaders(apiKey),
          body: JSON.stringify({
            model_name: job.modelId,
            prompt: job.prompt,
            mode: "std",
            aspect_ratio: klingAspectRatio(job.aspectRatio),
            duration: klingDuration(job.durationSeconds)
          })
        }));
        return extractRemoteJobId(data);
      }
      if (provider.kind === "tongyi" && job.modelId.startsWith("wan")) {
        const data = await parseJsonResponse(await fetch(`${dashScopeNativeBaseUrl(provider)}/services/aigc/video-generation/video-synthesis`, {
          method: "POST",
          headers: {
            ...jsonHeaders(apiKey),
            "X-DashScope-Async": "enable"
          },
          body: JSON.stringify({
            model: job.modelId,
            input: { prompt: job.prompt },
            parameters: {
              size: videoSizeFromAspectRatio(job.aspectRatio),
              prompt_extend: true
            }
          })
        }));
        return extractRemoteJobId(data);
      }
      if ((provider.kind === "jimeng" || provider.kind === "volcengine") && job.modelId.includes("seedance")) {
        const referenceImage = await this.referenceImageUrlInput(job);
        const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/contents/generations/tasks`, {
          method: "POST",
          headers: jsonHeaders(apiKey),
          body: JSON.stringify({
            model: job.modelId,
            content: [
              { type: "text", text: job.prompt },
              ...(referenceImage ? [{ type: "image_url", image_url: { url: referenceImage }, role: "first_frame" }] : [])
            ],
            ratio: arkVideoRatio(job.aspectRatio),
            duration: arkVideoDuration(job.durationSeconds),
            resolution: "1080p",
            watermark: false
          })
        }));
        return extractRemoteJobId(data);
      }
      if (provider.kind === "zhipu") {
        const imageUrl = await this.referenceImageInput(job, 2);
        const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/videos/generations`, {
          method: "POST",
          headers: jsonHeaders(apiKey),
          body: JSON.stringify({
            model: job.modelId,
            prompt: job.prompt,
            ...zhipuVideoDefaultParams(job.modelId),
            ...(imageUrl ? { image_url: imageUrl } : {})
          })
        }));
        return extractRemoteJobId(data);
      }
      if (provider.kind === "deepseek" || provider.kind === "hunyuan" || provider.kind === "jimeng" || provider.kind === "volcengine") {
        throw new Error(`${provider.name} 当前没有已接入的视频生成适配器，请选择已实现视频端点的厂商。`);
      }
      const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/video/jobs`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(payload)
      }));
      return extractRemoteJobId(data);
    }
    if (provider.kind === "runway") {
      const data = await parseJsonResponse(await fetch(`${runwayBaseUrl(provider)}/text_to_video`, {
        method: "POST",
        headers: runwayHeaders(apiKey),
        body: JSON.stringify({
          model: job.modelId,
          promptText: job.prompt,
          ratio: runwayRatio(job.aspectRatio),
          duration: runwayDuration(job.durationSeconds)
        })
      })) as { id?: string };
      if (!data.id) throw new Error("Runway 未返回任务 ID。");
      return data.id;
    }
    if (provider.kind === "local" || provider.kind === "custom") {
      const data = await parseJsonResponse(await fetch(`${baseUrl}/video/jobs`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(payload)
      })) as { id?: string };
      if (!data.id) throw new Error("视频服务未返回任务 ID。");
      return data.id;
    }
    throw new Error(`不支持的视频厂商：${provider.kind}`);
  }

  private async pollRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<Partial<VideoGenerationJob>> {
    const baseUrl = cleanBaseUrl(provider);
    if (provider.kind === "openai") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.openai.com/v1"}/videos/${job.remoteJobId}`, {
        headers: jsonHeaders(apiKey)
      })) as { status?: string; error?: unknown };
      return mapRemoteStatus(data.status, data.error, extractRemoteVideoOutputUrl(data));
    }
    if (provider.kind === "replicate") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.replicate.com/v1"}/predictions/${job.remoteJobId}`, {
        headers: jsonHeaders(apiKey)
      })) as { status?: string; error?: unknown };
      return mapRemoteStatus(data.status, data.error, extractRemoteVideoOutputUrl(data));
    }
    if (provider.kind === "fal") {
      const statusData = await parseJsonResponse(await fetch(`${baseUrl || "https://queue.fal.run"}/${job.modelId}/requests/${job.remoteJobId}/status`, {
        headers: falHeaders(apiKey)
      })) as { status?: string; error?: unknown };
      const status = mapRemoteStatus(statusData.status, statusData.error, extractRemoteVideoOutputUrl(statusData));
      if (status.status !== "succeeded" || status.outputUrl) return status;
      const resultData = await parseJsonResponse(await fetch(`${baseUrl || "https://queue.fal.run"}/${job.modelId}/requests/${job.remoteJobId}`, {
        headers: falHeaders(apiKey)
      }));
      return mapRemoteStatus("succeeded", null, extractRemoteVideoOutputUrl(resultData));
    }
    if (provider.kind === "runway") {
      const data = await parseJsonResponse(await fetch(`${runwayBaseUrl(provider)}/tasks/${job.remoteJobId}`, {
        headers: runwayHeaders(apiKey)
      })) as { status?: string; error?: unknown };
      return mapRemoteStatus(data.status, data.error, extractRemoteVideoOutputUrl(data));
    }
    if (isDomesticProvider(provider)) {
      if (provider.kind === "kling") {
        const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/videos/text2video/${job.remoteJobId}`, {
          headers: jsonHeaders(apiKey)
        }));
        const result = extractRemoteStatus(data);
        return mapRemoteStatus(result.status, result.error, extractRemoteVideoOutputUrl(data));
      }
      if (provider.kind === "tongyi" && job.modelId.startsWith("wan")) {
        const data = await parseJsonResponse(await fetch(`${dashScopeNativeBaseUrl(provider)}/tasks/${job.remoteJobId}`, {
          headers: jsonHeaders(apiKey)
        }));
        const result = extractRemoteStatus(data);
        return mapRemoteStatus(result.status, result.error, extractRemoteVideoOutputUrl(data));
      }
      if ((provider.kind === "jimeng" || provider.kind === "volcengine") && job.modelId.includes("seedance")) {
        const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/contents/generations/tasks/${job.remoteJobId}`, {
          headers: jsonHeaders(apiKey)
        }));
        const result = extractRemoteStatus(data);
        return mapRemoteStatus(result.status, result.error, extractRemoteVideoOutputUrl(data));
      }
      if (provider.kind === "zhipu") {
        const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/async-result/${job.remoteJobId}`, {
          headers: jsonHeaders(apiKey)
        }));
        const result = extractRemoteStatus(data);
        return mapRemoteStatus(result.status, result.error, extractRemoteVideoOutputUrl(data));
      }
      const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/video/jobs/${job.remoteJobId}`, {
        headers: jsonHeaders(apiKey)
      }));
      const result = extractRemoteStatus(data);
      return mapRemoteStatus(result.status, result.error, extractRemoteVideoOutputUrl(data));
    }
    const data = await parseJsonResponse(await fetch(`${baseUrl}/video/jobs/${job.remoteJobId}`, {
      headers: jsonHeaders(apiKey)
    })) as { status?: string; error?: unknown };
    return mapRemoteStatus(data.status, data.error, extractRemoteVideoOutputUrl(data));
  }

  private async referenceImageInput(job: VideoGenerationJob, limit: number): Promise<string | string[] | null> {
    const referenceAssetIds = JSON.parse(job.referenceAssetIdsJson || "[]") as unknown;
    if (!Array.isArray(referenceAssetIds) || referenceAssetIds.length === 0) return null;
    const encoded = await Promise.all(referenceAssetIds
      .filter((assetId): assetId is string => typeof assetId === "string")
      .slice(0, limit)
      .map(async (assetId) => {
        const asset = this.repo.getAsset(assetId);
        const bytes = await readFile(asset.filePath);
        return bytes.toString("base64");
      }));
    if (encoded.length === 0) return null;
    return encoded.length === 1 ? encoded[0] : encoded;
  }

  private async referenceImageUrlInput(job: VideoGenerationJob): Promise<string | null> {
    const referenceAssetIds = JSON.parse(job.referenceAssetIdsJson || "[]") as unknown;
    if (!Array.isArray(referenceAssetIds)) return null;
    const assetId = referenceAssetIds.find((item): item is string => typeof item === "string");
    if (!assetId) return null;
    const asset = this.repo.getAsset(assetId);
    const bytes = await readFile(asset.filePath);
    return `data:${imageMimeTypeFromPath(asset.filePath)};base64,${bytes.toString("base64")}`;
  }
}

function mapRemoteStatus(status: string | undefined, error: unknown, outputUrl?: string | null): Partial<VideoGenerationJob> & { outputUrl?: string } {
  const normalized = String(status ?? "").toLowerCase();
  if (["succeeded", "succeed", "completed", "complete", "success"].includes(normalized)) return { status: "succeeded", errorLog: null, ...(outputUrl ? { outputUrl } : {}) };
  if (["failed", "error", "cancelled", "canceled"].includes(normalized)) {
    return { status: normalized.includes("cancel") ? "cancelled" : "failed", errorLog: error ? JSON.stringify(error) : "远程任务失败。" };
  }
  return { status: "running" };
}
