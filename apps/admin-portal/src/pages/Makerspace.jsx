import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, ChevronLeft, ChevronRight, Clock3, History, LogIn, LogOut, RefreshCw, Search, ShieldCheck, UsersRound } from 'lucide-react';
import toast from 'react-hot-toast';
import { banMembershipId, deskCheckIn, forceCheckOutMember, getActiveMembers, getActiveMembersTotal, getCheckInHistory, getCheckInHistoryTotal, unbanMembershipId } from '../api/adminService';
import { TableSkeleton } from '../components/InlineSkeleton';
import PortalDialog from '../components/PortalDialog';
import FormAlert from '../components/FormAlert';

const activeLimit = 10;
const historyDefaultLimit = 20;
const attendanceRefreshInterval = 5000;
const historyTotalsKey = ['checkInHistory', 'total'];
const toastOptions = { position: 'bottom-center' };
const dateFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const updatedAt = value => value && Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '—';

function Pager({ page, pages, total, unit, changePage, pending }) {
  return (
    <div className="op-footer">
      <span aria-live="polite">Page {page} of {pages} · {total} {unit}{total === 1 ? '' : 's'}</span>
      <div className="op-pager">
        <button className="op-icon" aria-label="Previous page" disabled={page <= 1 || pending} onClick={() => changePage(page - 1)}><ChevronLeft size={16} /></button>
        <button className="op-icon" aria-label="Next page" disabled={page >= pages || pending} onClick={() => changePage(page + 1)}><ChevronRight size={16} /></button>
      </div>
    </div>
  );
}

function MemberCell({ person }) {
  const visitorRole = person.visitor?.type === 'staff' ? 'Staff' : 'Guest';
  const detail = person.visitor
    ? [visitorRole, person.visitor.organisation].filter(Boolean).join(' · ')
    : person.membershipId;

  return <td className="member-identity"><strong className="font-semibold [overflow-wrap:anywhere]">{person.userName || 'Unknown attendee'}</strong><span className="op-member-sub [overflow-wrap:anywhere]">{detail}</span></td>;
}

function CountCard({ title, count, icon, loading, error }) {
  const Icon = icon;
  return <div className="op-card p-4 sm:p-5">
    <div className="flex items-start justify-between gap-2"><span className="text-[13px] font-semibold">{title}</span><Icon size={17} className="shrink-0 text-[#315bfa]" aria-hidden="true" /></div>
    <div className="mt-3 text-3xl font-semibold tracking-tight">{loading ? <span className="block h-8 w-12 animate-pulse rounded-lg bg-slate-100" aria-label="Loading" /> : count ?? '—'}</div>
    {error && <p className="op-caption mt-2">{count == null ? 'Count unavailable.' : 'Last loaded count.'}</p>}
  </div>;
}

function LoadError({ message, onRetry }) {
  return <FormAlert className="m-4">{message} <button type="button" onClick={onRetry}>Try again</button></FormAlert>;
}

