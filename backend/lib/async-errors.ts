import type { NextFunction, Request, Response } from "express";
// @ts-expect-error internal Express 4 module, without types
import Layer from "express/lib/router/layer";

type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

/**
 * Express 4 ignores the promise returned by an async handler: a rejection stops the whole process.
 * Every handler of the app goes through this method, so the rejection is passed to `next` here.
 * To remove with Express 5, which does it by itself.
 */
export function forwardAsyncErrors() {
  if (typeof Layer?.prototype?.handle_request !== "function") {
    throw new Error("forwardAsyncErrors: unsupported Express version");
  }

  Layer.prototype.handle_request = function (this: { handle: Handler }, req: Request, res: Response, next: NextFunction) {
    const handler = this.handle;
    if (handler.length > 3) return next(); // error handler

    try {
      const result = handler(req, res, next);
      // `next()` without an error would move on to the following route
      if (result instanceof Promise) result.catch(err => next(err ?? new Error("Rejected without a reason")));
    } catch (err) {
      next(err);
    }
  };
}

const CLIENT_ERRORS: Record<number, string> = {
  400: "Requête invalide.",
  403: "Accès refusé.",
  413: "Envoi trop volumineux.",
};

/** Last middleware of the app. Details go to the logs only. */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction) {
  const given  = Number((err as { status?: unknown } | null)?.status);
  const status = given >= 400 && given < 500 ? given : 500;

  // Path only: the query string may hold personal data
  if (status === 500) console.error(`[backend] ${req.method} ${req.path}`, err);
  else console.warn(`[backend] ${req.method} ${req.path} ${status}: ${(err as Error).message}`);

  if (res.headersSent) return next(err); // Express closes the connection
  res.status(status).json({ error: status === 500 ? "Erreur serveur." : CLIENT_ERRORS[status] ?? "Requête invalide." });
}

/** A background task that fails is logged. An uncaught exception still stops the process. */
export function logUnhandledRejections() {
  process.on("unhandledRejection", reason => console.error("[backend] unhandled rejection:", reason));
}
