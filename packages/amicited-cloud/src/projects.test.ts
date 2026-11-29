import { expect, it } from "vite-plus/test";
import { LocalProjects, type LocalProject } from "./projects.ts";

function fixture(initial: LocalProject[] = []) {
  let rows = initial;
  let workspaceId: string | undefined = "ws-a";
  const projects = new LocalProjects({
    read: async () => rows,
    write: async (next) => {
      rows = next;
    },
    currentWorkspaceId: () => workspaceId,
  });
  return {
    projects,
    rows: () => rows,
    switchTo: (id: string | undefined) => {
      workspaceId = id;
    },
  };
}

it("lists only the current workspace's projects and forgets deleted ones", async () => {
  const { projects, rows, switchTo } = fixture();
  await projects.register("p1", null);
  await projects.register("p2", "/sites/blog");
  switchTo("ws-b");
  await projects.register("p3", null);
  expect((await projects.scoped()).map((row) => row.projectId)).toEqual(["p3"]);
  switchTo("ws-a");
  expect(await projects.scoped()).toEqual([
    { projectId: "p1", folder: null, workspaceId: "ws-a" },
    { projectId: "p2", folder: "/sites/blog", workspaceId: "ws-a" },
  ]);
  switchTo(undefined);
  expect(await projects.scoped()).toEqual([]);
  await projects.forget("p1");
  expect(rows().map((row) => row.projectId)).toEqual(["p2", "p3"]);
});

it("refuses a workspace change or a project owned by another workspace", async () => {
  const { projects, switchTo } = fixture([{ projectId: "p1", folder: "/x", workspaceId: "ws-b" }]);
  await expect(projects.register("p1", "/x")).rejects.toThrow("another workspace");
  await expect(projects.register("p2", null, "ws-b")).rejects.toThrow("workspace has changed");
  switchTo(undefined);
  await expect(projects.register("p2", null)).rejects.toThrow("Sign in");
  switchTo("ws-b");
  expect(await projects.register("p1", "/x")).toEqual({
    projectId: "p1",
    folder: "/x",
    workspaceId: "ws-b",
  });
});