export default function Makerspace() {
  const client = useQueryClient();
  const [tab, setTab] = useState('active');
  const [deskIdentifier, setDeskIdentifier] = useState('');
  const [activePage, setActivePage] = useState(1);
  const [historyPage, setHistoryPage] = useState(1);
  const [limit, setLimit] = useState(historyDefaultLimit);
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('');
  const [dialog, setDialog] = useState(null);
  const [restoreId, setRestoreId] = useState('');
  useEffect(() => {
    if (search.trim() === filter) return;
    const timer = setTimeout(() => { setFilter(search.trim()); setHistoryPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search, filter]);

  const active = useQuery({
    queryKey: ['activeMembers'],
    queryFn: getActiveMembers,
    enabled: tab === 'active',
    refetchInterval: attendanceRefreshInterval,
  });
  const activeTotals = useQuery({
    queryKey: ['activeMembers', 'total'],
    queryFn: getActiveMembersTotal,
    enabled: tab === 'history',
    refetchInterval: attendanceRefreshInterval,
  });
  const checkedInTotal = tab === 'active' ? active : activeTotals;
  const useVisibleHistoryTotal = tab === 'history' && !filter && !action;
  const historyTotals = useQuery({
    queryKey: historyTotalsKey,
    queryFn: getCheckInHistoryTotal,
    enabled: !useVisibleHistoryTotal,
    refetchInterval: attendanceRefreshInterval,
  });
  const history = useQuery({
    queryKey: ['checkInHistory', historyPage, limit, filter, action],
    queryFn: () => getCheckInHistory(historyPage, limit, { membershipId: filter, action }),
    enabled: tab === 'history',
    refetchInterval: attendanceRefreshInterval,
    placeholderData: (previous, previousQuery) => {
      const key = previousQuery?.queryKey;
      return key?.[2] === limit && key[3] === filter && key[4] === action ? previous : undefined;
    },
  });
  const attendanceTotal = useVisibleHistoryTotal ? history : historyTotals;
  function refresh() {
    client.invalidateQueries({ queryKey: ['activeMembers'] });
    client.invalidateQueries({ queryKey: ['checkInHistory'] });
    client.invalidateQueries({ queryKey: ['overview'] });
  }
  const attendance = useMutation({
    mutationFn: ({ type, id }) => type === 'in' ? deskCheckIn(id) : forceCheckOutMember(id),
    onSuccess: (response, { type, id }) => {
      if (type === 'in') setDeskIdentifier('');
      toast.success((response.userName || id) + (type === 'in' ? ' checked in' : ' checked out'), toastOptions);
      refresh();
    },
    onError: (error, { type }) => {
      if (type === 'out') toast.error(error.response?.data?.message || 'Could not update attendance', toastOptions);
    },
  });
  const access = useMutation({
    mutationFn: ({ type, id }) => type === 'restore' ? unbanMembershipId(id) : banMembershipId(id),
    onSuccess: (response, { type, name }) => {
      toast.success((type === 'restore' ? 'Restored access for ' : 'Blocked access for ') + (name || response.membershipId), toastOptions);
      setDialog(null);
      setRestoreId('');
      refresh();
    },
  });
  const members = active.data?.data || [];
  const activePages = Math.max(1, Math.ceil(members.length / activeLimit));
  const displayPage = Math.min(activePage, activePages);
  const records = history.data?.data || [];
  const restoring = dialog?.type === 'restore';
  function closeAccessDialog() {
    access.reset();
    setDialog(null);
  }

  return (
    <div className="op-page">
      <header className="op-header">
        <div><h1>Makerspace</h1><p>Attendance and workspace access.</p></div>
        <div className="op-actions">
          <button className="op-secondary" onClick={refresh} disabled={checkedInTotal.isFetching || history.isFetching || historyTotals.isFetching}><RefreshCw size={15} /> Refresh</button>
          <button className="op-secondary" onClick={() => { setRestoreId(''); setDialog({ type: 'restore' }); }}><ShieldCheck size={15} /> Restore access</button>
        </div>
      </header>
      <div className="grid grid-cols-2 items-stretch gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <section className="op-card col-span-2 min-w-0 p-4 sm:p-5 lg:col-span-1">
          <h2 className="op-section-title mb-3">Check-in desk</h2>
          <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); if (deskIdentifier.trim() && !attendance.isPending) attendance.mutate({ type: 'in', id: deskIdentifier.trim() }); }}>
            <label className="op-field min-w-0 basis-40 grow"><span className="sr-only">IEDC ID or admission number</span>
              <input value={deskIdentifier} autoComplete="off" placeholder="IEDC ID or admission number" required disabled={attendance.isPending} onChange={event => { setDeskIdentifier(event.target.value); if (attendance.variables?.type === 'in') attendance.reset(); }} />
            </label>
            <button className="op-primary" disabled={!deskIdentifier.trim() || attendance.isPending}><LogIn size={15} />{attendance.isPending && attendance.variables?.type === 'in' ? 'Checking in…' : 'Check in'}</button>
          </form>
          {attendance.isError && attendance.variables?.type === 'in' && <FormAlert className="mt-3 [overflow-wrap:anywhere]">{attendance.error?.response?.data?.message || 'Could not check in this member. Try again.'}</FormAlert>}
        </section>
        <CountCard title="Checked in now" icon={UsersRound} count={checkedInTotal.data?.total} loading={checkedInTotal.isPending} error={checkedInTotal.isError} />
        <CountCard title="Attendance records" icon={History} count={attendanceTotal.data?.total} loading={attendanceTotal.isPending} error={attendanceTotal.isError} />
      </div>

      <div className="op-tabs" role="group" aria-label="Attendance view">
        <button className="op-tab" aria-pressed={tab === 'active'} onClick={() => setTab('active')}><UsersRound size={15} /> Checked in</button>
        <button className="op-tab" aria-pressed={tab === 'history'} onClick={() => setTab('history')}><Clock3 size={15} /> Attendance history</button>
      </div>
      {tab === 'active' ? <section className="op-card overflow-hidden">
        <div className="op-card-head"><h2>Checked-in attendees</h2>{active.data && <span className="op-count">{members.length} present</span>}</div>
        {active.isError && <LoadError message={active.data ? 'Could not refresh checked-in attendees. Showing the last loaded list.' : 'Could not load checked-in attendees.'} onRetry={() => active.refetch()} />}
        {active.isPending ? <TableSkeleton label="Loading checked-in attendees" columns={4} /> : active.data && (!members.length ? <p className="op-empty">No attendees are currently checked in.</p> : (
          <>
            <div className="op-scroll"><table className="op-table op-member-table" aria-label="Checked-in attendees">
              <thead><tr>{['Attendee', 'Checked in', 'Status', 'Actions'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
              <tbody>{members.slice((displayPage - 1) * activeLimit, displayPage * activeLimit).map(member => (
                <tr key={member._id}>
                  <MemberCell person={member} />
                  <td className="member-attribute whitespace-nowrap" data-label="Checked in">{updatedAt(member.lastUpdated)}</td>
                  <td className="member-state"><span className="op-status active">Checked in</span></td>
                  <td className="member-actions"><div className="flex gap-1.5">
                    <button className="op-icon" title="Check out" aria-label={'Check out ' + (member.visitor ? member.userName : member.membershipId)} disabled={attendance.isPending || access.isPending || active.isError}
                      onClick={() => attendance.mutate({ type: 'out', id: member.membershipId })}><LogOut size={15} /></button>
                    <button className="op-icon danger" title="Block access" aria-label={'Block access for ' + (member.visitor ? member.userName : member.membershipId)} disabled={attendance.isPending || access.isPending || active.isError}
                      onClick={() => setDialog({ type: 'block', member })}><Ban size={15} /></button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table></div>
            {activePages > 1 && <Pager page={displayPage} pages={activePages} total={members.length} unit="attendee" changePage={setActivePage} />}
          </>
        ))}
      </section> : <section className="op-card overflow-hidden" aria-busy={history.isFetching}>
        <div className="op-card-head"><h2>Attendance history</h2>{history.data && <span className="op-count">{history.data.total} {history.data.total === 1 ? 'record' : 'records'}</span>}</div>
        <div className="flex flex-wrap items-center gap-2 px-4 pb-4 sm:px-5">
          <label className="op-search w-full sm:w-auto sm:flex-1"><Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Filter history by membership ID or visitor reference" placeholder="Membership ID or visitor reference" value={search} onChange={event => setSearch(event.target.value)} />
          </label>
          <label className="op-field"><span className="sr-only">Attendance action</span>
            <select aria-label="Attendance action" value={action} onChange={event => { setAction(event.target.value); setHistoryPage(1); }}>
              <option value="">All actions</option><option value="IN">Check-in</option><option value="OUT">Check-out</option>
            </select>
          </label>
          <label className="op-field"><span className="sr-only">Rows per page</span>
            <select aria-label="Rows per page" value={limit} onChange={event => { setLimit(Number(event.target.value)); setHistoryPage(1); }}>
              {[10, 20, 50].map(size => <option value={size} key={size}>{size} per page</option>)}
            </select>
          </label>
          {(action || search) && <button className="op-secondary" onClick={() => { setSearch(''); setFilter(''); setAction(''); setHistoryPage(1); }}>Clear filters</button>}
        </div>
        {history.isPlaceholderData && <p className="op-caption px-4 pb-3" role="status">Loading the selected page…</p>}
        {history.isError && <LoadError message={history.data ? 'Could not refresh attendance history. Showing the last loaded records.' : 'Could not load attendance history.'} onRetry={() => history.refetch()} />}
        {history.isPending ? <TableSkeleton label="Loading attendance history" columns={3} /> : history.data && (!records.length ? <p className="op-empty">No attendance records found.</p> : (
          <div className="op-scroll"><table className="op-table op-member-table" aria-label="Attendance history">
            <thead><tr>{['Attendee', 'Action', 'Recorded at'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
            <tbody>{records.map(record => (
              <tr key={record._id}><MemberCell person={record} />
                <td className="member-actions"><span className={'op-status ' + (record.action === 'IN' ? 'active' : 'rejected')}>{record.action === 'IN' ? 'Check-in' : 'Check-out'}</span></td>
                <td className="member-attribute" data-label="Recorded at">{updatedAt(record.timestamp)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ))}
        {history.data && <Pager page={history.data.page} pages={Math.max(1, history.data.totalPages)} total={history.data.total} unit="record" changePage={setHistoryPage} pending={history.isPlaceholderData || history.isError} />}
      </section>}

      {dialog && <PortalDialog labelledBy="makerspace-access-title" busy={access.isPending} onClose={closeAccessDialog}>
        <div className="op-dialog-head"><h2 id="makerspace-access-title">{restoring ? 'Restore makerspace access' : 'Block makerspace access'}</h2></div>
        <form onSubmit={event => { event.preventDefault(); const id = restoring ? restoreId.trim() : dialog.member.membershipId; if (id && !access.isPending) access.mutate({ type: dialog.type, id, name: dialog.member?.visitor ? dialog.member.userName : undefined }); }}>
          <div className="p-5">
            {restoring ? <label className="op-field">Blocked membership ID or visitor reference<input required value={restoreId} autoComplete="off" disabled={access.isPending} onChange={event => setRestoreId(event.target.value)} /></label> : dialog.member.visitor ? <>
              <p className="op-caption [overflow-wrap:anywhere]">{dialog.member.userName} will be checked out. Their current browser will be blocked from checking in again until access is restored.</p>
              <p className="op-caption mt-2 [overflow-wrap:anywhere]">Visitor reference <code>{dialog.member.membershipId}</code></p>
            </> : <p className="op-caption [overflow-wrap:anywhere]">{dialog.member.userName || dialog.member.membershipId} will be checked out and blocked from checking in again until access is restored.</p>}
          </div>
          {access.isError && <FormAlert className="mx-5 mb-4">{access.error?.response?.data?.message || 'Could not update makerspace access. Check your connection and try again.'}</FormAlert>}
          <div className="op-dialog-foot">
            <button type="button" className="op-secondary" disabled={access.isPending} onClick={closeAccessDialog}>Cancel</button>
            <button className={restoring ? 'op-primary' : 'op-danger'} disabled={access.isPending || (restoring && !restoreId.trim())}>{access.isPending ? 'Saving…' : restoring ? 'Restore access' : 'Block access'}</button>
          </div>
        </form>
      </PortalDialog>}
    </div>
  );
}
