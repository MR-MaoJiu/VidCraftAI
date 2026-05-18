export const IPC_CHANNELS = {
  getAppState: "app:get-state",
  chooseDirectory: "system:choose-directory",
  chooseFiles: "system:choose-files",
  chooseSaveFile: "system:choose-save-file",
  createProject: "project:create",
  getProjectWorkspace: "project:get-workspace",
  saveProvider: "ai:save-provider",
  saveModel: "ai:save-model",
  testProvider: "ai:test-provider",
  generateScript: "ai:generate-script",
  generateStoryboard: "ai:generate-storyboard",
  importAssets: "asset:import",
  createVideoJob: "ai:create-video-job",
  pollVideoJob: "ai:poll-video-job",
  createExportJob: "export:create-job",
  getExportJob: "export:get-job"
} as const;
