import { Link, useLocation } from '@tanstack/react-router';

// The way back to the report form from every other page; on the form itself it has no use.
export function NewReportLink() {
  const { pathname } = useLocation();
  if (pathname === '/') return null;
  return (
    <Link to="/" className="secondary-link">
      New report
    </Link>
  );
}
