import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { fetchForms } from '../api/formsService';
import FormAlert from './FormAlert';

function formTitle(form) {
  return form?.draft?.title || 'Untitled form';
}

export default function EventRegistrationFormPicker({ clubId, eventId, selected, onSelect, disabled, inputId, error }) {
  const generatedId = useId();
  const id = inputId || generatedId;
  const [open, setOpen] = useState(!selected);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [activeIndex, setActiveIndex] = useState(-1);
  const term = input.trim();
  const scope = clubId || 'organization';
  const forEvent = eventId || 'new';

  useEffect(() => {
    const timeout = setTimeout(() => {
      setSearch(term);
      setPage(1);
      setActiveIndex(-1);
    }, 250);
    return () => clearTimeout(timeout);
  }, [term]);

  const query = useQuery({
    queryKey: ['forms', 'event-picker', scope, forEvent, search, page],
    queryFn: ({ signal }) => fetchForms({
      view: 'picker', clubId: scope, forEvent, status: 'live', page, limit: 10, search,
    }, signal),
    enabled: open && term === search,
    retry: false,
  });
  const searching = term !== search || query.isPending;
  const forms = searching || query.isError ? [] : (query.data?.forms ?? [])
    .filter(form => !form.eventId || form.eventId === eventId);
  const active = open ? forms[activeIndex] : null;
  const activeId = active ? id + '-' + active.id : undefined;

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  function close() {
    setOpen(false);
    setInput('');
    setActiveIndex(-1);
  }

  function choose(form) {
    onSelect(form);
    close();
  }

  function onKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (forms.length) {
        setActiveIndex(index => {
          if (!open || index < 0) return event.key === 'ArrowDown' ? 0 : forms.length - 1;
          return (index + (event.key === 'ArrowDown' ? 1 : -1) + forms.length) % forms.length;
        });
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active) choose(active);
      else setOpen(true);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }

  return <div className="event-form-picker" onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) close();
  }}>
    <label className="op-field" htmlFor={id}>Find a live form</label>
    <div className="event-form-picker-input">
      <input id={id} role="combobox" type="text" autoComplete="off" maxLength={160}
        aria-invalid={Boolean(error) || undefined} aria-describedby={error ? id + '-error' : undefined}
        aria-autocomplete="list" aria-expanded={open && !disabled} aria-controls={id + '-results'}
        aria-activedescendant={activeId}
        value={open ? input : selected ? formTitle(selected) : ''} placeholder="Search by title"
        disabled={disabled} onFocus={() => setOpen(true)} onClick={() => setOpen(true)}
        onChange={(event) => { setInput(event.target.value); setOpen(true); setActiveIndex(-1); }}
        onKeyDown={onKeyDown} />
      <ChevronDown size={16} aria-hidden="true" />
    </div>
    <div className="event-form-picker-popup" hidden={!open || disabled}>
      <ul id={id + '-results'} role="listbox" aria-label="Eligible live forms" className="event-form-picker-results">
        {forms.map((form, index) => <li key={form.id} id={id + '-' + form.id} role="option"
          aria-selected={form.id === selected?.id} className={index === activeIndex ? 'is-active' : undefined}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(form)}>
          {formTitle(form)}
        </li>)}
      </ul>
      {searching && <p className="op-caption" role="status">Looking for live forms…</p>}
      {!searching && query.isError && <FormAlert>Could not load eligible forms. <button type="button" className="event-registration-link" onClick={() => query.refetch()}>Try again</button></FormAlert>}
      {!searching && query.isSuccess && !forms.length && <p className="op-caption" role="status">
        {search ? 'No eligible forms match your search.' : 'There are no eligible live forms in this workspace.'}{' '}
        <a className="event-registration-link" href="/forms" target="_blank" rel="noreferrer">Manage forms</a>
      </p>}
      {!searching && query.data?.totalPages > 1 && <nav className="event-registration-actions" aria-label="Eligible form pages">
        <button type="button" className="op-secondary" disabled={page <= 1}
          onClick={() => { setPage(page - 1); setActiveIndex(-1); }}>Previous</button>
        <span className="op-caption">Page {page} of {query.data.totalPages}</span>
        <button type="button" className="op-secondary" disabled={page >= query.data.totalPages}
          onClick={() => { setPage(page + 1); setActiveIndex(-1); }}>Next</button>
      </nav>}
    </div>
    {error && <p id={id + '-error'} className="event-field-error" role="alert">{error}</p>}
    {open && selected && <p className="op-caption">Selected form <strong>{formTitle(selected)}</strong></p>}
  </div>;
}
