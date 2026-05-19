import { describe, expect, it } from "vitest";
import type { ProviderKind } from "../shared/types";
import { providerCatalog } from "../shared/providerCatalog";

describe("ProviderKind 国内厂商扩展", () => {
  it("包含国内 AI 厂商类型", () => {
    const domesticKinds = [
      "kling",
      "jimeng",
      "tongyi",
      "hunyuan",
      "zhipu",
      "deepseek",
      "volcengine"
    ] satisfies ProviderKind[];

    expect(domesticKinds).toEqual(expect.arrayContaining([
      "kling",
      "jimeng",
      "tongyi",
      "hunyuan",
      "zhipu",
      "deepseek",
      "volcengine"
    ]));
  });

  it("每个 ProviderKind 都有厂商元数据", () => {
    const kinds = [
      "openai",
      "replicate",
      "fal",
      "runway",
      "kling",
      "jimeng",
      "tongyi",
      "hunyuan",
      "zhipu",
      "deepseek",
      "volcengine",
      "local",
      "custom"
    ] satisfies ProviderKind[];

    expect(Object.keys(providerCatalog).sort()).toEqual([...kinds].sort());
    for (const kind of kinds) {
      expect(providerCatalog[kind].kind).toBe(kind);
      expect(providerCatalog[kind].billingNotes).not.toMatch(/\d+(\.\d+)?\s*(元|美元|USD|CNY|credits|点|额度)/i);
    }
  });
});
