import type { LocalProjectRecord } from "./rpc.ts";

export type LocalProject = typeof LocalProjectRecord.Type;

/** Marketer projects with no website, scoped to the AmICited workspace that added them. */
export class LocalProjects {
  private rows: LocalProject[] | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly options: {
    read(): Promise<LocalProject[]>;
    write(rows: LocalProject[]): Promise<void>;
    /** Absent when the app runs without an AmICited account. */
    currentWorkspaceId?(): string | undefined;
  };
  constructor(options: LocalProjects["options"]) {
    this.options = options;
  }
  private serial<T>(action: (rows: LocalProject[]) => Promise<T>): Promise<T> {
    const next = this.queue.then(async () => action((this.rows ??= await this.options.read())));
    this.queue = next.catch(() => {});
    return next;
  }
  private async save(rows: LocalProject[]) {
    await this.options.write(rows);
    this.rows = rows;
  }
  scoped() {
    return this.serial(async (rows) => {
      if (!this.options.currentWorkspaceId) return [...rows];
      const id = this.options.currentWorkspaceId();
      return id ? rows.filter((row) => row.workspaceId === id) : [];
    });
  }
  register(projectId: string, folder: string | null, expectedWorkspaceId?: string) {
    return this.serial(async (rows) => {
      const workspaceId = this.options.currentWorkspaceId?.();
      if (this.options.currentWorkspaceId && !workspaceId)
        throw new Error("Sign in to add a project.");
      if (expectedWorkspaceId !== undefined && expectedWorkspaceId !== workspaceId)
        throw new Error("The selected workspace has changed.");
      const existing = rows.find((row) => row.projectId === projectId);
      if (existing) {
        if (existing.workspaceId !== workspaceId)
          throw new Error("This project belongs to another workspace.");
        return existing;
      }
      const row: LocalProject = { projectId, folder, ...(workspaceId ? { workspaceId } : {}) };
      await this.save([...rows, row]);
      return row;
    });
  }
  forget(projectId: string) {
    return this.serial(async (rows) => {
      if (rows.some((row) => row.projectId === projectId))
        await this.save(rows.filter((row) => row.projectId !== projectId));
    });
  }
}
