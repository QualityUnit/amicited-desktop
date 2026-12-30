import { useNavigate } from "@tanstack/react-router";
import { engineConnection, engineLabel } from "@amicited/cloud-client/tracking";
import { useEffect, useState } from "react";
import { toastManager } from "../components/ui/toast";
import { useClientSettings } from "../hooks/useSettings";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  playNotificationSound,
} from "../threadNotifications";
import { useConnections } from "./amicitedConnections";
import { useTracking } from "./amicitedTracking";
import { visibilityAttention } from "./visibilitySummary";

type Attention = ReturnType<typeof visibilityAttention>[number];

export function VisibilityNotifications() {
  const enabled = useClientSettings(
    (s) => s.inAppNotificationsEnabled || s.notificationMode !== "off",
  );
  return enabled ? <WatchChecks /> : null;
}

function WatchChecks() {
  const tracking = useTracking();
  const connections = useConnections();
  if (!tracking.loaded || !connections.loaded) return null;
  const bySite = new Map<string, Attention>();
  for (const { projectId } of tracking.snapshot.usage.domains) {
    for (const item of visibilityAttention(
      tracking.snapshot,
      connections.snapshot.connections,
      projectId,
    )) {
      const site = engineConnection(item.engine);
      if (!bySite.has(site)) bySite.set(site, item);
    }
  }
  return (
    <>
      {[...bySite].map(([site, item]) => (
        <VisibilityNotice key={site} {...item} />
      ))}
      {tracking.snapshot.usage.domains.map(({ projectId }) => (
        <ReportNotice
          key={projectId}
          projectId={projectId}
          visibleAt={
            tracking.snapshot.sync?.find((s) => s.projectId === projectId)?.visibleAnswerAt
          }
        />
      ))}
    </>
  );
}

function ReportNotice({
  projectId,
  visibleAt,
}: {
  projectId: string;
  visibleAt: string | undefined;
}) {
  const [initial] = useState(visibleAt);
  return visibleAt && visibleAt !== initial ? (
    <VisibilityNotice key={visibleAt} projectId={projectId} />
  ) : null;
}

function VisibilityNotice({
  engine,
  projectId,
  blocked,
}: Pick<Attention, "projectId"> & Partial<Attention>) {
  const navigate = useNavigate();
  const mode = useClientSettings((s) => s.notificationMode);
  const inApp = useClientSettings((s) => s.inAppNotificationsEnabled);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep one actionable system alert or toast per blocked site until recovery.
  useEffect(() => {
    const title = !engine
      ? "New AI Visibility results"
      : blocked
        ? `Complete a check in ${engineLabel(engine)}`
        : `Sign in to ${engineLabel(engine)}`;
    const body = engine
      ? "AI Visibility needs your help to resume checks in this app."
      : "An answer from this computer is now available in AmICited.";
    const open = () => {
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      void navigate({
        to: "/visibility",
        search: engine
          ? { site: projectId, tab: "dashboard", engine }
          : { site: projectId, tab: "dashboard" },
      });
    };
    if (engine && hasNotificationSound(mode))
      void playNotificationSound("input", () => hasNotificationSound(mode));
    if (document.visibilityState === "visible" && document.hasFocus()) {
      if (!inApp) return;
      const id = toastManager.add({
        type: engine ? "warning" : "success",
        title,
        description: body,
        actionProps: {
          children: engine ? "Review connection" : "View results",
          onClick: () => {
            toastManager.close(id);
            open();
          },
        },
      });
      return () => {
        toastManager.close(id);
      };
    }
    if (
      !hasDesktopNotifications(mode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;
    try {
      const notice = new Notification(title, {
        body,
        tag: engine ? `visibility:${engineConnection(engine)}` : `visibility:report:${projectId}`,
        silent: true,
      });
      notice.onclick = () => {
        notice.close();
        open();
      };
      return () => notice.close();
    } catch {
      // The dashboard still offers recovery when the OS rejects notifications.
    }
  }, [engine, projectId, blocked, mode, inApp, navigate]);
  return null;
}
