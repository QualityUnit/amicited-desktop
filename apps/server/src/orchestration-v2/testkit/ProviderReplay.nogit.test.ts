import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import { materializeReplayTranscriptWorkspace } from "@t3tools/provider-testing/replayTranscript";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as CheckpointDiffQuery from "../../checkpointing/CheckpointDiffQuery.ts";
import * as ServerConfig from "../../config.ts";
import * as GitWorkflow from "../../git/GitWorkflowService.ts";
import { hideGit, layerGitReads } from "../../testUtils/gitUnavailable.testkit.ts";
import * as WorkspaceEntries from "../../workspace/WorkspaceEntries.ts";
import * as WorkspacePaths from "../../workspace/WorkspacePaths.ts";
import { CodexOrchestratorReplayHarness } from "../Adapters/CodexAdapterV2.testkit.ts";
import * as EventSink from "../EventSink.ts";
import * as Orchestrator from "../Orchestrator.ts";
import { simpleInput } from "./fixtures/simple/input.ts";
import {
  assertAssistantTextIncludes,
  CODEX_MODEL_SELECTION,
  materializeFixtureInput,
} from "./fixtures/shared.ts";
import { readReplayFixtureTranscript } from "./ProviderReplayFixtures.ts";
import { layerProviderReplay } from "./ProviderReplayHarness.ts";
import { materializeReplayTranscriptRuntimeInstructions } from "./ReplayRuntimeInstructions.ts";

it.effect("finishes a replay turn and keeps workspace reads available without Git", () =>
  Effect.gen(function* () {
    yield* hideGit("missing binary");
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const workspace = yield* fs.makeTempDirectoryScoped({ prefix: "t3-nogit-replay-" });
    const cwd = yield* fs.realPath(workspace);
    yield* fs.writeFileString(path.join(cwd, "campaign.md"), "Campaign notes\n");

    const harness = CodexOrchestratorReplayHarness;
    const recorded = yield* readReplayFixtureTranscript(
      new URL("./fixtures/simple/codex_transcript.ndjson", import.meta.url),
    );
    const transcript = yield* harness.decodeTranscript(
      materializeReplayTranscriptWorkspace(
        materializeReplayTranscriptRuntimeInstructions(recorded, {
          driver: harness.driver,
          model: CODEX_MODEL_SELECTION.model,
        }),
        cwd,
      ),
    );
    const scenario = "no-git-replay";
    const fixture = yield* materializeFixtureInput({
      scenario,
      fixtureInput: simpleInput(),
      driver: harness.driver,
      modelSelection: CODEX_MODEL_SELECTION,
    }).pipe(Effect.provide(IdAllocator.layer));
    const [threadId] = fixture.projectionThreadIds;
    if (threadId === undefined) return yield* Effect.die("Missing replay thread");
    const layer = Layer.mergeAll(
      layerProviderReplay(
        { name: scenario, transcript, commands: fixture.commands, runtimePolicyOverride: { cwd } },
        harness,
      ),
      WorkspaceEntries.layer.pipe(Layer.provide(WorkspacePaths.layer)),
      layerGitReads,
    ).pipe(
      Layer.provide(ServerConfig.layerTest(cwd, { prefix: "t3-nogit-replay-state-" })),
      Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
    );

    yield* Effect.gen(function* () {
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      for (const command of fixture.commands) yield* orchestrator.dispatch(command);

      const events = yield* EventSink.EventSinkV2;
      const settled = yield* events.stream({ threadId }).pipe(
        Stream.map(({ event }) => event),
        Stream.takeUntil(
          (event) =>
            event.type === "run.updated" &&
            ["completed", "failed", "cancelled", "interrupted"].includes(event.payload.status),
        ),
        Stream.runCollect,
      );
      const projection = yield* orchestrator.getThreadProjection(threadId);
      assert.deepEqual(
        projection.runs.map((run) => run.status),
        ["completed"],
      );
      assert.isFalse(
        settled.some(
          (event) => event.type === "turn-item.updated" && event.payload.type === "error",
        ),
      );
      assertAssistantTextIncludes(projection, "fixture simple ok");
      const run = projection.runs[0];
      const checkpoint = projection.checkpoints.find(
        (candidate) => candidate.id === run?.checkpointId,
      );
      assert.equal(checkpoint?.status, "missing");
      assert.equal(
        projection.checkpointScopes.find((scope) => scope.id === checkpoint?.scopeId)?.cwd,
        cwd,
      );

      const diff = yield* CheckpointDiffQuery.CheckpointDiffQuery;
      const toTurnCount = projection.checkpoints.reduce(
        (latest, candidate) =>
          candidate.status === "ready" ? Math.max(latest, candidate.appRunOrdinal ?? 0) : latest,
        0,
      );
      assert.equal((yield* diff.getFullThreadDiff({ threadId, toTurnCount })).diff, "");
      const unavailable = yield* Effect.flip(diff.getFullThreadDiff({ threadId, toTurnCount: 1 }));
      assert.equal(unavailable._tag, "CheckpointTurnRangeUnavailableError");

      const workflow = yield* GitWorkflow.GitWorkflowService;
      assert.isFalse((yield* workflow.localStatus({ cwd })).isRepo);
      const entries = yield* WorkspaceEntries.WorkspaceEntries;
      assert.deepEqual(
        (yield* entries.list({ cwd, directoryPath: "" })).entries.map(({ path }) => path),
        ["campaign.md"],
      );
      assert.deepEqual(
        (yield* entries.search({ cwd, query: "campaign", limit: 10 })).entries.map(
          ({ path }) => path,
        ),
        ["campaign.md"],
      );
    }).pipe(Effect.provide(layer));
  }).pipe(Effect.provide(NodeServices.layer)),
);
