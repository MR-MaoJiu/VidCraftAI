export type AICapability =
  | "text"
  | "image"
  | "video"
  | "speech"
  | "music"
  | "transcription"
  | "visionAnalysis";

export type ProviderKind =
  | "openai"
  | "replicate"
  | "fal"
  | "runway"
  | "kling"
  | "jimeng"
  | "tongyi"
  | "hunyuan"
  | "zhipu"
  | "volcengine"
  | "local"
  | "custom";

export interface ProviderKindMetadata {
  kind: ProviderKind;
  displayName: string;
  officialUrl: string | null;
  consoleUrl: string | null;
  pricingUrl: string | null;
  defaultBaseUrl: string;
  billingNotes: string;
}

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export interface Project {
  id: string;
  name: string;
  rootPath: string;
  aspectRatio: string;
  frameRate: number;
  targetPlatform: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductionBrief {
  id: string;
  projectId: string;
  topic: string;
  audience: string;
  durationSeconds: number;
  platform: string;
  style: string;
  constraints: string;
  resultJson: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptDocument {
  id: string;
  projectId: string;
  title: string;
  body: string;
  aiProviderId: string | null;
  aiModelId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoryboardScene {
  id: string;
  projectId: string;
  scriptId: string | null;
  sceneNumber: number;
  title: string;
  description: string;
  shotType: string;
  cameraMove: string;
  durationSeconds: number;
  videoPrompt: string;
  audioPrompt: string;
  assetId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Asset {
  id: string;
  projectId: string;
  type: "video" | "image" | "audio" | "subtitle" | "document";
  source: "local" | "ai" | "remote";
  filePath: string;
  hash: string;
  metadataJson: string;
  license: string | null;
  createdAt: string;
}

export interface ExportJob {
  id: string;
  projectId: string;
  timelineId: string;
  outputPath: string;
  format: string;
  status: JobStatus;
  errorLog: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AIProviderConfig {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  officialUrl?: string | null;
  consoleUrl?: string | null;
  pricingUrl?: string | null;
  billingNotes?: string | null;
  apiKeyEncrypted: string | null;
  capabilitiesJson: string;
  enabled: number;
  lastHealthStatus: "unknown" | "ok" | "failed";
  lastHealthMessage: string | null;
  lastHealthAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AIModelConfig {
  id: string;
  providerId: string;
  modelId: string;
  capability: AICapability;
  defaultParamsJson: string;
  maxDurationSeconds: number | null;
  maxResolution: string | null;
  priceMetadataJson: string;
  enabled: number;
  createdAt: string;
  updatedAt: string;
}

export interface VideoGenerationJob {
  id: string;
  projectId: string;
  sceneId: string;
  providerId: string;
  modelId: string;
  prompt: string;
  referenceAssetId: string | null;
  durationSeconds: number;
  aspectRatio: string;
  status: JobStatus;
  remoteJobId: string | null;
  outputAssetId: string | null;
  errorLog: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Timeline {
  id: string;
  projectId: string;
  name: string;
  tracksJson: string;
  renderConfigJson: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewComment {
  id: string;
  projectId: string;
  targetType: "brief" | "script" | "storyboard" | "timeline";
  targetId: string;
  body: string;
  status: "open" | "resolved";
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  name: string;
  rootPath: string;
  aspectRatio: string;
  frameRate: number;
  targetPlatform: string;
}

export interface ChooseDirectoryResult {
  canceled: boolean;
  path: string | null;
}

export interface ChooseFilesResult {
  canceled: boolean;
  paths: string[];
}

export interface ChooseSaveFileResult {
  canceled: boolean;
  path: string | null;
}

export interface SaveProviderInput {
  id?: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  officialUrl?: string | null;
  consoleUrl?: string | null;
  pricingUrl?: string | null;
  billingNotes?: string | null;
  apiKey?: string;
  capabilities: AICapability[];
  enabled: boolean;
}

export interface SaveModelInput {
  id?: string;
  providerId: string;
  modelId: string;
  capability: AICapability;
  defaultParams: Record<string, unknown>;
  maxDurationSeconds?: number | null;
  maxResolution?: string | null;
  priceMetadata?: Record<string, unknown>;
  enabled: boolean;
}

export interface ProviderHealthResult {
  status: "ok" | "failed";
  message: string;
  checkedAt: string;
}

export interface GenerateScriptInput {
  projectId: string;
  providerId: string;
  modelConfigId: string;
  brief: Omit<ProductionBrief, "id" | "createdAt" | "updatedAt" | "resultJson">;
}

export interface GenerateStoryboardInput {
  projectId: string;
  providerId: string;
  modelConfigId: string;
  scriptId: string;
}

export interface CreateVideoJobInput {
  projectId: string;
  sceneId: string;
  providerId: string;
  modelConfigId: string;
}

export interface ImportAssetsInput {
  projectId: string;
  filePaths: string[];
  type?: Asset["type"];
  license?: string | null;
}

export interface CreateExportJobInput {
  projectId: string;
  timelineId: string;
  outputPath: string;
  format?: string;
}

export interface AppState {
  projects: Project[];
  providers: AIProviderConfig[];
  models: AIModelConfig[];
}

export interface ProjectWorkspace {
  project: Project;
  briefs: ProductionBrief[];
  scripts: ScriptDocument[];
  scenes: StoryboardScene[];
  assets: Asset[];
  videoJobs: VideoGenerationJob[];
  exportJobs: ExportJob[];
  timelines: Timeline[];
  comments: ReviewComment[];
}

export interface VidCraftApi {
  getAppState(): Promise<AppState>;
  chooseDirectory(): Promise<ChooseDirectoryResult>;
  chooseFiles(): Promise<ChooseFilesResult>;
  chooseSaveFile(defaultPath?: string): Promise<ChooseSaveFileResult>;
  createProject(input: CreateProjectInput): Promise<Project>;
  getProjectWorkspace(projectId: string): Promise<ProjectWorkspace>;
  saveProvider(input: SaveProviderInput): Promise<AIProviderConfig>;
  saveModel(input: SaveModelInput): Promise<AIModelConfig>;
  testProvider(providerId: string): Promise<ProviderHealthResult>;
  generateScript(input: GenerateScriptInput): Promise<ScriptDocument>;
  generateStoryboard(input: GenerateStoryboardInput): Promise<StoryboardScene[]>;
  importAssets(input: ImportAssetsInput): Promise<Asset[]>;
  createVideoJob(input: CreateVideoJobInput): Promise<VideoGenerationJob>;
  pollVideoJob(jobId: string): Promise<VideoGenerationJob>;
  createExportJob(input: CreateExportJobInput): Promise<ExportJob>;
  getExportJob(jobId: string): Promise<ExportJob>;
}
