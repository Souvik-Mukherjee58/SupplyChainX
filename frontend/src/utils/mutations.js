// Purpose: Settle form-submit mutation promises whose failure the mutation's onError already shows, so react-hook-form does not rethrow it as an unhandled rejection.
// @ts-check

/**
 * @param {Promise<unknown>} promise a mutateAsync() call whose mutation has an onError handler
 * @returns {Promise<void>}
 */
export function settleHandled(promise) {
  return promise.then(
    () => undefined,
    () => undefined
  );
}
