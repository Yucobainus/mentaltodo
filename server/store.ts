import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { AppData } from "../shared/types.js";

export interface DataStore {
  read(): AppData | Promise<AppData>;
  update(mutate: (draft: AppData) => void): Promise<AppData>;
}

export class JsonStore {
  private data!: AppData;
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly file: string) {}
  async initialize(seed: () => AppData) {
    try {
      this.data = JSON.parse(await readFile(this.file, "utf8")) as AppData;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      this.data = seed();
      await this.persist(this.data);
    }
  }
  read() {
    return structuredClone(this.data);
  }
  async update(mutate: (draft: AppData) => void): Promise<AppData> {
    let result!: AppData;
    const operation = this.queue.then(async () => {
      const draft = structuredClone(this.data);
      mutate(draft);
      await this.persist(draft);
      this.data = draft;
      result = structuredClone(draft);
    });
    this.queue = operation.catch(() => {});
    await operation;
    return result;
  }
  private async persist(data: AppData) {
    await mkdir(dirname(this.file), { recursive: true });
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, JSON.stringify(data, null, 2), "utf8");
    await rename(temporary, this.file);
  }
}
