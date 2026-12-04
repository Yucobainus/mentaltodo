import { config } from "dotenv";
import { z } from "zod";

config({ quiet: true });

export function readConfig() {
  const production = process.env.NODE_ENV === "production";
  const parsed = z
    .object({
      DATABASE_URL: z.string().url(),
      DIRECT_DATABASE_URL: z.string().url().optional(),
      BETTER_AUTH_SECRET: z
        .string()
        .min(32)
        .refine(
          (value) => !value.startsWith("replace-with-"),
          "Generate a real secret",
        ),
      BETTER_AUTH_URL: z.string().url(),
      PORT: z.coerce.number().int().min(1).max(65535),
      HOST: z.string().min(1),
    })
    .safeParse({
      ...process.env,
      BETTER_AUTH_URL:
        process.env.BETTER_AUTH_URL ??
        process.env.RENDER_EXTERNAL_URL ??
        (production ? undefined : "http://127.0.0.1:3001"),
      PORT: process.env.PORT ?? 3001,
      HOST: process.env.HOST ?? (production ? "0.0.0.0" : "127.0.0.1"),
    });
  if (!parsed.success)
    throw new Error(
      `Проверьте переменные окружения: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}. См. .env.example.`,
    );
  const origin = new URL(parsed.data.BETTER_AUTH_URL).origin;
  if (production && !origin.startsWith("https://"))
    throw new Error("В production BETTER_AUTH_URL должен использовать HTTPS.");
  return {
    ...parsed.data,
    production,
    origin,
    allowedOrigins: production
      ? [origin]
      : [
          ...new Set([
            origin,
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            "http://127.0.0.1:3001",
            "http://localhost:3001",
          ]),
        ],
  };
}
export type AppConfig = ReturnType<typeof readConfig>;
