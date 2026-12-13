import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ListChecks } from 'lucide-react';
import { fetchEventRegistration } from '../api/formsService';
import EventRegistrationFormPicker from './EventRegistrationFormPicker';
import FormAlert from './FormAlert';
import './event-registration-settings.css';

export default function EventRegistrationSettings({ eventId, clubId, legacyUrl, savedLegacyUrl, onLegacyUrlChange, mutation, newMethod, onNewMethodChange, newSelection, onNewSelectionChange, selectionError, pickerId, disabled }) {
  const headingId = useId();
  const [view, setView] = useState(null);
  const [confirmDetach, setConfirmDetach] = useState(false);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState(null);
  const query = useQuery({
    queryKey: ['event-registration', eventId],
    queryFn: ({ signal }) => fetchEventRegistration(eventId, signal),
    enabled: Boolean(eventId),
    retry: false,
    staleTime: 0,
  });
  const attached = query.data;
  const activeView = eventId ? view || (attached ? 'hosted' : 'external') : newMethod;
  const settled = !eventId || query.isSuccess;
  const currentMethod = attached ? 'IEDC form' : 'External link';
  const error = mutation.error;
  const conflict = error?.response?.status === 409;

  function selectView(next) {
    if (!eventId) {
      onNewMethodChange(next);
      return;
    }
    setView(next);
    setConfirmDetach(false);
    setMessage('');
    mutation.reset();
  }

  function saved(form) {
    setView(null);
    setConfirmDetach(false);
    setSelected(null);
    setMessage(form ? 'IEDC form linked.' : 'IEDC form detached.');
  }

  return <section className="event-editor-panel event-registration-settings" aria-labelledby={headingId}>
    <h3 className="op-section-title" id={headingId}><ListChecks size={16} aria-hidden="true" /> Registration</h3>
    <div className="event-registration-actions" role="group" aria-label="Registration method">
      <button type="button" className="op-tab" aria-pressed={activeView === 'external'} disabled={!settled || mutation.isPending} onClick={() => selectView('external')}>External link</button>
      <button type="button" className="op-tab" aria-pressed={activeView === 'hosted'} disabled={!settled || mutation.isPending} onClick={() => selectView('hosted')}>IEDC form</button>
    </div>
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
    {activeView === 'hosted' && !eventId && <div className="event-registration-group">
      <EventRegistrationFormPicker key={clubId} clubId={clubId} selected={newSelection} onSelect={onNewSelectionChange}
        inputId={pickerId} error={selectionError} disabled={disabled} />
      <p className="op-caption">The selected form will be linked when you save the event.</p>
    </div>}
    {activeView === 'hosted' && eventId && (attached ? <div className="event-registration-group">
        <p className="event-registration-current"><strong>{attached.draft.title || 'Untitled form'}</strong><span>{attached.status === 'closed' ? 'Closed' : 'Live'}</span></p>
        <p className="op-caption">{attached.status === 'closed'
          ? 'This form is attached and closed. The external registration link stays inactive.'
          : 'This form is attached. Link changes take effect immediately, separately from event edits.'}</p>
        <a className="event-registration-link" href={`/forms/${attached.id}`} target="_blank" rel="noreferrer">Manage linked form</a>
      </div> : settled && <>
        <p className="op-caption">Linking takes effect immediately and pauses the external registration link. Only live forms in this workspace can be linked.</p>
        <div className="event-registration-group">
          <EventRegistrationFormPicker clubId={clubId} eventId={eventId} selected={selected} onSelect={setSelected}
            disabled={mutation.isPending} />
          <button type="button" className="op-secondary" disabled={!selected || mutation.isPending}
            onClick={() => mutation.mutate({ formId: selected.id, expectedFormId: null }, { onSuccess: saved })}>
            {mutation.isPending ? 'Linking…' : 'Link IEDC form'}
          </button>
        </div>
      </>)}
  </section>;
}
