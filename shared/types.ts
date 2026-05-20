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
  | "deepseek"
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

export type SyncStatus = "disabled" | "idle" | "syncing" | "ok" | "failed";

export type CollaborationRole = "owner" | "editor" | "reviewer" | "viewer";

export type CollaborationMemberStatus = "active" | "invited" | "disabled";

export type CollaborationEventTarget =
  | "project"
  | "seriesBible"
  | "character"
  | "episode"
  | "continuity"
  | "brief"
  | "script"
  | "storyboard"
  | "timeline"
  | "asset"
  | "videoJob"
  | "exportJob"
  | "reviewComment";

export type CollaborationEventAction =
  | "projectCreated"
  | "projectImported"
  | "seriesBibleUpdated"
  | "seriesBibleConfirmed"
  | "characterUpdated"
  | "characterLocked"
  | "characterDeleted"
  | "episodeUpdated"
  | "episodeConfirmed"
  | "episodeDeleted"
  | "continuityUpdated"
  | "continuityConfirmed"
  | "continuityDeleted"
  | "syncConfigured"
  | "syncCompleted"
  | "syncFailed"
  | "memberAdded"
  | "memberUpdated"
  | "scriptGenerated"
  | "scriptUpdated"
  | "scriptRestored"
  | "scriptDeleted"
  | "storyboardGenerated"
  | "storyboardSceneUpdated"
  | "storyboardSceneDeleted"
  | "timelineUpdated"
  | "assetImported"
  | "assetDeleted"
  | "exportCreated"
  | "reviewCommentCreated"
  | "reviewCommentLocated"
  | "reviewCommentResolved";

