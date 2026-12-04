// Receives secrets over a pipe, never through command arguments or output.
import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { randomBytes } from "node:crypto";
if (process.stdin.isTTY) process.stdin.setRawMode(true);
const input = createInterface({ input: process.stdin, terminal: false });
console.log("Ready for environment JSON (input hidden).");
input.once("line", (line) => {
  try {
    if (existsSync(".env"))
      throw new Error("Local .env already exists. Refusing to overwrite.");
    const data = JSON.parse(line);
    data.BETTER_AUTH_SECRET ??= randomBytes(48).toString("base64url");
    const contents =
      Object.entries(data)
        .map(([key, value]) => `${key}=${JSON.stringify(String(value))}`)
        .join("\n") + "\n";
    writeFileSync(".env", contents, { flag: "wx", mode: 0o600 });
    console.log("Local environment configured.");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
  input.close();
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.exit(process.exitCode ?? 0);
});
