import { describe, expect, it } from "vitest";
import type { ProviderKind } from "../shared/types";

describe("ProviderKind 国内厂商扩展", () => {
  it("包含国内 AI 厂商类型", () => {
    const domesticKinds = [
      "kling",
      "jimeng",
      "tongyi",
      "hunyuan",
      "zhipu",
      "volcengine"
    ] satisfies ProviderKind[];

    expect(domesticKinds).toEqual(expect.arrayContaining([
      "kling",
      "jimeng",
      "tongyi",
      "hunyuan",
      "zhipu",
      "volcengine"
    ]));
  });
});
