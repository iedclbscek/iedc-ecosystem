import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { me } from '../../api/authService';
import PageSkeleton from '../../components/PageSkeleton';
import { useViewMode } from '../../context/ViewModeContext';
import { hasWorkspacePermission, normalizePortalRole } from '../../utils/authorization';
import FormsList from './FormsList';
import { representativeArchives } from './representativeArchives';

export default function FormsHome() {
  const { mode } = useViewMode();
  const { data: user, isPending } = useQuery({ queryKey: ['me'], queryFn: me, retry: false });
  if (isPending) return <PageSkeleton />;

  const canManageForms = normalizePortalRole(user?.role) === 'super_admin';
  const archives = mode !== 'club' && user?.canUseIedc
    ? representativeArchives.filter(({ permission }) => hasWorkspacePermission(user, permission))
    : [];
  if (!canManageForms && !archives.length) return <Navigate to="/" replace />;

  const archiveSection = archives.length > 0 && (
    <section className="op-card" aria-labelledby="representative-archives-heading">
      <div className="op-card-head"><h2 id="representative-archives-heading">Archived representative applications</h2></div>
      <ul className="divide-y divide-slate-100">
        {archives.map(({ label, path }) => (
          <li key={path} className="flex flex-wrap items-center gap-2 px-4 py-3 sm:px-5">
            <Link className="forms-text-link" to={path}>{label}</Link>
            <span className="op-count">2026</span>
          </li>
        ))}
      </ul>
    </section>
  );

  if (canManageForms) return <FormsList>{archiveSection}</FormsList>;
  return <div className="op-page">
    <header className="op-header"><div><h1>Forms</h1></div></header>
    {archiveSection}
  </div>;
}
