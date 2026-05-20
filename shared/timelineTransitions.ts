export const timelineTransitionDurationSeconds = 0.5;

export const timelineTransitions = [
  { value: "", label: "硬切", ffmpeg: null },
  { value: "fade", label: "淡入淡出", ffmpeg: "fade" },
  { value: "dissolve", label: "溶解", ffmpeg: "dissolve" },
  { value: "fadeblack", label: "黑场淡化", ffmpeg: "fadeblack" },
  { value: "fadewhite", label: "白场淡化", ffmpeg: "fadewhite" },
  { value: "wipeleft", label: "向左擦除", ffmpeg: "wipeleft" },
  { value: "wiperight", label: "向右擦除", ffmpeg: "wiperight" },
  { value: "wipeup", label: "向上擦除", ffmpeg: "wipeup" },
  { value: "wipedown", label: "向下擦除", ffmpeg: "wipedown" },
  { value: "slideleft", label: "左滑入", ffmpeg: "slideleft" },
  { value: "slideright", label: "右滑入", ffmpeg: "slideright" },
  { value: "slideup", label: "上滑入", ffmpeg: "slideup" },
  { value: "slidedown", label: "下滑入", ffmpeg: "slidedown" },
  { value: "smoothleft", label: "平滑左推", ffmpeg: "smoothleft" },
  { value: "smoothright", label: "平滑右推", ffmpeg: "smoothright" },
  { value: "smoothup", label: "平滑上推", ffmpeg: "smoothup" },
  { value: "smoothdown", label: "平滑下推", ffmpeg: "smoothdown" },
  { value: "circleopen", label: "圆形打开", ffmpeg: "circleopen" },
  { value: "circleclose", label: "圆形关闭", ffmpeg: "circleclose" },
  { value: "radial", label: "径向扫描", ffmpeg: "radial" },
  { value: "pixelize", label: "像素化", ffmpeg: "pixelize" },
  { value: "hblur", label: "横向模糊", ffmpeg: "hblur" },
  { value: "distance", label: "距离扩散", ffmpeg: "distance" }
] as const;

export type TimelineTransitionValue = typeof timelineTransitions[number]["value"];

export function normalizeTimelineTransition(value: unknown): TimelineTransitionValue {
  const transition = String(value ?? "").trim();
  return timelineTransitions.some((item) => item.value === transition) ? transition as TimelineTransitionValue : "";
}

export function timelineTransitionLabel(value: unknown) {
  const transition = normalizeTimelineTransition(value);
  return timelineTransitions.find((item) => item.value === transition)?.label ?? "硬切";
}

export function timelineTransitionFfmpegName(value: unknown) {
  const transition = normalizeTimelineTransition(value);
  return timelineTransitions.find((item) => item.value === transition)?.ffmpeg ?? null;
}
