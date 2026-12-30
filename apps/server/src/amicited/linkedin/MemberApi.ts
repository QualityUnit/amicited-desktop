import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as ExternalLauncher from "../../process/externalLauncher.ts";
import { AmicitedCloud, devOverride } from "../Cloud.ts";
import { LinkedInMemberApi } from "@amicited/cloud-client/linkedinMember";

export class MemberApi extends Context.Service<MemberApi, LinkedInMemberApi>()(
  "t3/amicited/linkedin/MemberApi",
) {}
export const layer = Layer.effect(
  MemberApi,
  Effect.gen(function* () {
    const root = yield* AmicitedCloud;
    const launcher = yield* ExternalLauncher.ExternalLauncher;
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    const enabled = (yield* devOverride("AMICITED_LINKEDIN_AUTHORIZED_SCHEDULING")) === "1";
    const client = enabled ? yield* devOverride("AMICITED_LINKEDIN_NATIVE_CLIENT_ID") : "";
    return new LinkedInMemberApi(client, root.linkedInVault, (url) =>
      run(launcher.launchBrowser(url).pipe(Effect.withTracerEnabled(false))),
    );
  }),
);
