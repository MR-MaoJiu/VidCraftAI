import type { ProviderKind, ProviderKindMetadata } from "./types";

export const providerCatalog = {
  openai: {
    kind: "openai",
    displayName: "OpenAI",
    officialUrl: "https://openai.com/api/",
    consoleUrl: "https://platform.openai.com/",
    pricingUrl: "https://platform.openai.com/docs/pricing",
    defaultBaseUrl: "https://api.openai.com/v1",
    billingNotes: "按官方 API 用量计费；本应用只保存配置说明，不采集或伪造余额、账单与消费记录。"
  },
  replicate: {
    kind: "replicate",
    displayName: "Replicate",
    officialUrl: "https://replicate.com/",
    consoleUrl: "https://replicate.com/account/api-tokens",
    pricingUrl: "https://replicate.com/pricing",
    defaultBaseUrl: "https://api.replicate.com/v1",
    billingNotes: "按 Replicate 官方规则计费，通常与模型运行耗时和硬件相关；具体以官方价格页和控制台为准。"
  },
  fal: {
    kind: "fal",
    displayName: "fal.ai",
    officialUrl: "https://fal.ai/",
    consoleUrl: "https://fal.ai/dashboard",
    pricingUrl: "https://fal.ai/pricing",
    defaultBaseUrl: "https://queue.fal.run",
    billingNotes: "按 fal.ai 官方规则计费，通常与模型、运行时长和资源规格相关；具体以官方价格页和控制台为准。"
  },
  runway: {
    kind: "runway",
    displayName: "Runway",
    officialUrl: "https://runwayml.com/",
    consoleUrl: "https://app.runwayml.com/",
    pricingUrl: "https://runwayml.com/pricing/",
    defaultBaseUrl: "https://api.dev.runwayml.com/v1",
    billingNotes: "按 Runway 官方套餐或 API 用量规则计费；本应用不生成虚拟消费明细。"
  },
  kling: {
    kind: "kling",
    displayName: "可灵 AI",
    officialUrl: "https://app.klingai.com/",
    consoleUrl: "https://app.klingai.com/global/dev",
    pricingUrl: "https://app.klingai.com/global/dev/billing",
    defaultBaseUrl: "https://api.klingai.com/v1",
    billingNotes: "费用、额度和充值状态以可灵官方开发者控制台为准；本应用只保存入口与说明。"
  },
  jimeng: {
    kind: "jimeng",
    displayName: "即梦 AI",
    officialUrl: "https://jimeng.jianying.com/",
    consoleUrl: "https://console.volcengine.com/ark/",
    pricingUrl: "https://www.volcengine.com/docs/82379/1099320",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    billingNotes: "即梦相关开放能力通常依托火山引擎账号、模型和资源包计费；具体以火山引擎控制台为准。"
  },
  tongyi: {
    kind: "tongyi",
    displayName: "通义千问",
    officialUrl: "https://www.aliyun.com/product/bailian",
    consoleUrl: "https://bailian.console.aliyun.com/",
    pricingUrl: "https://help.aliyun.com/zh/model-studio/billing-overview",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    billingNotes: "按阿里云百炼或 DashScope 官方计费规则结算；本应用不保存账单流水。"
  },
  hunyuan: {
    kind: "hunyuan",
    displayName: "腾讯混元",
    officialUrl: "https://cloud.tencent.com/product/hunyuan",
    consoleUrl: "https://console.cloud.tencent.com/hunyuan",
    pricingUrl: "https://cloud.tencent.com/document/product/1729/97731",
    defaultBaseUrl: "https://api.hunyuan.cloud.tencent.com/v1",
    billingNotes: "按腾讯云混元官方计费规则结算；额度、欠费和账单以腾讯云控制台为准。"
  },
  zhipu: {
    kind: "zhipu",
    displayName: "智谱 AI",
    officialUrl: "https://open.bigmodel.cn/",
    consoleUrl: "https://open.bigmodel.cn/usercenter/apikeys",
    pricingUrl: "https://open.bigmodel.cn/pricing",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    billingNotes: "按智谱开放平台模型调用规则计费；本应用只维护配置元数据，不推导账户余额。"
  },
  deepseek: {
    kind: "deepseek",
    displayName: "DeepSeek",
    officialUrl: "https://www.deepseek.com/",
    consoleUrl: "https://platform.deepseek.com/api_keys",
    pricingUrl: "https://api-docs.deepseek.com/quick_start/pricing",
    defaultBaseUrl: "https://api.deepseek.com",
    billingNotes: "按 DeepSeek 官方 API 用量规则计费；额度、充值和账单以 DeepSeek 平台控制台为准。"
  },
  volcengine: {
    kind: "volcengine",
    displayName: "火山方舟",
    officialUrl: "https://www.volcengine.com/product/ark",
    consoleUrl: "https://console.volcengine.com/ark/",
    pricingUrl: "https://www.volcengine.com/docs/82379/1099320",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    billingNotes: "按火山方舟模型、资源包和地域规则计费；账单以火山引擎控制台为准。"
  },
  local: {
    kind: "local",
    displayName: "本地兼容服务",
    officialUrl: null,
    consoleUrl: null,
    pricingUrl: null,
    defaultBaseUrl: "http://localhost:11434/v1",
    billingNotes: "本地服务通常不产生第三方 API 账单，但可能产生本机算力、电力或自建服务成本。"
  },
  custom: {
    kind: "custom",
    displayName: "自定义兼容厂商",
    officialUrl: null,
    consoleUrl: null,
    pricingUrl: null,
    defaultBaseUrl: "",
    billingNotes: "费用取决于自定义服务提供方；请在厂商控制台核对价格、额度和账单。"
  }
} satisfies Record<ProviderKind, ProviderKindMetadata>;

export function getProviderKindMetadata(kind: ProviderKind): ProviderKindMetadata {
  return providerCatalog[kind];
}

export const providerKindMetadataList: ProviderKindMetadata[] = Object.values(providerCatalog);
