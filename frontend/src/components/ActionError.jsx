// Purpose: The page-level message when an action the API refused (for example a delete answered with 409 IN_USE) has no form to show it in.
// @ts-check

/** @param {{ message: string }} props */
export function ActionError({ message }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
    >
      {message}
    </div>
  );
}
