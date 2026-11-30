import { expect, it } from "vite-plus/test";
import { LocalProjects, type LocalProject } from "./projects.ts";

function fixture(initial: LocalProject[] = []) {
  let rows = initial;
  let signedIn = { current: "ws-a" as string | undefined, ids: ["ws-a", "ws-b"] };
  const projects = new LocalProjects({
    read: async () => rows,
    write: async (next) => {
      rows = next;
    },
    workspaces: () => signedIn,
  });
  return {
    projects,
    rows: () => rows,
    signIn: (current: string | undefined, ids: string[] = current ? ["ws-a", "ws-b"] : []) => {
      signedIn = { current, ids };
    },
  };
}

it("lists every signed-in workspace's projects and forgets deleted ones", async () => {
  const { projects, rows, signIn } = fixture();
  await projects.register("p1", null);
  await projects.register("p2", "/sites/blog");
  await projects.register("p3", null, "ws-b");
  expect(await projects.scoped()).toEqual([
    { projectId: "p1", folder: null, workspaceId: "ws-a" },
    { projectId: "p2", folder: "/sites/blog", workspaceId: "ws-a" },
    { projectId: "p3", folder: null, workspaceId: "ws-b" },
  ]);
  signIn(undefined);
  expect(await projects.scoped()).toEqual([]);
  await projects.forget("p1");
  expect(rows().map((row) => row.projectId)).toEqual(["p2", "p3"]);
});

it("refuses a workspace that is gone or a project owned by another workspace", async () => {
  const { projects, signIn } = fixture([{ projectId: "p1", folder: "/x", workspaceId: "ws-b" }]);
  await expect(projects.register("p1", "/x")).rejects.toThrow("another workspace");
  await expect(projects.register("p2", null, "ws-c")).rejects.toThrow("no longer available");
  signIn(undefined);
  await expect(projects.register("p2", null)).rejects.toThrow("Sign in");
  signIn("ws-b");
  expect(await projects.register("p1", "/x")).toEqual({
    projectId: "p1",
    folder: "/x",
    workspaceId: "ws-b",
  });
});
