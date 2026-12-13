import { Navigate, Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { me } from '../../api/authService';
import { normalizePortalRole } from '../../utils/authorization';

export default function FormsAccess() {
  const { data: user } = useQuery({ queryKey: ['me'], queryFn: me, retry: false });
  return normalizePortalRole(user?.role) === 'super_admin' ? <Outlet /> : <Navigate to="/" replace />;
}
