import { app, BrowserWindow, dialog, ipcMain } from "electron";
import type { OpenDialogOptions } from "electron";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { IPC_CHANNELS } from "../shared/ipc";
import type { AddCollaborationMemberInput, CreateExportJobInput, CreateVideoJobInput, GenerateScriptInput, GenerateStoryboardInput, ImportAssetsInput, ImportProjectInput, ReviseScriptInput, SaveProjectSyncConfigInput, ScriptStreamEvent, StoryboardStreamEvent, UpdateScriptInput, UpdateStoryboardSceneInput } from "../shared/types";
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 760,
    title: "VidCraftAI",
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
  repo = new Repository(openDatabase());
  ai = new AIService(repo);
  media = new MediaService(repo);
  sync = new SyncService(repo);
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
      title: "选择本地素材",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "媒体素材", extensions: ["mp4", "mov", "m4v", "mkv", "webm", "avi", "mp3", "wav", "aac", "flac", "m4a", "jpg", "jpeg", "png", "webp", "gif", "srt", "vtt", "ass"] },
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
  ipcMain.handle(IPC_CHANNELS.getProjectWorkspace, (_event, projectId) => repo.getProjectWorkspace(projectId));
  ipcMain.handle(IPC_CHANNELS.saveProvider, (_event, input) => repo.saveProvider(input));
  ipcMain.handle(IPC_CHANNELS.saveModel, (_event, input) => repo.saveModel(input));
  ipcMain.handle(IPC_CHANNELS.syncProviderModels, (_event, providerId) => ai.syncProviderModels(providerId));
  ipcMain.handle(IPC_CHANNELS.testProvider, (_event, providerId) => ai.testProvider(providerId));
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
  ipcMain.handle(IPC_CHANNELS.importAssets, (_event, input: ImportAssetsInput) => media.importAssets(input));
  ipcMain.handle(IPC_CHANNELS.createVideoJob, async (_event, input: CreateVideoJobInput) => {
    const scene = repo.getScene(input.sceneId);
    const model = repo.getModel(input.modelConfigId);
    if (model.capability !== "video" || !model.enabled) {
      throw new Error("请选择已启用的视频模型。");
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
  ipcMain.handle(IPC_CHANNELS.createExportJob, (_event, input: CreateExportJobInput) => media.createExportJob(input));
  ipcMain.handle(IPC_CHANNELS.getExportJob, (_event, jobId) => repo.getExportJob(jobId));
  ipcMain.handle(IPC_CHANNELS.saveProjectSyncConfig, (_event, input: SaveProjectSyncConfigInput) => repo.saveProjectSyncConfig(input));
  ipcMain.handle(IPC_CHANNELS.addCollaborationMember, (_event, input: AddCollaborationMemberInput) => repo.addCollaborationMember(input));
  ipcMain.handle(IPC_CHANNELS.runProjectSync, (_event, projectId) => sync.runProjectSync(projectId));
}
