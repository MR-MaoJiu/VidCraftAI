import { app, BrowserWindow, dialog, ipcMain, protocol } from "electron";
import type { OpenDialogOptions } from "electron";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFile, stat } from "node:fs/promises";
import { IPC_CHANNELS } from "../shared/ipc";
import type { AddCollaborationMemberInput, ConfirmVideoCandidateInput, CreateExportJobInput, CreateReviewCommentInput, CreateVideoJobInput, DeleteProjectInput, GenerateCharacterReferenceImageInput, GenerateContinuityLedgerInput, GenerateScriptInput, GenerateStoryboardInput, ImportAssetsInput, ImportProjectInput, ImportScreenplayOutlineInput, ReviseCharacterInput, ReviseEpisodeInput, ReviseScriptInput, ReviseSeriesBibleInput, SaveCharacterInput, SaveContinuityLedgerInput, SaveEpisodeInput, SaveProjectSyncConfigInput, ScriptStreamEvent, StoryboardStreamEvent, UpdateScriptInput, UpdateStoryboardSceneInput, UpsertSeriesBibleInput } from "../shared/types";
import { AIService } from "./ai";
import { openDatabase } from "./db";
import { MediaService } from "./media";
import { Repository } from "./repository";
import { SyncService } from "./sync";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let mainWindow: BrowserWindow | null = null;
let repo: Repository;
let ai: AIService;
let media: MediaService;
let sync: SyncService;

const appIconPath = path.join(process.cwd(), "assets", "app-icon.png");

protocol.registerSchemesAsPrivileged([{
  scheme: "vidcraft-asset",
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true
  }
}]);

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 760,
    title: "VidCraftAI",
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.mjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  if (!app.isPackaged) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL ?? process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173");
  } else {
    void mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

app.whenReady().then(() => {
  if (process.platform === "darwin" && app.dock) app.dock.setIcon(appIconPath);
  repo = new Repository(openDatabase());
  ai = new AIService(repo);
  media = new MediaService(repo);
  sync = new SyncService(repo);
  registerAssetProtocol();
  registerIpc();
  createWindow();
}).catch((error) => {
  console.error("VidCraftAI 主进程初始化失败：", error);
  app.quit();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

function registerAssetProtocol() {
  protocol.handle("vidcraft-asset", async (request) => {
    try {
      const url = new URL(request.url);
      const assetId = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
      if (!assetId || url.hostname !== "preview") return new Response("Not Found", { status: 404 });
      const asset = repo.getAsset(assetId);
      const mimeType = mimeTypeForAssetPath(asset.filePath);
      const range = request.headers.get("range");
      if (range?.startsWith("bytes=") && mimeType.startsWith("video/")) {
        const fileStat = await stat(asset.filePath);
        const match = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), fileStat.size - 1) : fileStat.size - 1;
          if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < fileStat.size) {
            const bytes = await readFile(asset.filePath);
            const chunk = bytes.subarray(start, end + 1);
            return new Response(chunk, {
              status: 206,
              headers: {
                "Content-Type": mimeType,
                "Content-Length": String(chunk.byteLength),
                "Content-Range": `bytes ${start}-${end}/${fileStat.size}`,
                "Accept-Ranges": "bytes",
                "Cache-Control": "no-store"
              }
            });
          }
        }
        return new Response("Requested Range Not Satisfiable", {
          status: 416,
          headers: {
            "Content-Range": `bytes */${fileStat.size}`,
            "Accept-Ranges": "bytes"
          }
        });
      }
      const bytes = await readFile(asset.filePath);
      return new Response(bytes, {
        headers: {
          "Content-Type": mimeType,
          "Content-Length": String(bytes.byteLength),
          "Accept-Ranges": mimeType.startsWith("video/") ? "bytes" : "none",
          "Cache-Control": "no-store"
        }
      });
    } catch (error) {
      return new Response(error instanceof Error ? error.message : "Asset preview failed", { status: 404 });
    }
  });
}

function mimeTypeForAssetPath(filePath: string) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".mp4" || ext === ".m4v") return "video/mp4";
  if (ext === ".mov") return "video/quicktime";
  if (ext === ".webm") return "video/webm";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".aac") return "audio/aac";
  if (ext === ".srt") return "application/x-subrip";
  if (ext === ".vtt") return "text/vtt";
  return "application/octet-stream";
}

