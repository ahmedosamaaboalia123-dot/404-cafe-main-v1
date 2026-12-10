export function asyncHandler(handler) {
  return function handledRequest(req, res, next) {
    // A timeout or disconnect may occur while an earlier async middleware is running.
    if (res.writableEnded || res.destroyed || req.signal?.aborted) return;
    Promise.resolve().then(() => {
      if (res.writableEnded || res.destroyed || req.signal?.aborted) return;
      return handler(req, res, next);
    }).catch(next);
  };
}
