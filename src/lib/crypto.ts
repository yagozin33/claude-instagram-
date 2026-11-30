import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Criptografia de segredos em repouso (tokens de integrações) com AES-256-GCM.
 * Formato: v1.<iv>.<tag>.<ciphertext> (base64url). A chave vem de ENCRYPTION_KEY
 * (32 bytes em base64 — gere com `openssl rand -base64 32`).
 */
export class EncryptionKeyError extends Error {
  constructor(message = "ENCRYPTION_KEY ausente ou inválida (precisa ter 32 bytes em base64).") {
    super(message);
    this.name = "EncryptionKeyError";
  }
}

function key(keyB64: string | undefined) {
  if (!keyB64) throw new EncryptionKeyError();
  const k = Buffer.from(keyB64, "base64");
  if (k.length !== 32) throw new EncryptionKeyError();
  return k;
}

export function encryptSecret(plain: string, keyB64: string | undefined): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(keyB64), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), enc.toString("base64url")].join(".");
}

export function decryptSecret(payload: string, keyB64: string | undefined): string {
  const [v, iv, tag, data] = payload.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Segredo criptografado em formato inválido.");
  const decipher = createDecipheriv("aes-256-gcm", key(keyB64), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
