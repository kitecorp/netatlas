import { Observable, type ObservableMiddleware } from '@kubernetes/client-node';

/** Hands `signal` to the request, so an abort ends a request the server never answers (the probe's and Apply's time limits). */
export function abortOn(signal: AbortSignal): ObservableMiddleware {
  return {
    pre: (ctx) => {
      ctx.setSignal(signal);
      return new Observable(Promise.resolve(ctx));
    },
    post: (ctx) => new Observable(Promise.resolve(ctx)),
  };
}
