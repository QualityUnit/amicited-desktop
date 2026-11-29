import { useState, type ReactNode } from "react";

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
  return (
    <>
      {state !== "loaded" && fallback}
      {state !== "failed" && (
        <img
          alt=""
          src={`https://${hostname}/favicon.ico`}
          className={state === "loaded" ? className : "hidden"}
          onLoad={() => setState("loaded")}
          onError={() => setState("failed")}
        />
      )}
    </>
  );
}
