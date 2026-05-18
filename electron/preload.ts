import { contextBridge, ipcRenderer } from "electron";
import { IPC_CHANNELS } from "../shared/ipc";
import type {
  CreateProjectInput,
  CreateExportJobInput,
  CreateVideoJobInput,
  GenerateScriptInput,
  GenerateStoryboardInput,
  ImportAssetsInput,
  SaveModelInput,
  SaveProviderInput,
  VidCraftApi
} from "../shared/types";

const api: VidCraftApi = {
  getAppState: () => ipcRenderer.invoke(IPC_CHANNELS.getAppState),
  chooseDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.chooseDirectory),
  chooseFiles: () => ipcRenderer.invoke(IPC_CHANNELS.chooseFiles),
  chooseSaveFile: (defaultPath?: string) => ipcRenderer.invoke(IPC_CHANNELS.chooseSaveFile, defaultPath),
  createProject: (input: CreateProjectInput) => ipcRenderer.invoke(IPC_CHANNELS.createProject, input),
  getProjectWorkspace: (projectId: string) => ipcRenderer.invoke(IPC_CHANNELS.getProjectWorkspace, projectId),
  saveProvider: (input: SaveProviderInput) => ipcRenderer.invoke(IPC_CHANNELS.saveProvider, input),
  saveModel: (input: SaveModelInput) => ipcRenderer.invoke(IPC_CHANNELS.saveModel, input),
  testProvider: (providerId: string) => ipcRenderer.invoke(IPC_CHANNELS.testProvider, providerId),
  generateScript: (input: GenerateScriptInput) => ipcRenderer.invoke(IPC_CHANNELS.generateScript, input),
  generateStoryboard: (input: GenerateStoryboardInput) => ipcRenderer.invoke(IPC_CHANNELS.generateStoryboard, input),
  importAssets: (input: ImportAssetsInput) => ipcRenderer.invoke(IPC_CHANNELS.importAssets, input),
  createVideoJob: (input: CreateVideoJobInput) => ipcRenderer.invoke(IPC_CHANNELS.createVideoJob, input),
  pollVideoJob: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.pollVideoJob, jobId),
  createExportJob: (input: CreateExportJobInput) => ipcRenderer.invoke(IPC_CHANNELS.createExportJob, input),
  getExportJob: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.getExportJob, jobId)
};

contextBridge.exposeInMainWorld("vidcraft", api);
