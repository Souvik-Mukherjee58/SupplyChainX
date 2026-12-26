// Purpose: The centred card every signed-out page uses (sign in, sign up, invite, password reset): title, an optional notice or error, and the page's content.
// @ts-check

/**
 * @param {{
 *   title: string,
 *   subtitle?: string,
 *   notice?: string,
 *   error?: string,
 *   children: import('react').ReactNode
 * }} props
 */
export function AuthCard({ title, subtitle = '', notice = '', error = '', children }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-foreground">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
        {notice && !error && (
          <div
            role="status"
            className="mt-4 rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-success-strong"
          >
            {notice}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-strong"
          >
            {error}
          </div>
        )}
        {children}
      </div>
    </div>
  );
}
