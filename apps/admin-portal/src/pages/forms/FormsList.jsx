import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { me } from '../../api/authService';
import { createForm, fetchForms } from '../../api/formsService';
import FormAlert from '../../components/FormAlert';
import PageSkeleton from '../../components/PageSkeleton';
import { useViewMode } from '../../context/ViewModeContext';
import { FormDate, FormsLoadError, FormsPager, FormStatus } from './FormsUI';
import { errorMessage, pageSize } from './formsUtils';

export default function FormsList() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { mode, clubId } = useViewMode();
  const { data: user } = useQuery({ queryKey: ['me'], queryFn: me });
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const activeClub = mode === 'club' ? clubId : null;
  const scope = activeClub || 'organization';
  const workspaceName = (id) => id ? user?.workspaces?.find((club) => club.id === id)?.name || 'Club workspace' : 'IEDC workspace';
  const query = useQuery({
    queryKey: ['forms', 'summary', scope, search, page],
    queryFn: ({ signal }) => fetchForms({ view: 'summary', page, limit: pageSize, search, clubId: scope }, signal),
    retry: false,
  });
  const create = useMutation({
    mutationFn: () => createForm(activeClub),
    onSuccess: (form) => {
      client.invalidateQueries({ queryKey: ['forms'] });
      navigate(`/forms/${form.id}`);
    },
  });

  return <div className="op-page">
    <header className="op-header">
      <div><h1>Forms</h1><p>Create shareable forms and review responses for {workspaceName(activeClub)}.</p></div>
      <button type="button" className="op-primary" disabled={create.isPending} onClick={() => create.mutate()}>
        <Plus size={16} />{create.isPending ? 'Creating…' : 'New form'}
      </button>
    </header>
    {create.isError && <FormAlert>{errorMessage(create.error, 'Could not create a form. Try again.')}</FormAlert>}
    <section className="op-card" aria-label="Forms list">
      <div className="op-card-head">
        <form className="op-actions forms-search" onSubmit={(event) => {
          event.preventDefault();
          setSearch(input.trim());
          setPage(1);
        }}>
          <label className="op-field"><span className="sr-only">Search forms</span><input value={input} onChange={(event) => setInput(event.target.value)} placeholder="Search by title" maxLength={160} /></label>
          <button className="op-secondary" type="submit"><Search size={15} /> Search</button>
          {search && <button className="forms-text-link" type="button" onClick={() => { setInput(''); setSearch(''); setPage(1); }}>Clear</button>}
        </form>
      </div>
      {query.isPending && <PageSkeleton />}
      {query.isError && <FormsLoadError query={query} fallback="Could not load forms." />}
      {query.data && (query.data.forms.length ? <div className="op-scroll">
        <table className="op-table">
          <thead><tr><th scope="col">Form</th><th scope="col">Workspace</th><th scope="col">Status</th><th scope="col">Responses</th><th scope="col">Updated</th></tr></thead>
          <tbody>{query.data.forms.map((form) => <tr key={form.id}>
            <th scope="row" className="forms-table-title"><Link className="forms-text-link" to={`/forms/${form.id}`}>{form.draft.title || 'Untitled form'}</Link></th>
            <td>{workspaceName(form.clubId)}</td><td><FormStatus status={form.status} /></td>
            <td><Link className="forms-text-link" to={`/forms/${form.id}/responses`} aria-label={`View responses for ${form.draft.title || 'Untitled form'}`}>{form.responseCount}</Link></td>
            <td><FormDate value={form.updatedAt} /></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="op-empty">{search ? 'No forms match your search.' : 'There are no forms in this workspace yet.'}</p>)}
      <FormsPager data={query.data} page={page} setPage={setPage} noun="form" />
    </section>
  </div>;
}
