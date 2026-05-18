import { safeStorage } from "electron";

export function encryptSecret(secret: string | undefined): string | null {
  if (!secret) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统不可用安全密钥存储，无法保存 API Key。");
  }
  return safeStorage.encryptString(secret).toString("base64");
}

export function decryptSecret(secret: string | null): string | null {
  if (!secret) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统不可用安全密钥存储，无法读取 API Key。");
  }
  return safeStorage.decryptString(Buffer.from(secret, "base64"));
}
