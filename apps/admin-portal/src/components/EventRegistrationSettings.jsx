import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListChecks, Search } from 'lucide-react';
import { fetchEventRegistration, fetchForms } from '../api/formsService';
import FormAlert from './FormAlert';
import './event-registration-settings.css';

function FormPicker({ clubId, eventId, mutation, onSaved }) {
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const query = useQuery({
    queryKey: ['forms', 'event-picker', clubId, eventId, search, page],
    queryFn: ({ signal }) => fetchForms({
      clubId: clubId || 'organization', forEvent: eventId, status: 'live', page, limit: 10, search,
    }, signal),
    retry: false,
    staleTime: 0,
  });
  const forms = (query.data?.forms ?? []).filter((form) => !form.eventId || form.eventId === eventId);

  function applySearch() {
    setSearch(input.trim());
    setPage(1);
  }

  return <div className="event-registration-group">
    <div className="event-registration-search">
      <label className="op-field">Find a live form
        <input type="search" value={input} maxLength={160} placeholder="Search by title" disabled={mutation.isPending}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); applySearch(); } }} />
      </label>
      <button type="button" className="op-secondary" disabled={mutation.isPending} onClick={applySearch}><Search size={15} /> Search</button>
    </div>
    {query.isPending && <p className="op-caption" role="status">Looking for live forms…</p>}
    {query.isError && <FormAlert>Could not load eligible forms. <button type="button" className="event-registration-link" onClick={() => query.refetch()}>Try again</button></FormAlert>}
    {forms.length > 0 && <label className="op-field">Live forms in this workspace
      <select value={forms.some((form) => form.id === selected?.id) ? selected.id : ''} disabled={mutation.isPending}
        onChange={(event) => setSelected(forms.find((form) => form.id === event.target.value) || null)}>
        <option value="">Choose a form</option>
        {forms.map((form) => <option key={form.id} value={form.id}>{form.draft.title || 'Untitled form'}</option>)}
      </select>
    </label>}
    {query.isSuccess && !forms.length && <p className="op-caption">{search ? 'No eligible forms match your search.' : 'There are no eligible live forms in this workspace.'} <a className="event-registration-link" href="/forms" target="_blank" rel="noreferrer">Manage forms</a></p>}
    {query.data?.totalPages > 1 && <nav className="event-registration-actions" aria-label="Eligible form pages">
      <button type="button" className="op-secondary" disabled={page <= 1 || mutation.isPending} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="op-caption">Page {page} of {query.data.totalPages}</span>
      <button type="button" className="op-secondary" disabled={page >= query.data.totalPages || mutation.isPending} onClick={() => setPage(page + 1)}>Next</button>
    </nav>}
    {selected && <p className="op-caption">Selected form <strong>{selected.draft.title || 'Untitled form'}</strong></p>}
    <button type="button" className="op-secondary" disabled={!selected || query.isError || mutation.isPending}
      onClick={() => mutation.mutate({ formId: selected.id, expectedFormId: null }, { onSuccess: onSaved })}>
      {mutation.isPending ? 'Linking…' : 'Link IEDC form'}
    </button>
  </div>;
}

