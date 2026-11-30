import pino from "pino";

const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug");

/**
 * Logger estruturado (JSON em produção). Campos sensíveis são removidos
 * automaticamente para que tokens e chaves nunca apareçam nos logs.
 */
export const logger = pino({
  level,
  base: { app: "prospecta" },
  redact: {
    paths: [
      "*.access_token",
      "*.accessToken",
      "*.apiKey",
      "*.api_key",
      "*.password",
      "*.token",
      "*.encryptedCredentials",
      "headers.authorization",
    ],
    censor: "[redacted]",
  },
});

export function childLogger(module: string) {
  return logger.child({ module });
}
