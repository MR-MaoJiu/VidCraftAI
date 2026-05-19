import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, Video, staticFile } from "remotion";

export type RemotionTimelineClip = {
  id: string;
  type: "video" | "audio" | "image" | "subtitle";
  filePath: string;
  title?: string;
  text?: string;
  startSeconds: number;
  durationSeconds: number;
  inSeconds?: number;
  volume?: number;
};

export type RemotionTimelineCompositionProps = {
  clips: RemotionTimelineClip[];
  fps: number;
  width: number;
  height: number;
  background?: string;
};

export function TimelineComposition({ clips, fps, width, height, background = "#000000" }: RemotionTimelineCompositionProps) {
  return (
    <AbsoluteFill style={{ width, height, backgroundColor: background }}>
      {clips.map((clip) => {
        const from = Math.max(0, Math.round(clip.startSeconds * fps));
        const durationInFrames = Math.max(1, Math.round(clip.durationSeconds * fps));
        const startFrom = Math.max(0, Math.round((clip.inSeconds ?? 0) * fps));
        const source = staticFile(clip.filePath);

        if (clip.type === "audio") {
          return (
            <Sequence key={clip.id} from={from} durationInFrames={durationInFrames}>
              <Audio src={source} startFrom={startFrom} volume={clip.volume ?? 1} />
            </Sequence>
          );
        }

        if (clip.type === "image") {
          return (
            <Sequence key={clip.id} from={from} durationInFrames={durationInFrames}>
              <Img src={source} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
            </Sequence>
          );
        }

        if (clip.type === "subtitle") {
          return (
            <Sequence key={clip.id} from={from} durationInFrames={durationInFrames}>
              <div style={{ position: "absolute", left: 80, right: 80, bottom: 80, color: "#ffffff", fontSize: 48, textAlign: "center", textShadow: "0 2px 10px #000000" }}>
                {clip.text ?? clip.title}
              </div>
            </Sequence>
          );
        }

        return (
          <Sequence key={clip.id} from={from} durationInFrames={durationInFrames}>
            <Video src={source} startFrom={startFrom} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
}
