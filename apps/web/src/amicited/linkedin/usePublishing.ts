import {
  type LinkedInAction,
  type LinkedInAsset,
  type LinkedInLocalAccount,
  type LinkedInSnapshot,
} from "@amicited/cloud-client/linkedin";
import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Stream from "effect/Stream";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { connectionAtomRuntime } from "~/connection/runtime";
import { createLocalApi } from "~/localApi";
import { useAtomCommand } from "~/state/use-atom-command";

const command = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.linkedin.manage",
  label: "linkedin:manage",
});
const image = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.linkedin.asset",
  label: "linkedin:asset",
});
const changes = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.linkedin.subscribe",
  label: "linkedin:changes",
  idleTtlMs: 0,
  transform: Stream.zipWithIndex,
});

const errors: Record<string, string> = {
  AUTH_REQUIRED: "Sign in to AmICited again.",
  FORBIDDEN: "Only a workspace owner or administrator can manage LinkedIn accounts.",
  DESKTOP_REQUIRED: "Sign in with your AmICited Desktop account.",
  OPERATOR_REQUIRED: "The person who reserved this account must connect it on their computer.",
  CAPACITY_REACHED:
    "Your plan has no free LinkedIn accounts. Remove an account or upgrade in Cloud.",
  PLAN_LOCKED: "This account is above the current plan limit. Check your plan in Cloud.",
  PLAN_REQUIRED: "Check your subscription in Cloud to add an account.",
  CREDIT_REQUIRED: "Check your AmICited workspace credits.",
  STALE_REVISION: "This account or job changed. Refresh and review it again.",
  INVALID_STATE: "This action is unavailable for the current status. Refresh and check LinkedIn.",
  NOT_FOUND: "This account or job is no longer available.",
  ACCOUNT_PAUSED: "Resume this account in Cloud, then review the job again.",
  KEYRING_LOCKED: "Unlock this computer’s keychain and try again.",
  SESSION_EXPIRED: "Sign in again before scheduling.",
  CONSENT_REQUIRED: "The member needs to sign in and confirm their identity.",
  BINDING_MISMATCH: "This account belongs to another device or connection type.",
  DUPLICATE_IDENTITY: "This LinkedIn member is already connected.",
  AUTHORIZATION_EXPIRED: "Authorize LinkedIn again to confirm this member.",
  IDENTITY_MISMATCH: "The signed-in member changed. Reconnect the original member.",
  RATE_LIMITED: "Publishing is paused to respect activity limits.",
  SCHEDULE_CONFLICT:
    "Choose a different time. Allow one hour between posts from this member and five minutes across accounts, with up to 3 per member and 20 per workspace in any 24 hours.",
  OUTCOME_UNKNOWN:
    "Check the member’s posts, drafts and scheduled posts before deciding what happened.",
  MISSED_WINDOW: "The scheduled time passed. Choose a new time to request another review.",
  REMOVED: "This account was removed.",
  ROLE_REVOKED: "Your workspace access changed.",
  PROVIDER_REFUSED:
    "LinkedIn declined the request. Resolve any account restrictions before reconnecting.",
  STORAGE_UNAVAILABLE: "Desktop could not read or save the local schedule.",
  INVALID_TIME: "Choose a future time that exists in the selected time zone.",
  INVALID_IMAGE: "Choose a valid PNG or JPEG up to 8 MB and 40 megapixels.",
  ASSET_IN_USE: "A local job still uses this image. Remove that job first.",
  ASSET_UNAVAILABLE: "An article image is missing or unavailable to this chat.",
  DELIVERY_UNAVAILABLE: "This account cannot use that delivery method.",
  RESERVATION_EXPIRED: "This reservation expired. Add the account again.",
  REQUEST_CONFLICT:
    "This request was already used with different details. Review your latest schedule.",
  REQUEST_RETIRED:
    "This handoff expired. Check LinkedIn for the job before requesting another attempt.",
  WORKSPACE_MISMATCH: "Select the AmICited workspace this request belongs to.",
};
export function message(code: string) {
  return (
    errors[code] ?? "Could not verify the account with AmICited Cloud. Refresh before continuing."
  );
}
export const accountLabel = (row: LinkedInLocalAccount) =>
  row.display_name ??
  row.local_label ??
  (row.state === "pending" ? "New LinkedIn account" : "LinkedIn member");

export function useCanManageLinkedIn(environmentId: EnvironmentId) {
  return useAtomValue(command.permissionAtom(environmentId));
}

export function useMemberPhotos(environmentId: EnvironmentId, workspaceId: string) {
  const view = useAtomValue(
    changes({ environmentId, input: { workspace_id: workspaceId, with_members: true } }),
  );
  return Option.getOrNull(AsyncResult.value(view))?.[0].members;
}

function useChanges(environmentId: EnvironmentId, workspaceId: string) {
  return useAtomValue(changes({ environmentId, input: { workspace_id: workspaceId } }));
}