function registerIpc() {
  ipcMain.handle(IPC_CHANNELS.getAppState, () => ({
    projects: repo.getProjects(),
    providers: repo.getProviders(),
    models: repo.getModels()
  }));

  ipcMain.handle(IPC_CHANNELS.chooseDirectory, async () => {
    const options: OpenDialogOptions = {
      title: "选择项目父级目录",
      properties: ["openDirectory", "createDirectory"]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    return {
      canceled: result.canceled,
      path: result.canceled ? null : result.filePaths[0] ?? null
    };
  });

  ipcMain.handle(IPC_CHANNELS.chooseFiles, async () => {
    const options: OpenDialogOptions = {
      title: "选择本地文件",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "媒体素材", extensions: ["mp4", "mov", "m4v", "mkv", "webm", "avi", "mp3", "wav", "aac", "flac", "m4a", "jpg", "jpeg", "png", "webp", "gif", "srt", "vtt", "ass"] },
        { name: "剧本文本", extensions: ["txt", "md", "markdown", "fountain", "fdx", "fdxt", "json"] },
        { name: "所有文件", extensions: ["*"] }
      ]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    return {
      canceled: result.canceled,
      paths: result.canceled ? [] : result.filePaths
    };
  });

  ipcMain.handle(IPC_CHANNELS.chooseScreenplayFile, async () => {
    const options: OpenDialogOptions = {
      title: "选择剧本文件",
      properties: ["openFile"],
      filters: [
        { name: "剧本文本", extensions: ["txt", "md", "markdown", "fountain", "fdx", "fdxt", "json", "csv", "rtf"] },
        { name: "所有文件", extensions: ["*"] }
      ]
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    return {
      canceled: result.canceled,
      path: result.canceled ? null : result.filePaths[0] ?? null
    };
  });

  ipcMain.handle(IPC_CHANNELS.chooseSaveFile, async (_event, defaultPath?: string) => {
    const result = mainWindow
      ? await dialog.showSaveDialog(mainWindow, {
        title: "选择导出视频路径",
        defaultPath,
        filters: [{ name: "MP4 视频", extensions: ["mp4"] }]
      })
      : await dialog.showSaveDialog({
        title: "选择导出视频路径",
        defaultPath,
        filters: [{ name: "MP4 视频", extensions: ["mp4"] }]
      });
    return {
      canceled: result.canceled,
      path: result.canceled ? null : result.filePath ?? null
    };
  });

  ipcMain.handle(IPC_CHANNELS.createProject, (_event, input) => repo.createProject(input));
  ipcMain.handle(IPC_CHANNELS.importProject, (_event, input: ImportProjectInput) => repo.importProject(input));
  ipcMain.handle(IPC_CHANNELS.setProjectPinned, (_event, projectId: string, pinned: boolean) => repo.setProjectPinned(projectId, pinned));
  ipcMain.handle(IPC_CHANNELS.deleteProject, (_event, input: DeleteProjectInput) => repo.deleteProject(input));
  ipcMain.handle(IPC_CHANNELS.getProjectWorkspace, (_event, projectId) => repo.getProjectWorkspace(projectId));
  ipcMain.handle(IPC_CHANNELS.saveSeriesBible, (_event, input: UpsertSeriesBibleInput) => repo.saveSeriesBible(input));
  ipcMain.handle(IPC_CHANNELS.reviseSeriesBible, (_event, input: ReviseSeriesBibleInput) => ai.reviseSeriesBible(input));
  ipcMain.handle(IPC_CHANNELS.confirmSeriesBibleVersion, (_event, bibleId: string, versionId: string) => repo.confirmSeriesBibleVersion(bibleId, versionId));
  ipcMain.handle(IPC_CHANNELS.saveCharacter, (_event, input: SaveCharacterInput) => repo.saveCharacter(input));
  ipcMain.handle(IPC_CHANNELS.deleteCharacter, (_event, characterId: string) => repo.deleteCharacter(characterId));
  ipcMain.handle(IPC_CHANNELS.reviseCharacter, (_event, input: ReviseCharacterInput) => ai.reviseCharacter(input));
  ipcMain.handle(IPC_CHANNELS.generateCharacterReferenceImage, (_event, input: GenerateCharacterReferenceImageInput) => ai.generateCharacterReferenceImage(input));
  ipcMain.handle(IPC_CHANNELS.setCharacterReferenceAsset, (_event, characterId: string, assetId: string) => repo.setCharacterReferenceAsset(characterId, assetId));
  ipcMain.handle(IPC_CHANNELS.lockCharacter, (_event, characterId: string, versionId?: string) => repo.lockCharacter(characterId, versionId));
  ipcMain.handle(IPC_CHANNELS.saveEpisode, (_event, input: SaveEpisodeInput) => repo.saveEpisode(input));
  ipcMain.handle(IPC_CHANNELS.deleteEpisode, (_event, episodeId: string) => repo.deleteEpisode(episodeId));
  ipcMain.handle(IPC_CHANNELS.reviseEpisode, (_event, input: ReviseEpisodeInput) => ai.reviseEpisode(input));
  ipcMain.handle(IPC_CHANNELS.confirmEpisodeVersion, (_event, episodeId: string, versionId: string) => repo.confirmEpisodeVersion(episodeId, versionId));
  ipcMain.handle(IPC_CHANNELS.saveContinuityLedger, (_event, input: SaveContinuityLedgerInput) => repo.saveContinuityLedger(input));
  ipcMain.handle(IPC_CHANNELS.deleteContinuityLedger, (_event, ledgerId: string) => repo.deleteContinuityLedger(ledgerId));
  ipcMain.handle(IPC_CHANNELS.generateContinuityLedger, (_event, input: GenerateContinuityLedgerInput) => ai.generateContinuityLedger(input));
  ipcMain.handle(IPC_CHANNELS.confirmContinuityLedgerVersion, (_event, ledgerId: string, versionId: string) => repo.confirmContinuityLedgerVersion(ledgerId, versionId));
  ipcMain.handle(IPC_CHANNELS.saveProvider, (_event, input) => repo.saveProvider(input));
  ipcMain.handle(IPC_CHANNELS.saveModel, (_event, input) => repo.saveModel(input));
  ipcMain.handle(IPC_CHANNELS.deleteModel, (_event, modelId: string) => repo.deleteModel(modelId));
  ipcMain.handle(IPC_CHANNELS.syncProviderModels, (_event, providerId) => ai.syncProviderModels(providerId));
  ipcMain.handle(IPC_CHANNELS.testProvider, (_event, providerId) => ai.testProvider(providerId));
  ipcMain.handle(IPC_CHANNELS.importScreenplayOutline, (_event, input: ImportScreenplayOutlineInput) => ai.importScreenplayOutline(input));
  ipcMain.handle(IPC_CHANNELS.generateScript, (_event, input) => ai.generateScript(input));
  ipcMain.handle(IPC_CHANNELS.generateScriptStream, async (event, input: GenerateScriptInput & { requestId?: string }) => {
    const requestId = input.requestId ?? randomUUID();
    const send = (payload: ScriptStreamEvent) => event.sender.send(IPC_CHANNELS.scriptStreamEvent, payload);
    try {
      const script = await ai.generateScriptStream(input, (delta) => send({ requestId, type: "chunk", delta }));
      send({ requestId, type: "completed", script });
      return script;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      send({ requestId, type: "failed", message });
      throw error;
    }
  });
  ipcMain.handle(IPC_CHANNELS.updateScript, (_event, input: UpdateScriptInput) => repo.updateScript(input));
  ipcMain.handle(IPC_CHANNELS.deleteScript, (_event, scriptId: string) => repo.deleteScript(scriptId));
  ipcMain.handle(IPC_CHANNELS.confirmScriptVersion, (_event, scriptId: string, versionId: string) => repo.confirmScriptVersion(scriptId, versionId));
  ipcMain.handle(IPC_CHANNELS.reviseScript, async (event, input: ReviseScriptInput & { requestId?: string }) => {
    const requestId = input.requestId ?? randomUUID();
    const send = (payload: ScriptStreamEvent) => event.sender.send(IPC_CHANNELS.scriptStreamEvent, payload);
    try {
      const script = await ai.reviseScript(input, input.requestId ? (delta) => send({ requestId, type: "chunk", delta }) : undefined);
      send({ requestId, type: "completed", script });
      return script;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      send({ requestId, type: "failed", message });
      throw error;
    }
  });
  ipcMain.handle(IPC_CHANNELS.restoreScriptVersion, (_event, scriptId: string, versionId: string) => repo.restoreScriptVersion(scriptId, versionId));
  ipcMain.handle(IPC_CHANNELS.previewScriptMerge, (_event, input) => repo.previewScriptMerge(input));
  ipcMain.handle(IPC_CHANNELS.applyScriptMerge, (_event, input) => repo.applyScriptMerge(input));
  ipcMain.handle(IPC_CHANNELS.generateStoryboard, (_event, input) => ai.generateStoryboard(input));
  ipcMain.handle(IPC_CHANNELS.generateStoryboardStream, async (event, input: GenerateStoryboardInput & { requestId?: string }) => {
    const requestId = input.requestId ?? randomUUID();
    const send = (payload: StoryboardStreamEvent) => event.sender.send(IPC_CHANNELS.storyboardStreamEvent, payload);
    try {
      const scenes = await ai.generateStoryboardStream(input, (delta) => send({ requestId, type: "chunk", delta }));
      send({ requestId, type: "completed", scenes });
      return scenes;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      send({ requestId, type: "failed", message });
      throw error;
    }
  });
  ipcMain.handle(IPC_CHANNELS.updateStoryboardScene, (_event, input: UpdateStoryboardSceneInput) => repo.updateStoryboardScene(input));
  ipcMain.handle(IPC_CHANNELS.deleteStoryboardScene, (_event, sceneId: string) => repo.deleteStoryboardScene(sceneId));
  ipcMain.handle(IPC_CHANNELS.restoreStoryboardSceneVersion, (_event, sceneId: string, versionId: string) => repo.restoreStoryboardSceneVersion(sceneId, versionId));
  ipcMain.handle(IPC_CHANNELS.importAssets, (_event, input: ImportAssetsInput) => media.importAssets(input));
  ipcMain.handle(IPC_CHANNELS.deleteAsset, (_event, projectId: string, assetId: string) => repo.deleteAsset(projectId, assetId));
  ipcMain.handle(IPC_CHANNELS.createVideoJob, async (_event, input: CreateVideoJobInput) => {
    const scene = repo.getScene(input.sceneId);
    const model = repo.getModel(input.modelConfigId);
    if (model.capability !== "video" || !model.enabled) {
      throw new Error("请选择已启用的视频模型。");
    }
    const provider = repo.getProvider(model.providerId);
    const modelParams = JSON.parse(model.defaultParamsJson || "{}") as { supportsReferenceImages?: boolean };
    const supportsReferenceImages = modelParams.supportsReferenceImages
      || (provider.kind === "zhipu" && model.modelId.toLowerCase().includes("cogvideo"))
      || ((provider.kind === "jimeng" || provider.kind === "volcengine") && model.modelId.toLowerCase().includes("seedance"));
    if (scene.containsFace && scene.requiresIdentityConsistency && !supportsReferenceImages) {
      throw new Error("该镜头包含需要保持一致的人脸角色，请选择支持参考图的视频模型，并在模型默认参数中设置 supportsReferenceImages=true。");
    }
    const job = repo.createVideoJob({
      projectId: input.projectId,
      sceneId: input.sceneId,
      providerId: input.providerId,
      modelId: model.modelId,
      prompt: scene.videoPrompt,
      durationSeconds: scene.durationSeconds,
      aspectRatio: repo.getProjectWorkspace(input.projectId).project.aspectRatio
    });
    return ai.startVideoJob(job);
  });
  ipcMain.handle(IPC_CHANNELS.pollVideoJob, (_event, jobId) => ai.pollVideoJob(repo.getVideoJob(jobId)));
  ipcMain.handle(IPC_CHANNELS.confirmVideoCandidate, (_event, input: ConfirmVideoCandidateInput) => repo.confirmVideoCandidate(input));
  ipcMain.handle(IPC_CHANNELS.addAssetToTimeline, (_event, input) => repo.addAssetToTimeline(input));
  ipcMain.handle(IPC_CHANNELS.updateTimelineClip, (_event, input) => repo.updateTimelineClip(input));
  ipcMain.handle(IPC_CHANNELS.removeTimelineClip, (_event, input) => repo.removeTimelineClip(input));
  ipcMain.handle(IPC_CHANNELS.restoreTimelineTracks, (_event, input) => repo.restoreTimelineTracks(input));
  ipcMain.handle(IPC_CHANNELS.createExportJob, (_event, input: CreateExportJobInput) => media.createExportJob(input));
  ipcMain.handle(IPC_CHANNELS.getExportJob, (_event, jobId) => repo.getExportJob(jobId));
  ipcMain.handle(IPC_CHANNELS.createReviewComment, (_event, input: CreateReviewCommentInput) => repo.createReviewComment(input));
  ipcMain.handle(IPC_CHANNELS.resolveReviewComment, (_event, commentId: string, memberId?: string | null) => repo.resolveReviewComment(commentId, memberId));
  ipcMain.handle(IPC_CHANNELS.locateReviewComment, (_event, commentId: string) => repo.locateReviewComment(commentId));
  ipcMain.handle(IPC_CHANNELS.saveProjectSyncConfig, (_event, input: SaveProjectSyncConfigInput) => repo.saveProjectSyncConfig(input));
  ipcMain.handle(IPC_CHANNELS.addCollaborationMember, (_event, input: AddCollaborationMemberInput) => repo.addCollaborationMember(input));
  ipcMain.handle(IPC_CHANNELS.runProjectSync, (_event, projectId) => sync.runProjectSync(projectId));
}
