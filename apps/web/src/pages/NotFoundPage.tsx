import { Link } from 'react-router-dom';
import { useMeta } from '../lib/useMeta';

export function NotFoundPage() {
  useMeta('Page not found — MigraSafe', 'The page you were looking for does not exist.');
  return (
    <div className="container-page flex min-h-[50vh] flex-col items-center justify-center py-20 text-center">
      <p className="font-mono text-xs text-faint">404 · relation does not exist</p>
      <h1 className="mt-3 text-3xl font-bold tracking-tight text-fg">This page rolled back.</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-muted">
        The URL is wrong, or the page was dropped in a migration. Try the analyzer or the rule catalog.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link to="/" className="btn-primary !py-2 !text-xs">Home</Link>
        <Link to="/analyzer" className="btn-ghost !py-2 !text-xs">Analyzer</Link>
        <Link to="/rules" className="btn-ghost !py-2 !text-xs">Rules</Link>
      </div>
    </div>
  );
}
