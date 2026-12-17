import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, X } from 'lucide-react';
import { me } from '../../api/authService';
import { createForm, fetchForms } from '../../api/formsService';
import FormAlert from '../../components/FormAlert';
import PageSkeleton from '../../components/PageSkeleton';
import PortalDialog from '../../components/PortalDialog';
import { useViewMode } from '../../context/ViewModeContext';
import { FormDate, FormsLoadError, FormsPager, FormStatus } from './FormsUI';
import { errorMessage, pageSize } from './formsUtils';

function NewFormDialog({ workspaceName, destination, creation, onClose }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [templateId, setTemplateId] = useState('');
  const creating = useRef(false);
  const busy = creation.isPending;
  const query = useQuery({
    queryKey: ['forms', 'templates', search, page],
    queryFn: ({ signal }) => fetchForms({ view: 'picker', page, limit: 8, search }, signal),
    retry: false,
  });

  function start(template) {
    if (creating.current) return;
    creating.current = true;
    creation.mutate(template, { onSettled: () => { creating.current = false; } });
  }

  function changePage(nextPage) {
    setPage(nextPage);
    setTemplateId('');
    creation.reset();
  }

  return <PortalDialog labelledBy="new-form-title" className="forms-create-dialog" busy={busy} onClose={onClose}>
    <header className="op-dialog-head">
      <div><h2 id="new-form-title">New form</h2><p>Create a draft in {destination}.</p></div>
      <button type="button" className="op-icon" aria-label="Close" onClick={onClose} disabled={busy}><X size={17} /></button>
    </header>
    <div className="forms-create-body">
      <h3>Copy an existing form</h3>
      <p className="forms-field-help">Copy its questions and settings into an independent draft.</p>
      <form className="op-actions forms-search" onSubmit={(event) => {
        event.preventDefault();
        setSearch(input.trim());
        changePage(1);
      }}>
        <label className="op-field"><span className="sr-only">Search existing forms</span><input type="search" value={input} onChange={(event) => setInput(event.target.value)} placeholder="Search by title" maxLength={160} disabled={busy} /></label>
        <button className="op-secondary" type="submit" disabled={busy}><Search size={15} /> Search</button>
      </form>
      <div aria-busy={query.isPending}>
        {query.isPending && <p className="op-empty" role="status">Loading forms…</p>}
        {query.isError && <FormsLoadError query={query} fallback="Could not load existing forms." />}
        {query.data && (query.data.forms.length ? <>
          <fieldset className="forms-template-options" disabled={busy}>
            <legend className="sr-only">Choose an existing form</legend>
            {query.data.forms.map((form) => <label className="forms-template-option" key={form.id}>
              <input type="radio" name="form-template" checked={templateId === form.id} onChange={() => { setTemplateId(form.id); creation.reset(); }} />
              <span className="forms-template-detail"><strong>{form.draft.title || 'Untitled form'}</strong><span className="forms-field-help">{workspaceName(form.clubId)}</span></span>
              <FormStatus status={form.status} />
            </label>)}
          </fieldset>
          {!busy && <FormsPager data={query.data} page={page} setPage={changePage} noun="template" />}
        </> : <p className="op-empty">{search ? 'No forms match your search.' : 'There are no existing forms to copy.'}</p>)}
      </div>
      {creation.isError && <FormAlert>{errorMessage(creation.error, 'Could not create a form. Try again.')}</FormAlert>}
    </div>
    <footer className="op-dialog-foot">
      <button type="button" className="op-secondary" disabled={busy} onClick={() => start(undefined)}>{busy && !creation.variables ? 'Creating…' : 'Start blank'}</button>
      <button type="button" className="op-primary" disabled={busy || !templateId || !query.data?.forms.some((form) => form.id === templateId)} onClick={() => start(templateId)}>{busy && creation.variables ? 'Creating…' : 'Use template'}</button>
    </footer>
  </PortalDialog>;
}

export default function FormsList({ children }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { mode, clubId } = useViewMode();
  const { data: user } = useQuery({ queryKey: ['me'], queryFn: me });
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showCreate, setShowCreate] = useState(false);
  const activeClub = mode === 'club' ? clubId : null;
  const scope = activeClub || 'organization';
  const workspaceName = (id) => id ? user?.workspaces?.find((club) => club.id === id)?.name || 'Club workspace' : 'IEDC workspace';
  const query = useQuery({
    queryKey: ['forms', 'summary', scope, search, page],
    queryFn: ({ signal }) => fetchForms({ view: 'summary', page, limit: pageSize, search, clubId: scope }, signal),
    retry: false,
  });
  const create = useMutation({
    mutationFn: (templateId) => createForm(activeClub, templateId),
    onSuccess: (form) => {
      client.invalidateQueries({ queryKey: ['forms'] });
      navigate(`/forms/${form.id}`);
    },
  });

  return <div className="op-page">
    <header className="op-header">
      <div><h1>Forms</h1><p>Create shareable forms and review responses for {workspaceName(activeClub)}.</p></div>
      <button type="button" className="op-primary" onClick={() => setShowCreate(true)}>
        <Plus size={16} />New form
      </button>
    </header>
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
    {children}
    {showCreate && <NewFormDialog workspaceName={workspaceName} destination={workspaceName(activeClub)} creation={create} onClose={() => { create.reset(); setShowCreate(false); }} />}
  </div>;
}
