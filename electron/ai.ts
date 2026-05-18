import type {
  AIModelConfig,
  AIProviderConfig,
  GenerateScriptInput,
  ProviderHealthResult,
  StoryboardScene,
  VideoGenerationJob
} from "../shared/types";
import { decryptSecret } from "./crypto";
import type { Repository } from "./repository";

const domesticProviderKinds = new Set<AIProviderConfig["kind"]>([
  "kling",
  "jimeng",
  "tongyi",
  "hunyuan",
  "zhipu",
  "volcengine"
]);

const jsonHeaders = (apiKey: string | null) => ({
  "Content-Type": "application/json",
  ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
});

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

function extractRemoteJobId(data: unknown): string {
  const typed = data as {
    id?: string;
    job_id?: string;
    task_id?: string;
    request_id?: string;
    data?: { id?: string; job_id?: string; task_id?: string; request_id?: string };
  };
  const id = typed.id ?? typed.job_id ?? typed.task_id ?? typed.request_id
    ?? typed.data?.id ?? typed.data?.job_id ?? typed.data?.task_id ?? typed.data?.request_id;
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
  };
  return {
    status: typed.status ?? typed.state ?? typed.task_status ?? typed.data?.status ?? typed.data?.state ?? typed.data?.task_status,
    error: typed.error ?? typed.message ?? typed.data?.error ?? typed.data?.message
  };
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

  async generateScript(input: GenerateScriptInput) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    const content = await this.callTextModel(provider, model, [
      "你是专业视频制片策划与编剧。请基于输入生成中文视频脚本，不要编造不存在的外部素材。",
      `主题：${input.brief.topic}`,
      `受众：${input.brief.audience}`,
      `时长：${input.brief.durationSeconds} 秒`,
      `平台：${input.brief.platform}`,
      `风格：${input.brief.style}`,
      `约束：${input.brief.constraints}`,
      "输出结构：标题、核心创意、三幕结构、旁白、对白、镜头建议、素材需求。"
    ].join("\n"));
    return this.repo.insertScript(input.projectId, input.brief.topic, content, provider.id, model.id);
  }

  async generateStoryboard(input: { projectId: string; providerId: string; modelConfigId: string; scriptId: string }) {
    const provider = this.repo.getProvider(input.providerId);
    const model = this.repo.getModel(input.modelConfigId);
    this.ensureCapability(model, "text");
    const script = this.repo.getScript(input.scriptId);
    const text = await this.callTextModel(provider, model, [
      "你是专业分镜导演。请把脚本拆成可执行分镜。必须只输出 JSON 数组，不要输出额外说明。",
      "数组元素字段：sceneNumber,title,description,shotType,cameraMove,durationSeconds,videoPrompt,audioPrompt。",
      "videoPrompt 必须适合视频生成模型，audioPrompt 描述旁白、音乐或音效。",
      `脚本：\n${script.body}`
    ].join("\n"));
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
        audioPrompt: String(row.audioPrompt ?? "")
      };
    });
    return this.repo.insertScenes(input.projectId, script.id, scenes);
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
      return this.repo.updateVideoJob({ ...job, ...status });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.repo.updateVideoJob({ ...job, status: "failed", errorLog: message });
    }
  }

  private ensureCapability(model: AIModelConfig, capability: string) {
    if (model.capability !== capability || !model.enabled) {
      throw new Error(`模型 ${model.modelId} 未启用 ${capability} 能力。`);
    }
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
      await parseJsonResponse(await fetch(`${baseUrl || "https://queue.fal.run"}/fal-ai/fast-sdxl`, { method: "OPTIONS", headers: jsonHeaders(apiKey) }));
      return { status: "ok", message: "fal.ai 队列入口可访问。" };
    }
    if (provider.kind === "runway") {
      await parseJsonResponse(await fetch(`${baseUrl || "https://api.dev.runwayml.com/v1"}/organization`, { headers: jsonHeaders(apiKey) }));
      return { status: "ok", message: "Runway API 可访问。" };
    }
    if (isDomesticProvider(provider)) {
      await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/models`, { headers: jsonHeaders(apiKey) }));
      return { status: "ok", message: `${provider.name} OpenAI 兼容模型列表可访问。` };
    }
    await parseJsonResponse(await fetch(`${baseUrl}/health`, { headers: jsonHeaders(apiKey) }));
    return { status: "ok", message: "本地或自定义服务健康检查通过。" };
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

  private async createRemoteVideoJob(provider: AIProviderConfig, apiKey: string | null, job: VideoGenerationJob): Promise<string> {
    const baseUrl = cleanBaseUrl(provider);
    const payload = {
      model: job.modelId,
      prompt: job.prompt,
      duration: job.durationSeconds,
      aspect_ratio: job.aspectRatio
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
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(payload)
      })) as { request_id?: string };
      if (!data.request_id) throw new Error("fal.ai 未返回 request_id。");
      return data.request_id;
    }
    if (isDomesticProvider(provider)) {
      const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/video/jobs`, {
        method: "POST",
        headers: jsonHeaders(apiKey),
        body: JSON.stringify(payload)
      }));
      return extractRemoteJobId(data);
    }
    if (provider.kind === "runway" || provider.kind === "local" || provider.kind === "custom") {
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
      return mapRemoteStatus(data.status, data.error);
    }
    if (provider.kind === "replicate") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://api.replicate.com/v1"}/predictions/${job.remoteJobId}`, {
        headers: jsonHeaders(apiKey)
      })) as { status?: string; error?: unknown };
      return mapRemoteStatus(data.status, data.error);
    }
    if (provider.kind === "fal") {
      const data = await parseJsonResponse(await fetch(`${baseUrl || "https://queue.fal.run"}/${job.modelId}/requests/${job.remoteJobId}/status`, {
        headers: jsonHeaders(apiKey)
      })) as { status?: string; error?: unknown };
      return mapRemoteStatus(data.status, data.error);
    }
    if (isDomesticProvider(provider)) {
      const data = await parseJsonResponse(await fetch(`${requireBaseUrl(provider)}/video/jobs/${job.remoteJobId}`, {
        headers: jsonHeaders(apiKey)
      }));
      const result = extractRemoteStatus(data);
      return mapRemoteStatus(result.status, result.error);
    }
    const data = await parseJsonResponse(await fetch(`${baseUrl}/video/jobs/${job.remoteJobId}`, {
      headers: jsonHeaders(apiKey)
    })) as { status?: string; error?: unknown };
    return mapRemoteStatus(data.status, data.error);
  }
}

function mapRemoteStatus(status: string | undefined, error: unknown): Partial<VideoGenerationJob> {
  const normalized = String(status ?? "").toLowerCase();
  if (["succeeded", "completed", "complete"].includes(normalized)) return { status: "succeeded", errorLog: null };
  if (["failed", "error", "cancelled", "canceled"].includes(normalized)) {
    return { status: normalized.includes("cancel") ? "cancelled" : "failed", errorLog: error ? JSON.stringify(error) : "远程任务失败。" };
  }
  return { status: "running" };
}
