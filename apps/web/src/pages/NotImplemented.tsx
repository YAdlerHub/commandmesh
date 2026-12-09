import { Link } from 'react-router';
import type { NavEntry } from '../lib/nav.ts';

export function NotImplemented({ entry }: { entry: NavEntry }) {
  return (
    <div className="mx-auto max-w-xl p-8" data-testid="not-implemented">
      <h2 className="m-0 text-base font-semibold">{entry.label}</h2>
      <p className="mt-2 text-muted">
        {entry.reason ?? 'This view is not available'}. It is intentionally disabled rather than
        shown as a placeholder.
      </p>
      <Link to="/" className="mt-4 inline-block text-cobalt hover:underline">
        Back to overview
      </Link>
    </div>
  );
}

export function NotFound() {
  return (
    <div className="mx-auto max-w-xl p-8" data-testid="not-found">
      <h2 className="m-0 text-base font-semibold">Page not found</h2>
      <p className="mt-2 text-muted">There is no page at this address.</p>
      <Link to="/" className="mt-4 inline-block text-cobalt hover:underline">
        Back to overview
      </Link>
    </div>
  );
}