export interface Project {
  id: string;
  name: string;
  rootPath: string;
  aspectRatio: string;
  frameRate: number;
  targetPlatform: string;
  pinnedAt: string | null;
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
  episodeId: string | null;
  title: string;
  body: string;
  confirmedVersionId: string | null;
  status: "draft" | "confirmed";
  aiProviderId: string | null;
  aiModelId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ScriptVersionSource = "generated" | "manual" | "ai_revision" | "restore" | "merge";

export interface ScriptVersion {
  id: string;
  scriptId: string;
  projectId: string;
  versionNumber: number;
  title: string;
  body: string;
  source: ScriptVersionSource;
  changeSummary: string | null;
  aiProviderId: string | null;
  aiModelId: string | null;
  createdAt: string;
}

export type VersionSource = "generated" | "manual" | "ai_revision" | "restore";

export interface SeriesBible {
  id: string;
  projectId: string;
  title: string;
  logline: string;
  genre: string;
  worldRules: string;
  visualStyle: string;
  narrativeTone: string;
  constraints: string;
  confirmedVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeriesBibleVersion {
  id: string;
  bibleId: string;
  projectId: string;
  versionNumber: number;
  title: string;
  logline: string;
  genre: string;
  worldRules: string;
  visualStyle: string;
  narrativeTone: string;
  constraints: string;
  source: VersionSource;
  changeSummary: string | null;
  createdAt: string;
}

export interface CharacterProfile {
  id: string;
  projectId: string;
  name: string;
  roleType: "lead" | "supporting" | "guest" | "extra";
  age: string;
  gender: string;
  identity: string;
  personality: string;
  speakingStyle: string;
  behaviorNotes: string;
  goals: string;
  appearance: string;
  wardrobe: string;
  relationships: string;
  positivePrompt: string;
  negativePrompt: string;
  referenceAssetId: string | null;
  lockedVersionId: string | null;
  status: "draft" | "locked";
  createdAt: string;
  updatedAt: string;
}

export interface CharacterVersion {
  id: string;
  characterId: string;
  projectId: string;
  versionNumber: number;
  name: string;
  roleType: CharacterProfile["roleType"];
  age: string;
  gender: string;
  identity: string;
  personality: string;
  speakingStyle: string;
  behaviorNotes: string;
  goals: string;
  appearance: string;
  wardrobe: string;
  relationships: string;
  positivePrompt: string;
  negativePrompt: string;
  referenceAssetId: string | null;
  source: VersionSource;
  changeSummary: string | null;
  createdAt: string;
}

export interface Episode {
  id: string;
  projectId: string;
  episodeNumber: number;
  title: string;
  goal: string;
  previousRecap: string;
  participatingCharacterIdsJson: string;
  newCharacterNotes: string;
  keyEvents: string;
  conflict: string;
  endingState: string;
  nextImpact: string;
  confirmedVersionId: string | null;
  status: "planning" | "confirmed" | "scripting" | "storyboarding" | "generating" | "completed";
  createdAt: string;
  updatedAt: string;
}

export interface EpisodeVersion {
  id: string;
  episodeId: string;
  projectId: string;
  versionNumber: number;
  episodeNumber: number;
  title: string;
  goal: string;
  previousRecap: string;
  participatingCharacterIdsJson: string;
  newCharacterNotes: string;
  keyEvents: string;
  conflict: string;
  endingState: string;
  nextImpact: string;
  source: VersionSource;
  changeSummary: string | null;
  createdAt: string;
}

export interface ContinuityLedger {
  id: string;
  projectId: string;
  episodeId: string | null;
  characterStates: string;
  relationshipStates: string;
  propStates: string;
  locationStates: string;
  openThreads: string;
  mustContinue: string;
  confirmedVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContinuityLedgerVersion {
  id: string;
  ledgerId: string;
  projectId: string;
  episodeId: string | null;
  versionNumber: number;
  characterStates: string;
  relationshipStates: string;
  propStates: string;
  locationStates: string;
  openThreads: string;
  mustContinue: string;
  source: VersionSource;
  changeSummary: string | null;
  createdAt: string;
}

export interface StoryboardScene {
  id: string;
  projectId: string;
  scriptId: string | null;
  episodeId: string | null;
  characterIdsJson: string;
  characterVersionIdsJson: string;
  referenceAssetIdsJson: string;
  containsFace: number;
  requiresIdentityConsistency: number;
  confirmedVersionId: string | null;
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

export interface StoryboardSceneVersion {
  id: string;
  sceneId: string;
  projectId: string;
  scriptId: string | null;
  episodeId: string | null;
  versionNumber: number;
  title: string;
  description: string;
  shotType: string;
  cameraMove: string;
  durationSeconds: number;
  videoPrompt: string;
  audioPrompt: string;
  characterIdsJson: string;
  characterVersionIdsJson: string;
  referenceAssetIdsJson: string;
  containsFace: number;
  requiresIdentityConsistency: number;
  source: "generated" | "manual" | "restore";
  changeSummary: string | null;
  createdAt: string;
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
  referenceAssetIdsJson: string;
  characterVersionIdsJson: string;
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

export type TimelineTrackType = "video" | "audio" | "subtitle" | "voiceover" | "overlay";

export interface AddAssetToTimelineInput {
  projectId: string;
  timelineId: string;
  assetId: string;
  trackType?: TimelineTrackType;
  title?: string | null;
  startSeconds?: number | null;
  durationSeconds?: number | null;
}

export interface UpdateTimelineClipInput {
  projectId: string;
  timelineId: string;
  clipId: string;
  title?: string | null;
  startSeconds?: number | null;
  durationSeconds?: number | null;
  inSeconds?: number | null;
  outSeconds?: number | null;
  volume?: number | null;
  transition?: string | null;
}

export interface RemoveTimelineClipInput {
  projectId: string;
  timelineId: string;
  clipId: string;
}

export interface RestoreTimelineTracksInput {
  projectId: string;
  timelineId: string;
  tracksJson: string;
  summary?: string | null;
}

export interface PreviewScriptMergeInput {
  scriptId: string;
  baseVersionId: string;
  localVersionId: string;
  remoteVersionId: string;
}

export interface ScriptMergeConflict {
  field: "title" | "body";
  index: number;
  base: string;
  local: string;
  remote: string;
}

export interface ScriptMergePreview {
  scriptId: string;
  baseVersionId: string;
  localVersionId: string;
  remoteVersionId: string;
  mergedTitle: string;
  mergedBody: string;
  hasConflicts: boolean;
  conflicts: ScriptMergeConflict[];
}

export interface ApplyScriptMergeInput extends PreviewScriptMergeInput {
  mergedTitle: string;
  mergedBody: string;
  changeSummary?: string | null;
}

export interface ReviewComment {
  id: string;
  projectId: string;
  targetType: "brief" | "script" | "storyboard" | "timeline";
  targetId: string;
  body: string;
  status: "open" | "resolved";
  authorMemberId?: string | null;
  locatorJson?: string | null;
  resolvedByMemberId?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSyncConfig {
  id: string;
  projectId: string;
  endpointUrl: string | null;
  enabled: number;
  lastSyncStatus: SyncStatus;
  lastSyncMessage: string | null;
  lastSyncAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CollaborationMember {
  id: string;
  projectId: string;
  displayName: string;
  email: string;
  role: CollaborationRole;
  status: CollaborationMemberStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CollaborationEvent {
  id: string;
  projectId: string;
  actorMemberId: string | null;
  targetType: CollaborationEventTarget;
  targetId: string;
  action: CollaborationEventAction;
  summary: string;
  locatorJson: string | null;
  statusTransitionJson: string | null;
  metadataJson: string;
  createdAt: string;
}

export interface CreateProjectInput {
  name: string;
  rootPath: string;
  aspectRatio: string;
  frameRate: number;
  targetPlatform: string;
}

export interface ImportProjectInput {
  rootPath: string;
  name?: string;
  aspectRatio?: string;
  frameRate?: number;
  targetPlatform?: string;
}

export interface DeleteProjectInput {
  projectId: string;
  deleteFiles?: boolean;
}

export interface ChooseDirectoryResult {
  canceled: boolean;
  path: string | null;
}

export interface ChooseFilesResult {
  canceled: boolean;
  paths: string[];
}

export interface ChooseFileResult {
  canceled: boolean;
  path: string | null;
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

export interface DiscoveredModelInput {
  modelId: string;
  capability: AICapability;
  defaultParams?: Record<string, unknown>;
  maxDurationSeconds?: number | null;
  maxResolution?: string | null;
  priceMetadata?: Record<string, unknown>;
  enabled?: boolean;
}

export interface SyncProviderModelsResult {
  providerId: string;
  models: AIModelConfig[];
  syncedAt: string;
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
  episodeId?: string | null;
}

export interface ImportScreenplayOutlineInput {
  projectId: string;
  filePath: string;
  providerId: string;
  modelConfigId: string;
}

export interface ImportScreenplayOutlineResult {
  bible: SeriesBible;
  characters: CharacterProfile[];
  episodes: Episode[];
  scripts: ScriptDocument[];
}

export interface UpdateScriptInput {
  scriptId: string;
  title: string;
  body: string;
  changeSummary?: string;
}

export interface UpsertSeriesBibleInput {
  projectId: string;
  bibleId?: string;
  title: string;
  logline: string;
  genre: string;
  worldRules: string;
  visualStyle: string;
  narrativeTone: string;
  constraints: string;
  source?: VersionSource;
  changeSummary?: string;
}

export interface SaveCharacterInput {
  projectId: string;
  characterId?: string;
  name: string;
  roleType: CharacterProfile["roleType"];
  age: string;
  gender: string;
  identity: string;
  personality: string;
  speakingStyle: string;
  behaviorNotes: string;
  goals: string;
  appearance: string;
  wardrobe: string;
  relationships: string;
  positivePrompt: string;
  negativePrompt: string;
  referenceAssetId?: string | null;
  source?: VersionSource;
  changeSummary?: string;
}

export interface GenerateCharacterReferenceImageInput {
  projectId: string;
  characterId: string;
  providerId: string;
  modelConfigId: string;
  prompt?: string;
}

export interface ReviseSeriesBibleInput {
  bibleId: string;
  providerId: string;
  modelConfigId: string;
  instruction: string;
}

export interface ReviseCharacterInput {
  characterId: string;
  providerId: string;
  modelConfigId: string;
  instruction: string;
}

export interface ReviseEpisodeInput {
  episodeId: string;
  providerId: string;
  modelConfigId: string;
  instruction: string;
}

export interface GenerateContinuityLedgerInput {
  projectId: string;
  episodeId?: string | null;
  providerId: string;
  modelConfigId: string;
  instruction?: string;
}

export interface ConfirmVideoCandidateInput {
  projectId: string;
  jobId: string;
  timelineId: string;
}

export interface CreateReviewCommentInput {
  projectId: string;
  targetType: ReviewComment["targetType"];
  targetId: string;
  body: string;
  locator?: Record<string, unknown> | null;
  authorMemberId?: string | null;
}

export interface SaveEpisodeInput {
  projectId: string;
  episodeId?: string;
  episodeNumber: number;
  title: string;
  goal: string;
  previousRecap: string;
  participatingCharacterIds: string[];
  newCharacterNotes: string;
  keyEvents: string;
  conflict: string;
  endingState: string;
  nextImpact: string;
  source?: VersionSource;
  changeSummary?: string;
}

export interface SaveContinuityLedgerInput {
  projectId: string;
  ledgerId?: string;
  episodeId?: string | null;
  characterStates: string;
  relationshipStates: string;
  propStates: string;
  locationStates: string;
  openThreads: string;
  mustContinue: string;
  source?: VersionSource;
  changeSummary?: string;
}

export interface ReviseScriptInput {
  scriptId: string;
  providerId: string;
  modelConfigId: string;
  instruction: string;
}

export type ScriptStreamEvent =
  | { requestId: string; type: "chunk"; delta: string }
  | { requestId: string; type: "completed"; script: ScriptDocument }
  | { requestId: string; type: "failed"; message: string };

export interface GenerateStoryboardInput {
  projectId: string;
  providerId: string;
  modelConfigId: string;
  scriptId: string;
}

export interface UpdateStoryboardSceneInput {
  sceneId: string;
  title: string;
  description: string;
  shotType: string;
  cameraMove: string;
  durationSeconds: number;
  videoPrompt: string;
  audioPrompt: string;
  characterIds?: string[];
  containsFace?: boolean;
  requiresIdentityConsistency?: boolean;
  changeSummary?: string;
}

export type StoryboardStreamEvent =
  | { requestId: string; type: "chunk"; delta: string }
  | { requestId: string; type: "completed"; scenes: StoryboardScene[] }
  | { requestId: string; type: "failed"; message: string };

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
  characterId?: string;
}

export interface CreateExportJobInput {
  projectId: string;
  timelineId: string;
  outputPath: string;
  format?: string;
}

export interface SaveProjectSyncConfigInput {
  projectId: string;
  endpointUrl: string;
  authToken?: string;
  enabled: boolean;
}

export interface AddCollaborationMemberInput {
  projectId: string;
  displayName: string;
  email: string;
  role: CollaborationRole;
}

export interface AppState {
  projects: Project[];
  providers: AIProviderConfig[];
  models: AIModelConfig[];
}

export interface ProjectWorkspace {
  project: Project;
  seriesBible: SeriesBible | null;
  seriesBibleVersions: SeriesBibleVersion[];
  characters: CharacterProfile[];
  characterVersions: CharacterVersion[];
  episodes: Episode[];
  episodeVersions: EpisodeVersion[];
  continuityLedgers: ContinuityLedger[];
  continuityLedgerVersions: ContinuityLedgerVersion[];
  briefs: ProductionBrief[];
  scripts: ScriptDocument[];
  scriptVersions: ScriptVersion[];
  scenes: StoryboardScene[];
  sceneVersions: StoryboardSceneVersion[];
  assets: Asset[];
  videoJobs: VideoGenerationJob[];
  exportJobs: ExportJob[];
  timelines: Timeline[];
  comments: ReviewComment[];
  syncConfig: ProjectSyncConfig | null;
  collaborators: CollaborationMember[];
  collaborationEvents: CollaborationEvent[];
}

export interface VidCraftApi {
  getAppState(): Promise<AppState>;
  chooseDirectory(): Promise<ChooseDirectoryResult>;
  chooseFiles(): Promise<ChooseFilesResult>;
  chooseScreenplayFile(): Promise<ChooseFileResult>;
  chooseSaveFile(defaultPath?: string): Promise<ChooseSaveFileResult>;
  createProject(input: CreateProjectInput): Promise<Project>;
  importProject(input: ImportProjectInput): Promise<Project>;
  setProjectPinned(projectId: string, pinned: boolean): Promise<Project>;
  deleteProject(input: DeleteProjectInput): Promise<void>;
  getProjectWorkspace(projectId: string): Promise<ProjectWorkspace>;
  saveSeriesBible(input: UpsertSeriesBibleInput): Promise<SeriesBible>;
  reviseSeriesBible(input: ReviseSeriesBibleInput): Promise<SeriesBible>;
  confirmSeriesBibleVersion(bibleId: string, versionId: string): Promise<SeriesBible>;
  saveCharacter(input: SaveCharacterInput): Promise<CharacterProfile>;
  deleteCharacter(characterId: string): Promise<void>;
  reviseCharacter(input: ReviseCharacterInput): Promise<CharacterProfile>;
  generateCharacterReferenceImage(input: GenerateCharacterReferenceImageInput): Promise<Asset>;
  setCharacterReferenceAsset(characterId: string, assetId: string): Promise<CharacterProfile>;
  lockCharacter(characterId: string, versionId?: string): Promise<CharacterProfile>;
  saveEpisode(input: SaveEpisodeInput): Promise<Episode>;
  deleteEpisode(episodeId: string): Promise<void>;
  reviseEpisode(input: ReviseEpisodeInput): Promise<Episode>;
  confirmEpisodeVersion(episodeId: string, versionId: string): Promise<Episode>;
  saveContinuityLedger(input: SaveContinuityLedgerInput): Promise<ContinuityLedger>;
  deleteContinuityLedger(ledgerId: string): Promise<void>;
  generateContinuityLedger(input: GenerateContinuityLedgerInput): Promise<ContinuityLedger>;
  confirmContinuityLedgerVersion(ledgerId: string, versionId: string): Promise<ContinuityLedger>;
  saveProvider(input: SaveProviderInput): Promise<AIProviderConfig>;
  saveModel(input: SaveModelInput): Promise<AIModelConfig>;
  deleteModel(modelId: string): Promise<void>;
  syncProviderModels(providerId: string): Promise<SyncProviderModelsResult>;
  testProvider(providerId: string): Promise<ProviderHealthResult>;
  importScreenplayOutline(input: ImportScreenplayOutlineInput): Promise<ImportScreenplayOutlineResult>;
  generateScript(input: GenerateScriptInput): Promise<ScriptDocument>;
  generateScriptStream(input: GenerateScriptInput & { requestId: string }): Promise<ScriptDocument>;
  updateScript(input: UpdateScriptInput): Promise<ScriptDocument>;
  deleteScript(scriptId: string): Promise<void>;
  confirmScriptVersion(scriptId: string, versionId: string): Promise<ScriptDocument>;
  reviseScript(input: ReviseScriptInput & { requestId?: string }): Promise<ScriptDocument>;
  restoreScriptVersion(scriptId: string, versionId: string): Promise<ScriptDocument>;
  previewScriptMerge(input: PreviewScriptMergeInput): Promise<ScriptMergePreview>;
  applyScriptMerge(input: ApplyScriptMergeInput): Promise<ScriptDocument>;
  onScriptStreamEvent(listener: (event: ScriptStreamEvent) => void): () => void;
  generateStoryboard(input: GenerateStoryboardInput): Promise<StoryboardScene[]>;
  generateStoryboardStream(input: GenerateStoryboardInput & { requestId: string }): Promise<StoryboardScene[]>;
  updateStoryboardScene(input: UpdateStoryboardSceneInput): Promise<StoryboardScene>;
  deleteStoryboardScene(sceneId: string): Promise<void>;
  restoreStoryboardSceneVersion(sceneId: string, versionId: string): Promise<StoryboardScene>;
  onStoryboardStreamEvent(listener: (event: StoryboardStreamEvent) => void): () => void;
  importAssets(input: ImportAssetsInput): Promise<Asset[]>;
  deleteAsset(projectId: string, assetId: string): Promise<void>;
  createVideoJob(input: CreateVideoJobInput): Promise<VideoGenerationJob>;
  pollVideoJob(jobId: string): Promise<VideoGenerationJob>;
  confirmVideoCandidate(input: ConfirmVideoCandidateInput): Promise<Timeline>;
  addAssetToTimeline(input: AddAssetToTimelineInput): Promise<Timeline>;
  updateTimelineClip(input: UpdateTimelineClipInput): Promise<Timeline>;
  removeTimelineClip(input: RemoveTimelineClipInput): Promise<Timeline>;
  restoreTimelineTracks(input: RestoreTimelineTracksInput): Promise<Timeline>;
  createExportJob(input: CreateExportJobInput): Promise<ExportJob>;
  getExportJob(jobId: string): Promise<ExportJob>;
  createReviewComment(input: CreateReviewCommentInput): Promise<ReviewComment>;
  resolveReviewComment(commentId: string, memberId?: string | null): Promise<ReviewComment>;
  locateReviewComment(commentId: string): Promise<ReviewComment>;
  saveProjectSyncConfig(input: SaveProjectSyncConfigInput): Promise<ProjectSyncConfig>;
  addCollaborationMember(input: AddCollaborationMemberInput): Promise<CollaborationMember>;
  runProjectSync(projectId: string): Promise<ProjectSyncConfig>;
}
