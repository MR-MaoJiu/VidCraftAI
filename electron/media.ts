import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Asset, CreateExportJobInput, ImportAssetsInput } from "../shared/types";
import { timelineTransitionDurationSeconds, timelineTransitionFfmpegName } from "../shared/timelineTransitions";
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
    const project = this.repo.getProject(input.projectId);
    const character = input.characterId ? this.repo.getCharacter(input.characterId) : null;
    if (character && character.projectId !== input.projectId) throw new Error("角色不属于当前项目。");
    if (character && input.type && input.type !== "image") throw new Error("角色参考图只能导入图片素材。");

    const assets: Asset[] = [];
    for (const filePath of input.filePaths) {
      const asset = await this.buildLocalAsset(input.projectId, filePath, input.type, input.license ?? null, character, project.rootPath);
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
      return await this.renderTimelineExport(job.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return this.repo.updateExportJob({ ...job, status: "failed", errorLog: message });
    }
  }

  private async renderTimelineExport(jobId: string) {
    const job = this.repo.getExportJob(jobId);
    const timeline = this.repo.getTimeline(job.timelineId);
    const timelinePlan = collectTimelineClips(timeline.tracksJson, (assetId) => this.repo.getAsset(assetId));
    if (timelinePlan.video.length === 0) throw new Error("时间线没有可导出的视频片段。");

    const outputDir = path.dirname(job.outputPath);
    await mkdir(outputDir, { recursive: true });
    const args = timelinePlan.audio.length > 0 || timelinePlan.subtitles.length > 0 || timelinePlan.video.some((clip) => clip.type === "image" || clip.transition)
      ? buildFilterRenderArgs(timelinePlan, job.outputPath)
      : await buildConcatRenderArgs(timelinePlan.video, outputDir, job.outputPath);

    const running = this.repo.updateExportJob({ ...job, status: "running", errorLog: null });
    try {
      await execFileAsync(this.ffmpegPath, args);
      return this.repo.updateExportJob({ ...running, status: "succeeded", errorLog: null });
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(`FFmpeg 导出失败：${cause}`);
    }
  }

  private async buildLocalAsset(
    projectId: string,
    filePath: string,
    explicitType: Asset["type"] | undefined,
    license: string | null,
    character: { id: string; name: string } | null,
    projectRootPath: string
  ): Promise<Omit<Asset, "id" | "createdAt">> {
    const absolutePath = path.resolve(filePath);
    const fileStat = await stat(absolutePath);
    if (!fileStat.isFile()) throw new Error(`不是可导入的文件：${absolutePath}`);

    const extension = path.extname(absolutePath).toLowerCase();
    const type = explicitType ?? inferAssetType(extension);
    if (character && type !== "image") throw new Error("角色参考图只能导入图片素材。");
    const storedPath = character ? await copyCharacterReferenceImage(projectRootPath, character.name, absolutePath, extension) : absolutePath;
    const storedStat = character ? await stat(storedPath) : fileStat;
    const metadata = {
      basename: path.basename(storedPath),
      originalBasename: path.basename(absolutePath),
      originalPath: character ? absolutePath : undefined,
      extension,
      sizeBytes: storedStat.size,
      createdAt: storedStat.birthtime.toISOString(),
      modifiedAt: storedStat.mtime.toISOString(),
      assetRole: character ? "character_reference" : undefined,
      linkedCharacterId: character?.id,
      importedAt: new Date().toISOString()
    };

    return {
      projectId,
      type,
      source: "local",
      filePath: storedPath,
      hash: await sha256File(storedPath),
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

async function copyCharacterReferenceImage(projectRootPath: string, characterName: string, sourcePath: string, extension: string) {
  const directory = path.join(projectRootPath, "assets", "characters");
  await mkdir(directory, { recursive: true });
  const fileName = `${sanitizeCharacterFileName(characterName)}-${Date.now()}${extension || ".png"}`;
  const targetPath = path.join(directory, fileName);
  await copyFile(sourcePath, targetPath);
  return targetPath;
}

function sanitizeCharacterFileName(name: string) {
  return name.replace(/[^\w\u4e00-\u9fa5-]+/g, "_") || "character";
}

type RenderClip = {
  type: "video" | "image" | "audio" | "subtitle";
  filePath: string;
  startSeconds: number;
  durationSeconds: number;
  inSeconds: number;
  outSeconds: number;
  volume: number;
  transition: string;
};

type TimelineRenderPlan = {
  video: RenderClip[];
  audio: RenderClip[];
  subtitles: RenderClip[];
};

async function buildConcatRenderArgs(videoClips: RenderClip[], outputDir: string, outputPath: string) {
    const listPath = path.join(outputDir, `.vidcraft-concat-${randomUUID()}.txt`);
    await writeFile(listPath, videoClips.map((clip) => {
      const lines = [`file '${escapeFfmpegConcatPath(clip.filePath)}'`];
      if (clip.inSeconds > 0) lines.push(`inpoint ${clip.inSeconds}`);
      if (clip.outSeconds > clip.inSeconds) lines.push(`outpoint ${clip.outSeconds}`);
      return lines.join("\n");
    }).join("\n"));
  return ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", outputPath];
}

function buildFilterRenderArgs(plan: TimelineRenderPlan, outputPath: string) {
  const args = ["-y"];
  const videoLabels: string[] = [];
  const audioLabels: string[] = [];
  const filters: string[] = [];
  let inputIndex = 0;

  for (const clip of plan.video) {
    if (clip.type === "image") {
      args.push("-loop", "1", "-t", String(clipPlaybackDuration(clip)), "-i", clip.filePath);
    } else {
      args.push("-ss", String(clip.inSeconds), "-t", String(clipPlaybackDuration(clip)), "-i", clip.filePath);
    }
    filters.push(`[${inputIndex}:v:0]setpts=PTS-STARTPTS,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,settb=AVTB,format=yuv420p[v${videoLabels.length}]`);
    videoLabels.push(`[v${videoLabels.length}]`);
    inputIndex += 1;
  }

  for (const clip of plan.audio) {
    args.push("-ss", String(clip.inSeconds), "-t", String(Math.max(0.1, clip.outSeconds - clip.inSeconds)), "-i", clip.filePath);
    const delay = Math.round(clip.startSeconds * 1000);
    filters.push(`[${inputIndex}:a:0]asetpts=PTS-STARTPTS,adelay=${delay}|${delay},volume=${clip.volume}[a${audioLabels.length}]`);
    audioLabels.push(`[a${audioLabels.length}]`);
    inputIndex += 1;
  }

  const videoOutputLabel = plan.subtitles.length > 0 ? "[vbase]" : "[vout]";
  const hasVideoTransition = plan.video.length > 1 && plan.video.some((clip, index) => index < plan.video.length - 1 && Boolean(timelineTransitionFfmpegName(clip.transition)))
    || plan.video.some((clip, index) => index > 0 && Boolean(timelineTransitionFfmpegName(clip.transition)));
  if (hasVideoTransition) {
    filters.push(buildVideoTransitionFilter(plan.video, videoLabels, videoOutputLabel));
  } else {
    filters.push(`${videoLabels.join("")}concat=n=${videoLabels.length}:v=1:a=0${videoOutputLabel}`);
  }
  if (plan.subtitles.length > 0) {
    filters.push(`[vbase]subtitles='${escapeFilterPath(plan.subtitles[0].filePath)}'[vout]`);
  }
  if (audioLabels.length > 0) {
    filters.push(`${audioLabels.join("")}amix=inputs=${audioLabels.length}:duration=longest:dropout_transition=0[aout]`);
  }

  args.push("-filter_complex", filters.join(";"), "-map", "[vout]");
  if (audioLabels.length > 0) args.push("-map", "[aout]");
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p");
  if (audioLabels.length > 0) args.push("-c:a", "aac");
  args.push("-shortest", outputPath);
  return args;
}

function buildVideoTransitionFilter(videoClips: RenderClip[], videoLabels: string[], outputLabel: string) {
  const parts: string[] = [];
  let previousLabel = videoLabels[0];
  let previousDuration = clipPlaybackDuration(videoClips[0]);
  for (let index = 1; index < videoClips.length; index += 1) {
    const transition = timelineBoundaryFfmpegTransition(videoClips[index - 1], videoClips[index], index);
    const nextLabel = index === videoClips.length - 1 ? outputLabel : `[vx${index}]`;
    if (!transition) {
      parts.push(`${previousLabel}${videoLabels[index]}concat=n=2:v=1:a=0${nextLabel}`);
      previousDuration += clipPlaybackDuration(videoClips[index]);
      previousLabel = nextLabel;
      continue;
    }
    const duration = Math.min(timelineTransitionDurationSeconds, previousDuration / 2, clipPlaybackDuration(videoClips[index]) / 2);
    const offset = Math.max(0, previousDuration - duration);
    parts.push(`${previousLabel}${videoLabels[index]}xfade=transition=${transition}:duration=${roundFilterNumber(duration)}:offset=${roundFilterNumber(offset)}${nextLabel}`);
    previousLabel = nextLabel;
    previousDuration = previousDuration + clipPlaybackDuration(videoClips[index]) - duration;
  }
  return parts.join(";");
}

function timelineBoundaryFfmpegTransition(from: RenderClip, to: RenderClip, boundaryIndex: number) {
  return timelineTransitionFfmpegName(to.transition) ?? (boundaryIndex === 1 ? timelineTransitionFfmpegName(from.transition) : null);
}

function clipPlaybackDuration(clip: RenderClip) {
  return Math.max(0.1, clip.outSeconds - clip.inSeconds);
}

function roundFilterNumber(value: number) {
  return Number(value.toFixed(3));
}

function collectTimelineClips(tracksJson: string, getAsset: (assetId: string) => Asset): TimelineRenderPlan {
  const plan: TimelineRenderPlan = { video: [], audio: [], subtitles: [] };
  try {
    const tracks = JSON.parse(tracksJson) as Array<{ type?: string; clips?: Array<Record<string, unknown>> }>;
    if (!Array.isArray(tracks)) return plan;
    for (const track of tracks) {
      const clips = Array.isArray(track.clips) ? track.clips : [];
      for (const clip of clips) {
        const assetId = String(clip.assetId ?? "");
        if (!assetId) throw new Error("时间线片段缺少素材 ID。");
        const asset = getAsset(assetId);
        const durationSeconds = normalizeSeconds(clip.durationSeconds, 0);
        const inSeconds = normalizeSeconds(clip.inSeconds, 0);
        const outSeconds = normalizeSeconds(clip.outSeconds, inSeconds + durationSeconds);
        const renderClip: RenderClip = {
          type: asset.type === "image" ? "image" : asset.type === "audio" ? "audio" : asset.type === "subtitle" ? "subtitle" : "video",
          filePath: asset.filePath,
          startSeconds: normalizeSeconds(clip.startSeconds, 0),
          durationSeconds,
          inSeconds,
          outSeconds: Math.max(inSeconds + 0.1, outSeconds),
          volume: Math.min(2, normalizeSeconds(clip.volume, 1)),
          transition: String(clip.transition ?? "")
        };
        if (track.type === "video" && (asset.type === "video" || asset.type === "image")) plan.video.push(renderClip);
        if ((track.type === "audio" || track.type === "voiceover") && asset.type === "audio") plan.audio.push(renderClip);
        if (track.type === "subtitle" && asset.type === "subtitle") plan.subtitles.push(renderClip);
      }
    }
    plan.video.sort((a, b) => a.startSeconds - b.startSeconds);
    plan.audio.sort((a, b) => a.startSeconds - b.startSeconds);
    return plan;
  } catch {
    return plan;
  }
}

function normalizeSeconds(value: unknown, fallback: number) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? Math.max(0, numberValue) : fallback;
}

function escapeFfmpegConcatPath(filePath: string) {
  return filePath.replace(/'/g, "'\\''");
}

function escapeFilterPath(filePath: string) {
  return filePath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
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
