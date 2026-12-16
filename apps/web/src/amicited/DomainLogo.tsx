import { normalizeDomain } from "@amicited/cloud-client/domainModel";
import { Globe } from "lucide-react";
import { useState, type ReactNode } from "react";

function faviconUrl(hostname: string) {
  try {
    const domain = normalizeDomain(hostname);
    if (domain.hostname === hostname || "www." + domain.hostname === hostname) {
      return `https://${hostname}/favicon.ico`;
    }
  } catch {
    return undefined;
  }
}

/** The site's own favicon; the fallback shows while it loads and when the site has none. */
export function DomainLogo({
  hostname,
  fallback,
  className,
}: {
  hostname: string;
  fallback: ReactNode;
  className: string;
}) {
  const [state, setState] = useState<"loading" | "loaded" | "failed">("loading");
  const src = faviconUrl(hostname);
  if (!src) return fallback;
  return (
    <>
      {state !== "loaded" && fallback}
      {state !== "failed" && (
        <img
          alt=""
          referrerPolicy="no-referrer"
          src={src}
          className={state === "loaded" ? className : "hidden"}
          onLoad={() => setState("loaded")}
          onError={() => setState("failed")}
        />
      )}
    </>
  );
}

export function DomainName({ hostname }: { hostname: string }) {
  const icon = "mr-1 inline-block size-[1em] shrink-0 rounded-sm align-[-0.12em] object-contain";
  return (
    <span>
      <DomainLogo
        key={hostname}
        hostname={hostname}
        className={icon}
        fallback={<Globe aria-hidden="true" className={icon} />}
      />
      {hostname}
    </span>
  );
}
