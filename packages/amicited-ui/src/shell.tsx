import { useContext, type ReactNode, type ComponentProps } from "react";
import { MarketingUiContext } from "./primitives.js";
export function MarketingShell({
  children,
  path,
  mode = "marketer",
  headerTitle,
  sidebar,
  desktop,
}: {
  children: ReactNode;
  path: string;
  navigate: (path: string) => void;
  mode?: "marketer" | "developer";
  hash?: string;
  taskView?: boolean;
  connectionStatus?: ReactNode;
  externalSidebar?: boolean;
  history?: ReactNode;
  brandHeader?: ReactNode;
  footer?: ReactNode;
  headerTitle?: string | undefined;
  desktop?: boolean;
  sidebar?: { collapsed: boolean; toggle: () => void; expand: () => void; control: ReactNode };
}) {
  const { Breadcrumb } = useContext(MarketingUiContext);
  if (mode === "developer") return children;
  return (
    <div data-amicited-shell="" data-amicited-tokens="" className="am-chat-shell">
      <main className="am-chat-main">
        {headerTitle ||
        ["/issues", "/settings", "/marketing-settings", "/usage"].some((prefix) =>
          path.startsWith(prefix),
        ) ? (
          <>
            <MarketingHeader
              style={
                sidebar?.collapsed
                  ? { paddingLeft: "var(--workspace-titlebar-content-left, 20px)" }
                  : undefined
              }
              className={`am-page-header ${desktop ? "drag-region" : ""}`}
            >
              {Breadcrumb ? (
                <Breadcrumb>
                  {headerTitle ??
                    (path.startsWith("/issues")
                      ? "Issues"
                      : path === "/marketing-settings"
                        ? "AmICited"
                        : "Settings")}
                </Breadcrumb>
              ) : (
                <span>
                  {"Your workspace / " +
                    (path.startsWith("/issues")
                      ? "Issues"
                      : path === "/marketing-settings"
                        ? "AmICited"
                        : "Settings")}
                </span>
              )}
            </MarketingHeader>
            <div
              className={
                path.startsWith("/issues") ||
                path.startsWith("/visibility") ||
                path.startsWith("/agents")
                  ? "am-wide-page"
                  : "am-secondary-page"
              }
            >
              {children}
            </div>
          </>
        ) : (
          children
        )}
      </main>
    </div>
  );
}

export function MarketingHeader({ className = "", ...props }: ComponentProps<"div">) {
  return <div {...props} className={`am-header-content ${className}`} />;
}