export default function EventRegistrationSettings({ eventId, clubId, legacyUrl, savedLegacyUrl, onLegacyUrlChange, mutation }) {
  const headingId = useId();
  const [view, setView] = useState(null);
  const [confirmDetach, setConfirmDetach] = useState(false);
  const [message, setMessage] = useState('');
  const query = useQuery({
    queryKey: ['event-registration', eventId],
    queryFn: ({ signal }) => fetchEventRegistration(eventId, signal),
    enabled: Boolean(eventId),
    retry: false,
    staleTime: 0,
  });
  const attached = query.data;
  const activeView = view || (attached ? 'hosted' : 'external');
  const settled = !eventId || query.isSuccess;
  const currentMethod = attached ? 'IEDC form' : 'External link';
  const error = mutation.error;
  const conflict = error?.response?.status === 409;

  function selectView(next) {
    setView(next);
    setConfirmDetach(false);
    setMessage('');
    mutation.reset();
  }

  function saved(form) {
    setView(null);
    setConfirmDetach(false);
    setMessage(form ? 'IEDC form linked.' : 'IEDC form detached.');
  }

  return <section className="event-editor-panel event-registration-settings" aria-labelledby={headingId}>
    <h3 className="op-section-title" id={headingId}><ListChecks size={16} aria-hidden="true" /> Registration</h3>
    <div className="event-registration-actions" role="group" aria-label="Registration method">
      <button type="button" className="op-tab" aria-pressed={activeView === 'external'} disabled={!settled || mutation.isPending} onClick={() => selectView('external')}>External link</button>
      <button type="button" className="op-tab" aria-pressed={activeView === 'hosted'} disabled={!settled || mutation.isPending} onClick={() => selectView('hosted')}>IEDC form</button>
    </div>
    {!eventId && <p className="op-caption">Save the event first, then reopen it to link an IEDC form.</p>}
    {eventId && settled && <p className="op-caption">Current method <strong>{currentMethod}</strong></p>}
    {eventId && query.isPending && <p className="op-caption" role="status">Loading registration settings…</p>}
    {query.isError && <FormAlert>Could not load the current registration method. <button type="button" className="event-registration-link" onClick={() => query.refetch()}>Try again</button></FormAlert>}
    {message && <p className="op-caption" role="status">{message}</p>}
    {error && <FormAlert>
      {conflict ? 'Registration settings or form eligibility changed. Review the current selection before trying again.'
        : error.response?.data?.message || 'Could not update registration. Try again.'}
    </FormAlert>}
    {activeView === 'external' && <div className="event-registration-group">
      <label className="op-field">Registration link
        <input inputMode="url" value={legacyUrl ?? ''} onChange={(event) => onLegacyUrlChange(event.target.value)} placeholder="https://forms.gle/…" />
      </label>
      {attached && <>
        <p className="op-caption">The IEDC form is attached. Detaching it restores the previously saved external registration link, if there is one. Save event changes to update that link.</p>
        {confirmDetach ? <>
          <p className="op-caption">{savedLegacyUrl?.trim()
            ? 'The saved external registration link will take over. Existing form responses stay available.'
            : 'No external registration link is saved. Existing form responses stay available.'}</p>
          <div className="event-registration-actions">
            <button type="button" className="op-secondary" disabled={mutation.isPending} onClick={() => setConfirmDetach(false)}>Cancel</button>
            <button type="button" className="op-danger" disabled={mutation.isPending || !settled}
              onClick={() => mutation.mutate({ formId: null, expectedFormId: attached.id }, { onSuccess: saved })}>
              {mutation.isPending ? 'Detaching…' : 'Detach IEDC form'}
            </button>
          </div>
        </> : <button type="button" className="op-secondary" disabled={mutation.isPending || !settled} onClick={() => setConfirmDetach(true)}>Switch to external link</button>}
      </>}
    </div>}
    {activeView === 'hosted' && eventId && (attached ? <div className="event-registration-group">
        <p className="event-registration-current"><strong>{attached.draft.title || 'Untitled form'}</strong><span>{attached.status === 'closed' ? 'Closed' : 'Live'}</span></p>
        <p className="op-caption">{attached.status === 'closed'
          ? 'This form is attached and closed. The external registration link stays inactive.'
          : 'This form is attached. Link changes take effect immediately, separately from event edits.'}</p>
        <a className="event-registration-link" href={`/forms/${attached.id}`} target="_blank" rel="noreferrer">Manage linked form</a>
      </div> : settled && <>
        <p className="op-caption">Linking takes effect immediately and pauses the external registration link. Only live forms in this workspace can be linked.</p>
        <FormPicker clubId={clubId} eventId={eventId} mutation={mutation} onSaved={saved} />
      </>)}
  </section>;
}
