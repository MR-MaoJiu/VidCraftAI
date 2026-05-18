import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import { IPC_CHANNELS } from "../shared/ipc";
import type {
  CreateProjectInput,
  CreateExportJobInput,
  CreateVideoJobInput,
  GenerateScriptInput,
  GenerateStoryboardInput,
  AddCollaborationMemberInput,
  ImportProjectInput,
  ImportAssetsInput,
  ReviseScriptInput,
  SaveModelInput,
  SaveProjectSyncConfigInput,
  SaveProviderInput,
  ScriptStreamEvent,
  StoryboardStreamEvent,
  UpdateStoryboardSceneInput,
  UpdateScriptInput,
  VidCraftApi
} from "../shared/types";

const api: VidCraftApi = {
  getAppState: () => ipcRenderer.invoke(IPC_CHANNELS.getAppState),
  chooseDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.chooseDirectory),
  chooseFiles: () => ipcRenderer.invoke(IPC_CHANNELS.chooseFiles),
  chooseSaveFile: (defaultPath?: string) => ipcRenderer.invoke(IPC_CHANNELS.chooseSaveFile, defaultPath),
  createProject: (input: CreateProjectInput) => ipcRenderer.invoke(IPC_CHANNELS.createProject, input),
  importProject: (input: ImportProjectInput) => ipcRenderer.invoke(IPC_CHANNELS.importProject, input),
  getProjectWorkspace: (projectId: string) => ipcRenderer.invoke(IPC_CHANNELS.getProjectWorkspace, projectId),
  saveProvider: (input: SaveProviderInput) => ipcRenderer.invoke(IPC_CHANNELS.saveProvider, input),
  saveModel: (input: SaveModelInput) => ipcRenderer.invoke(IPC_CHANNELS.saveModel, input),
  syncProviderModels: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.syncProviderModels, providerId),
  testProvider: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.testProvider, providerId),
  generateScript: (input: GenerateScriptInput) => ipcRenderer.invoke(IPC_CHANNELS.generateScript, input),
  generateScriptStream: (input: GenerateScriptInput & { requestId: string }) => ipcRenderer.invoke(IPC_CHANNELS.generateScriptStream, input),
  updateScript: (input: UpdateScriptInput) => ipcRenderer.invoke(IPC_CHANNELS.updateScript, input),
  reviseScript: (input: ReviseScriptInput & { requestId?: string }) => ipcRenderer.invoke(IPC_CHANNELS.reviseScript, input),
  restoreScriptVersion: (scriptId: string, versionId: string) => ipcRenderer.invoke(IPC_CHANNELS.restoreScriptVersion, scriptId, versionId),
  onScriptStreamEvent: (listener: (event: ScriptStreamEvent) => void) => {
    const handler = (_event: IpcRendererEvent, payload: ScriptStreamEvent) => listener(payload);
    ipcRenderer.on(IPC_CHANNELS.scriptStreamEvent, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.scriptStreamEvent, handler);
  },
  generateStoryboard: (input: GenerateStoryboardInput) => ipcRenderer.invoke(IPC_CHANNELS.generateStoryboard, input),
  generateStoryboardStream: (input: GenerateStoryboardInput & { requestId: string }) => ipcRenderer.invoke(IPC_CHANNELS.generateStoryboardStream, input),
  updateStoryboardScene: (input: UpdateStoryboardSceneInput) => ipcRenderer.invoke(IPC_CHANNELS.updateStoryboardScene, input),
  onStoryboardStreamEvent: (listener: (event: StoryboardStreamEvent) => void) => {
    const handler = (_event: IpcRendererEvent, payload: StoryboardStreamEvent) => listener(payload);
    ipcRenderer.on(IPC_CHANNELS.storyboardStreamEvent, handler);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.storyboardStreamEvent, handler);
  },
  importAssets: (input: ImportAssetsInput) => ipcRenderer.invoke(IPC_CHANNELS.importAssets, input),
  createVideoJob: (input: CreateVideoJobInput) => ipcRenderer.invoke(IPC_CHANNELS.createVideoJob, input),
  pollVideoJob: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.pollVideoJob, jobId),
  createExportJob: (input: CreateExportJobInput) => ipcRenderer.invoke(IPC_CHANNELS.createExportJob, input),
  getExportJob: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.getExportJob, jobId),
  saveProjectSyncConfig: (input: SaveProjectSyncConfigInput) => ipcRenderer.invoke(IPC_CHANNELS.saveProjectSyncConfig, input),
  addCollaborationMember: (input: AddCollaborationMemberInput) => ipcRenderer.invoke(IPC_CHANNELS.addCollaborationMember, input),
  runProjectSync: (projectId: string) => ipcRenderer.invoke(IPC_CHANNELS.runProjectSync, projectId)
};

contextBridge.exposeInMainWorld("vidcraft", api);
