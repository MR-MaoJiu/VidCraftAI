import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Repository } from "../electron/repository";
import { providerCatalog, providerKindMetadataList } from "../shared/providerCatalog";

let db: Database.Database;

beforeEach(() => {
  db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
});

afterEach(() => {
  db?.close();
});

describe("AI 厂商元数据目录", () => {
  it("提供官方入口、控制台、价格页、默认 Base URL 和费用说明", () => {
    expect(providerCatalog.openai.officialUrl).toBe("https://openai.com/api/");
    expect(providerCatalog.openai.consoleUrl).toBe("https://platform.openai.com/");
    expect(providerCatalog.openai.pricingUrl).toBe("https://platform.openai.com/docs/pricing");
    expect(providerCatalog.openai.defaultBaseUrl).toBe("https://api.openai.com/v1");
    expect(providerCatalog.tongyi.defaultBaseUrl).toBe("https://dashscope.aliyuncs.com/compatible-mode/v1");
    expect(providerCatalog.zhipu.defaultBaseUrl).toBe("https://open.bigmodel.cn/api/paas/v4");
    expect(providerCatalog.deepseek.defaultBaseUrl).toBe("https://api.deepseek.com");
    expect(providerKindMetadataList).toHaveLength(Object.keys(providerCatalog).length);
  });

  it("Repository 会为旧 ai_providers 表补齐元数据字段并保存默认值", () => {
    db.exec(`
      CREATE TABLE ai_providers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        kind TEXT NOT NULL,
        baseUrl TEXT NOT NULL,
        apiKeyEncrypted TEXT,
        capabilitiesJson TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        lastHealthStatus TEXT NOT NULL DEFAULT 'unknown',
        lastHealthMessage TEXT,
        lastHealthAt TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT NOT NULL
      );
    `);

    const repo = new Repository(db);
    const saved = repo.saveProvider({
      name: "智谱 AI",
      kind: "zhipu",
      baseUrl: "",
      capabilities: ["text"],
      enabled: true
    });
    const columns = db.prepare("PRAGMA table_info(ai_providers)").all() as Array<{ name: string }>;

    expect(columns.map((column) => column.name)).toEqual(expect.arrayContaining([
      "officialUrl",
      "consoleUrl",
      "pricingUrl",
      "billingNotes"
    ]));
    expect(saved.baseUrl).toBe(providerCatalog.zhipu.defaultBaseUrl);
    expect(saved.officialUrl).toBe(providerCatalog.zhipu.officialUrl);
    expect(saved.pricingUrl).toBe(providerCatalog.zhipu.pricingUrl);
    expect(saved.billingNotes).toContain("配置元数据");
    expect(saved.billingNotes).not.toMatch(/\d+(\.\d+)?\s*(元|美元|USD|CNY|credits|点|额度)/i);
  });
});
