import { Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { me } from '../api/authService';
import AccountPage from '../pages/AccountPage';
import PageSkeleton from './PageSkeleton';

export default function RequireAuth({ children }) {
  const { data, error, isPending, isFetching, isPaused, refetch } = useQuery({
    queryKey: ['me'],
    queryFn: me,
    retry: false,
  });

  const status = error?.response?.status;
  if (status === 401 || status === 403) return <Navigate to="/login" replace />;
  if (data?.id) return children;

  if (isPending && !isPaused) {
    return <main className="mx-auto w-full max-w-5xl px-4 py-6 sm:px-6">
      <PageSkeleton label="Checking your session" />
    </main>;
  }

  return <AccountPage title="Could not check your session" description="Check your connection and try again.">
    <div className="account-form" aria-busy={isFetching}>
      <button type="button" className="op-primary" disabled={isFetching || isPaused} onClick={() => refetch()}>
        {isPaused ? 'Waiting for a connection…' : isFetching ? 'Checking your session…' : 'Try again'}
      </button>
    </div>
  </AccountPage>;
}
