// Purpose: The page-level message when an action the API refused (for example a delete answered with 409 IN_USE) has no form to show it in.
// @ts-check

/** @param {{ message: string }} props */
export function ActionError({ message }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-danger-strong"
    >
      {message}
    </div>
  );
}
