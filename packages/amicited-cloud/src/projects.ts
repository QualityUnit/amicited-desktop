import type { LocalProjectRecord } from "./rpc.ts";

export type LocalProject = typeof LocalProjectRecord.Type;

/** Marketer projects with no website, each kept in the AmICited workspace that added it. */
export class LocalProjects {
  private rows: LocalProject[] | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly options: {
    read(): Promise<LocalProject[]>;
    write(rows: LocalProject[]): Promise<void>;
    /** Absent when the app runs without an AmICited account. */
    workspaces?(): { current: string | undefined; ids: readonly string[] };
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
  /** Projects of every signed-in workspace, listed together like their websites. */
  scoped() {
    return this.serial(async (rows) => {
      if (!this.options.workspaces) return [...rows];
      const { ids } = this.options.workspaces();
      return rows.filter((row) => row.workspaceId !== undefined && ids.includes(row.workspaceId));
    });
  }
  register(projectId: string, folder: string | null, targetWorkspaceId?: string) {
    return this.serial(async (rows) => {
      const known = this.options.workspaces?.();
      const workspaceId = known ? (targetWorkspaceId ?? known.current) : undefined;
      if (known && !workspaceId) throw new Error("Sign in to add a project.");
      if (known && workspaceId && !known.ids.includes(workspaceId))
        throw new Error("This workspace is no longer available.");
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
