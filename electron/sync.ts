import { decryptSecret } from "./crypto";
import type { Repository } from "./repository";

export class SyncService {
  constructor(private readonly repo: Repository) {}

  async runProjectSync(projectId: string) {
    const config = this.repo.getProjectSyncConfig(projectId);
    if (!config || !config.enabled || !config.endpointUrl) {
      return this.repo.recordProjectSyncResult(projectId, "failed", "请先配置并启用云同步端点。");
    }

    const workspace = this.repo.getProjectWorkspace(projectId);
    const token = decryptSecret(this.repo.getProjectSyncSecret(projectId));
    const payload = {
      project: workspace.project,
      collaborators: workspace.collaborators,
      events: workspace.collaborationEvents,
      summary: {
        scripts: workspace.scripts.length,
        scriptVersions: workspace.scriptVersions.length,
        scenes: workspace.scenes.length,
        sceneVersions: workspace.sceneVersions.length,
        assets: workspace.assets.length,
        videoJobs: workspace.videoJobs.length,
        exportJobs: workspace.exportJobs.length,
        comments: workspace.comments.length
      }
    };

    try {
      const response = await fetch(config.endpointUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        const message = await response.text().catch(() => "");
        throw new Error(`云同步端点返回 ${response.status}${message ? `：${message.slice(0, 160)}` : ""}`);
      }
      return this.repo.recordProjectSyncResult(projectId, "ok", "云同步完成。");
    } catch (error) {
      return this.repo.recordProjectSyncResult(projectId, "failed", error instanceof Error ? error.message : String(error));
    }
  }
}
