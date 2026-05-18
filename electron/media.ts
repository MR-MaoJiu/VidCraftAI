import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Asset, CreateExportJobInput, ImportAssetsInput } from "../shared/types";
import type { Repository } from "./repository";

const execFileAsync = promisify(execFile);

const imageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".tiff", ".avif"]);
const videoExtensions = new Set([".mp4", ".mov", ".m4v", ".mkv", ".webm", ".avi"]);
const audioExtensions = new Set([".mp3", ".wav", ".aac", ".flac", ".m4a", ".ogg"]);
const subtitleExtensions = new Set([".srt", ".vtt", ".ass"]);

export interface MediaServiceOptions {
  ffmpegPath?: string;
}

export class MediaService {
  private readonly ffmpegPath: string;

  constructor(private readonly repo: Repository, options: MediaServiceOptions = {}) {
    this.ffmpegPath = options.ffmpegPath ?? "ffmpeg";
  }

  async importAssets(input: ImportAssetsInput): Promise<Asset[]> {
    if (!input.filePaths.length) throw new Error("请选择至少一个素材文件。");
    this.repo.getProject(input.projectId);

    const assets: Asset[] = [];
    for (const filePath of input.filePaths) {
      const asset = await this.buildLocalAsset(input.projectId, filePath, input.type, input.license ?? null);
      assets.push(this.repo.insertAsset(asset));
    }
    return assets;
  }

  async createExportJob(input: CreateExportJobInput) {
    const outputPath = input.outputPath.trim();
    if (!outputPath) throw new Error("导出路径不能为空。");
    const format = (input.format?.trim() || path.extname(outputPath).replace(".", "") || "mp4").toLowerCase();
    const job = this.repo.createExportJob({
      projectId: input.projectId,
      timelineId: input.timelineId,
      outputPath,
      format
    });

    try {
      await this.assertFfmpegAvailable();
      return job;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.repo.updateExportJob({ ...job, status: "failed", errorLog: message });
    }
  }

  private async buildLocalAsset(
    projectId: string,
    filePath: string,
    explicitType: Asset["type"] | undefined,
    license: string | null
  ): Promise<Omit<Asset, "id" | "createdAt">> {
    const absolutePath = path.resolve(filePath);
    const fileStat = await stat(absolutePath);
    if (!fileStat.isFile()) throw new Error(`不是可导入的文件：${absolutePath}`);

    const extension = path.extname(absolutePath).toLowerCase();
    const type = explicitType ?? inferAssetType(extension);
    const metadata = {
      basename: path.basename(absolutePath),
      extension,
      sizeBytes: fileStat.size,
      createdAt: fileStat.birthtime.toISOString(),
      modifiedAt: fileStat.mtime.toISOString(),
      importedAt: new Date().toISOString()
    };

    return {
      projectId,
      type,
      source: "local",
      filePath: absolutePath,
      hash: await sha256File(absolutePath),
      metadataJson: JSON.stringify(metadata),
      license
    };
  }

  private async assertFfmpegAvailable() {
    try {
      await execFileAsync(this.ffmpegPath, ["-version"]);
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(`未检测到可用的 FFmpeg，导出任务失败：${cause}`);
    }
  }
}

function inferAssetType(extension: string): Asset["type"] {
  if (videoExtensions.has(extension)) return "video";
  if (imageExtensions.has(extension)) return "image";
  if (audioExtensions.has(extension)) return "audio";
  if (subtitleExtensions.has(extension)) return "subtitle";
  return "document";
}

function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}
