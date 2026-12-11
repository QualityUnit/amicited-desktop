import type * as Option from "effect/Option";
import { HttpServerRequest } from "effect/http";

/** No proxy sits in front of this server, so `X-Forwarded-Proto` is not trusted. */
export const requestUrl = (request: HttpServerRequest.HttpServerRequest): Option.Option<URL> =>
  HttpServerRequest.toURL(request);