export function LinkedInSessionCleanup({
  environmentId,
  workspaceId,
}: {
  environmentId: EnvironmentId;
  workspaceId: string;
}) {
  const updates = useChanges(environmentId, workspaceId);
  const allowed = useCanManageLinkedIn(environmentId);
  const manage = useEffectEvent(useAtomCommand(command, { reportFailure: false }));
  const pending = useRef(new Set<string>());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Retire Electron partitions on Cloud removal even while the member directory is closed.
  useEffect(() => {
    const profile = window.desktopBridge?.linkedInProfile;
    const change = Option.getOrNull(AsyncResult.value(updates))?.[0];
    if (!allowed || !profile || !change) return;
    for (const profileId of change.close)
      void profile({ action: "close", profileId }).catch(() => {});
    for (const profileId of change.retired) {
      if (pending.current.has(profileId)) continue;
      const inFlight = pending.current;
      inFlight.add(profileId);
      void profile({ action: "forget", profileId })
        .then(async (cleared) => {
          if (cleared)
            await manage({
              environmentId,
              input: {
                workspace_id: workspaceId,
                command: { action: "cleared", profile_id: profileId },
              },
            });
        })
        .catch(() => {})
        .finally(() => inFlight.delete(profileId));
    }
  }, [allowed, environmentId, workspaceId, updates]);
  return null;
}

export function usePublishing(environmentId: EnvironmentId, workspaceId: string) {
  const registry = useContext(RegistryContext);
  const signals = changes({ environmentId, input: { workspace_id: workspaceId } });
  useAtomMount(signals);
  const allowed = useCanManageLinkedIn(environmentId);
  const imagesAllowed = useAtomValue(image.permissionAtom(environmentId));
  const manage = useAtomCommand(command, { reportFailure: false });
  const readImage = useAtomCommand(image, { reportFailure: false });
  const [snapshot, setSnapshot] = useState<LinkedInSnapshot>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const count = useRef(0);
  const active = useRef(true);
  async function run(action: LinkedInAction) {
    if (!allowed || writing.current || !active.current) return;
    if (action.action === "refresh") return execute(action);
    writing.current = true;
    setBusy(true);
    setError(undefined);
    return execute(action).finally(() => {
      writing.current = false;
      setBusy(false);
    });
  }
  async function execute(action: LinkedInAction) {
    const token = ++count.current;
    try {
      const invoke = (input: LinkedInAction) =>
        manage({ environmentId, input: { workspace_id: workspaceId, command: input } });
      const result = await invoke(action);
      if (!active.current || token !== count.current) return;
      if (result._tag === "Failure") {
        const cause = Option.getOrNull(Cause.findErrorOption(result.cause));
        const code =
          cause && typeof cause === "object" && "message" in cause ? String(cause.message) : "";
        const delay =
          cause &&
          typeof cause === "object" &&
          "retryAfter" in cause &&
          typeof cause.retryAfter === "number"
            ? cause.retryAfter
            : 0;
        setError(
          message(code) +
            (delay
              ? ` Try again after ${new Date(Date.now() + delay * 1000).toLocaleString()}.`
              : ""),
        );
        if (action.action === "refresh") setSnapshot(undefined);
        else {
          const current = await invoke({ action: "refresh" });
          if (current._tag === "Success" && active.current && token === count.current)
            setSnapshot(current.value);
        }
        return;
      }
      if (result.value.workspace_id !== workspaceId) return;
      const { authorization: _, ...view } = result.value;
      setSnapshot(view);
      return result.value;
    } catch {
      setError(
        "Desktop could not complete this action. Check the current schedule before retrying.",
      );
      return;
    }
  }
  const refresh = useEffectEvent(() => {
    void run({ action: "refresh" });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Recheck Cloud when returning from LinkedIn or the dashboard, and invalidate stale workspace replies.
  useEffect(() => {
    active.current = true;
    const focus = () => {
      void refresh();
    };
    window.addEventListener("focus", focus);
    return () => {
      active.current = false;
      count.current++;
      window.removeEventListener("focus", focus);
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New agent requests and scheduled deliveries invalidate the local view.
  useEffect(() => {
    if (!allowed) return;
    return registry.subscribe(
      signals,
      (change) => {
        if (!AsyncResult.isInitial(change)) refresh();
      },
      { immediate: true },
    );
  }, [allowed, signals, registry]);
  const open = async (row: LinkedInLocalAccount) => {
    if (!active.current || !row.profile_id || !row.local_label) return false;
    const profile = window.desktopBridge?.linkedInProfile;
    const ok = profile
      ? await profile({
          action: "open",
          profileId: row.profile_id,
          label: accountLabel(row),
          ...(row.avatar_base64 ? { avatar_base64: row.avatar_base64 } : {}),
        }).catch(() => false)
      : await createLocalApi()
          .shell.openExternal("https://www.linkedin.com/feed/")
          .then(
            () => true,
            () => false,
          );
    if (!ok)
      setError(
        "Could not open this member’s LinkedIn window. Check your connection and try again.",
      );
    return ok;
  };
  async function asset(file: LinkedInAsset) {
    if (!imagesAllowed) return;
    const reply = await readImage({
      environmentId,
      input: { workspace_id: workspaceId, asset_id: file.asset_id },
    });
    if (reply._tag === "Success" && active.current)
      return `data:${file.mime};base64,${reply.value}`;
    setError(message("ASSET_UNAVAILABLE"));
    return;
  }
  return { snapshot, allowed, run, open, asset, error, setError, busy };
}
export type Controls = ReturnType<typeof usePublishing>;
export type Board = Controls & { snapshot: LinkedInSnapshot };
