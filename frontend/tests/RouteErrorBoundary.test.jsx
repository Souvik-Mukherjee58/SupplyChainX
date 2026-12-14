import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteErrorBoundary } from '../src/components/RouteErrorBoundary.jsx';

let shouldThrow = true;

/** @param {{ message?: string }} props */
function Flaky({ message = 'Widget exploded' }) {
  if (shouldThrow) throw new Error(message);
  return <p>Recovered content</p>;
}

describe('RouteErrorBoundary', () => {
  beforeEach(() => {
    shouldThrow = true;
    // React logs caught render errors; keep the test output readable.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children when nothing throws', () => {
    shouldThrow = false;
    render(
      <RouteErrorBoundary routeName="Inventory">
        <Flaky />
      </RouteErrorBoundary>
    );
    expect(screen.getByText('Recovered content')).toBeInTheDocument();
  });

  it('contains a render error, names the route, and recovers on retry', async () => {
    render(
      <RouteErrorBoundary routeName="Inventory">
        <Flaky />
      </RouteErrorBoundary>
    );
    expect(screen.getByText('Inventory: Widget exploded')).toBeInTheDocument();

    shouldThrow = false;
    await userEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(screen.getByText('Recovered content')).toBeInTheDocument();
  });

  it('falls back to a generic message without a route name or error message', () => {
    render(
      <RouteErrorBoundary>
        <Flaky message="" />
      </RouteErrorBoundary>
    );
    expect(screen.getByText('An unexpected rendering error occurred.')).toBeInTheDocument();
  });
});
