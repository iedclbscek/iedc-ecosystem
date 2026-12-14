import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useBlocker, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowLeft, ArrowUp, ClipboardCopy, ExternalLink, Eye, GripVertical, Plus, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import FormFields from '../../../../../shared/FormFields.jsx';
import FormMarkdown from '../../../../../shared/FormMarkdown.jsx';
import { changeFormStatus, fetchForm, saveForm } from '../../api/formsService';
import FormAlert from '../../components/FormAlert';
import PageSkeleton from '../../components/PageSkeleton';
import PortalDialog from '../../components/PortalDialog';
import FormsMarkdownEditor from './FormsMarkdownEditor';
import { FormsLoadError, FormStatus } from './FormsUI';
import { errorMessage, publicFormUrl } from './formsUtils';

const types = {
  text: 'Short text', textarea: 'Long text', email: 'Email', tel: 'Phone',
  number: 'Number', date: 'Date', select: 'Dropdown', radio: 'Single choice', checkbox: 'Multiple choice',
};
const choiceTypes = new Set(['select', 'radio', 'checkbox']);
// Stable sensor options keep drag activators from rebuilding during edits.
const pointerOptions = { activationConstraint: { distance: 5 } };
const keyboardOptions = { coordinateGetter: sortableKeyboardCoordinates };

const emailOutcomes = {
  requested: {
    label: 'Requested',
    description: 'Sent when a registration is submitted for approval.',
    subject: 'Registration requested for {{formTitle}}',
    body: 'We received your registration for **{{formTitle}}**. It is pending approval.\n\n[Check your registration status]({{statusLink}})',
  },
  going: {
    label: 'Going',
    description: 'Sent when a registration is confirmed automatically or approved manually.',
    subject: 'Registration confirmed for {{formTitle}}',
    body: 'Your registration for **{{formTitle}}** is confirmed.\n\n[View your registration]({{statusLink}})',
  },
  rejected: {
    label: 'Rejected',
    description: 'Sent when a registration is declined.',
    subject: 'Registration declined for {{formTitle}}',
    body: 'Your registration for **{{formTitle}}** was declined.\n\n[View your registration status]({{statusLink}})',
  },
};

function emailFields(fields) {
  return fields.filter(({ type, required }) => type === 'email' && required);
}

function FormEmailSettings({ settings, fields, disabled, onChange }) {
  const [outcome, setOutcome] = useState('requested');
  const recipients = emailFields(fields);
  const fieldId = recipients.some(({ id }) => id === settings?.fieldId) ? settings.fieldId : '';
  const template = settings?.[outcome];
  const { label, description } = emailOutcomes[outcome];

  function toggle(enabled) {
    const defaults = Object.fromEntries(Object.entries(emailOutcomes).map(([key, { subject, body }]) => [key, { subject, body }]));
    onChange({ fieldId: '', ...defaults, ...settings, enabled });
  }

  function updateTemplate(change) {
    onChange({ ...settings, [outcome]: { ...template, ...change } });
  }

  return <section className="op-card" aria-labelledby="email-settings-heading">
    <header className="op-card-head"><h2 id="email-settings-heading">Registration emails</h2></header>
    <fieldset className="forms-settings" disabled={disabled}>
      <FormSwitch label="Send registration emails" checked={Boolean(settings?.enabled)} onChange={toggle} />
      {settings?.enabled && <>
        <p className="forms-field-help">Publish to apply changes. Existing registrations keep their original email settings.</p>
        <label className="op-field">Recipient email field
          <select value={fieldId} disabled={!recipients.length} aria-describedby="form-email-recipient-help"
            onChange={(event) => onChange({ ...settings, fieldId: event.target.value })}>
            <option value="">Choose an Email question</option>
            {recipients.map(({ id, label }) => <option key={id} value={id}>
              {label || `Question ${fields.findIndex((field) => field.id === id) + 1}`}
            </option>)}
          </select>
          <span className="forms-field-help" id="form-email-recipient-help">
            {recipients.length ? 'Choose the question that asks for the registrant’s email address.'
              : 'Add an Email question and turn on Required to select it here.'}
          </span>
        </label>
        <div className="op-actions" role="group" aria-label="Email template">
          {Object.entries(emailOutcomes).map(([key, { label: name }]) => <button type="button" key={key}
            className={outcome === key ? 'op-primary' : 'op-secondary'} aria-pressed={outcome === key}
            onClick={() => setOutcome(key)}>{name}</button>)}
        </div>
        <p className="forms-field-help">{description}</p>
        <label className="op-field">{label} email subject
          <input value={template?.subject ?? ''} maxLength={160} onChange={(event) => updateTemplate({ subject: event.target.value })} />
        </label>
        <FormsMarkdownEditor key={outcome} label={`${label} email body`} value={template?.body ?? ''} onChange={(body) => updateTemplate({ body })} />
        <p className="forms-field-help">
          Use <code>{'{{formTitle}}'}</code> in the subject or body. To place the private status link in the body, use
          {' '}<code>{'[View status]({{statusLink}})'}</code>. Otherwise the link appears in the email footer.
        </p>
      </>}
    </fieldset>
  </section>;
}

function FormSwitch({ label, checked, onChange }) {
  return <label className="forms-switch">
    <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    <span className="forms-switch-track" aria-hidden="true" />
    {label}
  </label>;
}

const FieldEditor = memo(function FieldEditor({ field, index, count, disabled, updateField, move, removeField }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: field.id, disabled,
  });
  const name = field.label || `Question ${index + 1}`;

  return <li ref={setNodeRef} className="op-card forms-question" data-dragging={isDragging}
    style={{ transform: CSS.Transform.toString(transform), transition }}>
    <header className="op-card-head">
      <div className="op-actions">
        <button type="button" className="op-icon forms-grip" ref={setActivatorNodeRef} {...attributes} {...listeners}
          aria-label={`Drag to reorder ${name}`} disabled={disabled}><GripVertical size={17} /></button>
        <h3>{name}</h3>
      </div>
      <div className="op-actions">
        <button type="button" className="op-icon" aria-label={`Move ${name} up`} disabled={disabled || index === 0} onClick={() => move(index, index - 1)}><ArrowUp size={16} /></button>
        <button type="button" className="op-icon" aria-label={`Move ${name} down`} disabled={disabled || index === count - 1} onClick={() => move(index, index + 1)}><ArrowDown size={16} /></button>
        <button type="button" className="op-icon danger" aria-label={`Remove ${name}`} disabled={disabled} onClick={() => removeField(field.id)}><Trash2 size={16} /></button>
      </div>
    </header>
    <FieldSettings field={field} disabled={disabled} updateField={updateField} />
  </li>;
});

const FieldSettings = memo(function FieldSettings({ field, disabled, updateField }) {
  function update(patch) {
    updateField(field.id, patch);
  }

  function setType(type) {
    update({ type, options: choiceTypes.has(type) ? field.options : [] });
  }

  return <fieldset className="forms-settings" disabled={disabled}>
    <div className="forms-question-columns">
      <label className="op-field">Question label<input value={field.label} maxLength={160} onChange={(event) => update({ label: event.target.value })} /></label>
      <label className="op-field">Field type<select value={field.type} onChange={(event) => setType(event.target.value)}>
        {Object.entries(types).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
    </div>
    <label className="op-field">Help text<input value={field.helpText} maxLength={500} onChange={(event) => update({ helpText: event.target.value })} /></label>
    {choiceTypes.has(field.type) && <div className="forms-options">
      {field.options.map((option, optionIndex) => <div className="forms-option" key={optionIndex}>
        <label className="op-field">Option {optionIndex + 1}<input value={option} maxLength={160} onChange={(event) => update({ options: field.options.map((value, position) => position === optionIndex ? event.target.value : value) })} /></label>
        <button type="button" className="op-icon danger" aria-label={`Remove option ${optionIndex + 1}`} onClick={() => update({ options: field.options.filter((_, position) => position !== optionIndex) })}><X size={15} /></button>
      </div>)}
      <button type="button" className="op-secondary" disabled={field.options.length >= 30} onClick={() => update({ options: [...field.options, ''] })}><Plus size={15} /> Add option</button>
    </div>}
    <FormSwitch label="Required" checked={field.required} onChange={(required) => update({ required })} />
  </fieldset>;
});

function Preview({ definition, onClose }) {
  const [answers, setAnswers] = useState({});
  const [errors, setErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const preview = useMemo(() => ({
    ...definition,
    fields: definition.fields.map((field, index) => ({
      ...field,
      label: field.label || `Question ${index + 1}`,
      options: [...new Set(field.options.map((option) => option.trim()).filter(Boolean))],
    })),
  }), [definition]);
  const changeAnswer = useCallback((id, value) => {
    setAnswers((previous) => ({ ...previous, [id]: value }));
    setErrors((previous) => ({ ...previous, [id]: undefined }));
  }, []);

  return <PortalDialog label="Form preview" onClose={onClose}>
    <header className="op-dialog-head">
      <h2>Form preview</h2>
      <button type="button" className="op-icon" aria-label="Close preview" onClick={onClose}><X size={17} /></button>
    </header>
    <form className="forms-preview" onSubmit={(event) => {
      event.preventDefault();
      const missing = preview.fields.filter(({ id, required, type }) => required && type === 'checkbox' && !answers[id]?.length);
      setErrors(Object.fromEntries(missing.map(({ id }) => [id, 'Choose at least one option.'])));
      if (!missing.length) setSubmitted(true);
    }}>
      <h3>{preview.title || 'Untitled form'}</h3>
      {submitted ? <>
        <div role="status">
          {preview.requireApproval ? <p>Your registration is pending approval.</p>
            : <FormMarkdown text={preview.successMessage || 'Thank you for your response.'} className="forms-markdown" />}
        </div>
        <button type="button" className="op-secondary" onClick={() => setSubmitted(false)}>Back to preview</button>
      </> : <>
        {preview.description && <FormMarkdown text={preview.description} className="forms-markdown" />}
        <FormFields definition={preview} answers={answers} errors={errors} onChange={changeAnswer} />
        <button type="submit" className="op-primary" disabled={!preview.fields.length}>Test submission</button>
      </>}
    </form>
  </PortalDialog>;
}

function Confirmation({ title, text, onClose, onConfirm, action, danger }) {
  return <PortalDialog label={title} onClose={onClose}>
    <header className="op-dialog-head"><h2>{title}</h2></header>
    <p className="forms-confirm-copy">{text}</p>
    <footer className="op-dialog-foot">
      <button type="button" className="op-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className={danger ? 'op-danger' : 'op-primary'} onClick={onConfirm}>{action}</button>
    </footer>
  </PortalDialog>;
}

function publishProblem(definition) {
  if (!definition.title.trim()) return 'Enter a form title before publishing.';
  if (!definition.fields.length) return 'Add at least one question before publishing.';
  for (const [index, field] of definition.fields.entries()) {
    if (!field.label.trim()) return `Enter a label for question ${index + 1}.`;
    if (choiceTypes.has(field.type)) {
      const options = field.options.map((option) => option.trim());
      if (!options.length || options.includes('') || new Set(options).size !== options.length) {
        return `Enter at least one option for “${field.label}” and give each option a unique name.`;
      }
    }
  }
  const { emailNotifications } = definition;
  if (emailNotifications?.enabled) {
    if (!emailFields(definition.fields).some(({ id }) => id === emailNotifications.fieldId)) {
      return 'Choose a required Email question as the recipient field before publishing.';
    }
    for (const [outcome, { label }] of Object.entries(emailOutcomes)) {
      const template = emailNotifications[outcome];
      if (!template?.subject?.trim() || !template?.body?.trim()) {
        return `Enter a subject and body for the ${label} email before publishing.`;
      }
    }
  }
  return '';
}

function registrationProblem({ capacity, redirectUrl }) {
  if (capacity != null && capacity !== '' && (!/^[0-9]+$/.test(capacity) || Number(capacity) < 1 || Number(capacity) > 10000)) {
    return 'Enter a capacity from 1 to 10,000, or leave it blank for unlimited registration.';
  }
  if (!redirectUrl) return '';
  const invalidUrl = 'Enter a complete HTTPS redirect URL without spaces or credentials.';
  const hasControlCharacter = [...redirectUrl].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
  if (!/^https:\/\//i.test(redirectUrl) || /\s/.test(redirectUrl) || hasControlCharacter) return invalidUrl;
  try {
    const url = new URL(redirectUrl);
    return url.username || url.password ? invalidUrl : '';
  } catch {
    return invalidUrl;
  }
}

function Editor({ initial }) {
  const client = useQueryClient();
  const [record, setRecord] = useState(initial);
  const [draft, setDraft] = useState(initial.draft);
  const [working, setWorking] = useState('');
  const [error, setError] = useState(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const lock = useRef(false);
  const approvedLeave = useRef(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(record.draft);
  const busy = Boolean(working);
  const blocker = useBlocker(() => (dirty || lock.current) && !approvedLeave.current);
  const sensors = useSensors(
    useSensor(PointerSensor, pointerOptions),
    useSensor(KeyboardSensor, keyboardOptions),
  );
  // Keep the sortable context stable while question text changes.
  const orderedFieldIds = JSON.stringify(draft.fields.map(({ id }) => id));
  const sortableItems = useMemo(() => JSON.parse(orderedFieldIds), [orderedFieldIds]);
  const shareUrl = record.publishedVersion ? publicFormUrl(record.slug) : '';

  useEffect(() => {
    if (!dirty && !busy) return;
    const beforeUnload = (event) => { event.preventDefault(); event.returnValue = ''; };
    const shellNavigate = (event) => {
      event.preventDefault();
      if (lock.current) {
        toast('Wait for the current form update to finish.');
        return;
      }
      setConfirm({
        title: 'Leave unsaved changes?',
        text: 'Your latest edits will be lost.',
        action: 'Leave page',
        run: () => {
          approvedLeave.current = true;
          Promise.resolve(event.detail()).finally(() => { approvedLeave.current = false; });
        },
      });
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('iedc:navigate', shellNavigate);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('iedc:navigate', shellNavigate);
    };
  }, [dirty, busy]);

  function accept(next, keepEdits = false) {
    setRecord(next);
    if (!keepEdits) setDraft(next.draft);
    client.setQueryData(['form', next.id], next);
    client.invalidateQueries({ queryKey: ['forms'] });
  }

  async function perform(action) {
    if (lock.current) return;
    if (action === 'save' || action === 'publish') {
      const problem = registrationProblem(draft) || (action === 'publish' && publishProblem(draft));
      if (problem) {
        setError({ message: problem });
        return;
      }
    }
    lock.current = true;
    setWorking(action);
    setError(null);
    try {
      let current = record;
      if (action === 'reload') {
        accept(await fetchForm(record.id));
        return;
      }
      if (action === 'save' || (action === 'publish' && dirty)) {
        current = await saveForm(record.id, record.revision, {
          ...draft,
          requireApproval: Boolean(draft.requireApproval),
          capacity: draft.capacity == null || draft.capacity === '' ? null : Number(draft.capacity),
          redirectUrl: draft.redirectUrl || '',
        });
        accept(current);
      }
      if (action !== 'save') accept(await changeFormStatus(record.id, current.revision, action), action === 'close' && dirty);
      toast.success({ save: 'Draft saved', publish: 'Form is live', close: 'Form closed' }[action]);
    } catch (failure) {
      setError({ message: errorMessage(failure, 'Could not update the form. Try again.'), conflict: failure?.response?.status === 409 });
    } finally {
      lock.current = false;
      setWorking('');
    }
  }

  const edit = useCallback((change) => {
    if (!lock.current) setDraft((previous) => ({ ...previous, ...change(previous) }));
  }, []);

  const move = useCallback((from, to) => {
    if (from >= 0 && to >= 0 && from !== to) edit(({ fields }) => ({ fields: arrayMove(fields, from, to) }));
  }, [edit]);

  const updateField = useCallback((id, patch) => {
    edit(({ fields }) => ({ fields: fields.map((field) => field.id === id ? { ...field, ...patch } : field) }));
  }, [edit]);

  const removeField = useCallback((id) => {
    edit(({ fields }) => ({ fields: fields.filter((field) => field.id !== id) }));
  }, [edit]);

  function addQuestion() {
    const id = crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    edit(({ fields }) => ({ fields: [...fields, { id, type: 'text', label: '', helpText: '', required: false, options: [] }] }));
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success('Public link copied');
    } catch {
      toast.error('Could not copy automatically. Select and copy the public link.');
    }
  }

  return <div className="op-page" aria-busy={busy}>
    <header className="op-header">
      <div>
        <Link className="forms-text-link forms-breadcrumb" to="/forms"><ArrowLeft size={14} /> Forms</Link>
        <h1>{record.draft.title || 'Untitled form'}</h1>
        <p><FormStatus status={record.status} /> <span role="status">{busy ? 'Updating…' : dirty ? 'Unsaved changes' : 'Draft saved'}</span></p>
      </div>
      <div className="op-actions">
        <Link className="op-secondary" to={`/forms/${record.id}/responses`}>Responses</Link>
        <button type="button" className="op-secondary" disabled={busy} onClick={() => setPreviewOpen(true)}><Eye size={16} /> Preview</button>
        <button type="button" className="op-secondary" disabled={busy || !dirty} onClick={() => perform('save')}>Save draft</button>
        <button type="button" className="op-primary" disabled={busy} onClick={() => perform('publish')}>{record.status === 'closed' ? 'Reopen form' : record.status === 'live' ? 'Publish changes' : 'Publish'}</button>
      </div>
    </header>
    {error && <FormAlert>
      {error.message}{error.conflict && <> <button type="button" className="forms-text-link" disabled={busy} onClick={() => setConfirm({
        title: 'Load the latest saved form?',
        text: 'Any unsaved edits on this page will be lost.',
        action: 'Load latest',
        run: () => perform('reload'),
      })}>Load latest saved form</button></>}
    </FormAlert>}
    {shareUrl && <section className="op-card forms-sharing" aria-label="Public form link">
      <label className="op-field">Public link<input readOnly value={shareUrl} onFocus={(event) => event.currentTarget.select()} /></label>
      <div className="op-actions">
        <button type="button" className="op-secondary" onClick={copyLink}><ClipboardCopy size={15} /> Copy link</button>
        <a className="op-secondary" href={shareUrl} target="_blank" rel="noreferrer">Open link <ExternalLink size={15} /></a>
        {record.status === 'live' && <button type="button" className="op-secondary" disabled={busy} onClick={() => setConfirm({
          title: 'Close this form?',
          text: 'The public link will stop accepting submissions. Existing responses stay available.',
          action: 'Close form',
          danger: true,
          run: () => perform('close'),
        })}>Close form</button>}
      </div>
    </section>}
    <section className="op-card" aria-labelledby="form-details-heading">
      <header className="op-card-head"><h2 id="form-details-heading">Form details</h2></header>
      <fieldset className="forms-settings" disabled={busy}>
        <label className="op-field">Title<input value={draft.title} maxLength={160} onChange={(event) => edit(() => ({ title: event.target.value }))} /></label>
        <FormsMarkdownEditor label="Description" value={draft.description} onChange={(description) => edit(() => ({ description }))} />
        <FormsMarkdownEditor label="Confirmation message" value={draft.successMessage} onChange={(successMessage) => edit(() => ({ successMessage }))} />
      </fieldset>
    </section>
    <section className="op-card" aria-labelledby="registration-settings-heading">
      <header className="op-card-head"><h2 id="registration-settings-heading">Registration settings</h2></header>
      <fieldset className="forms-settings forms-registration" disabled={busy}>
        <div className="forms-registration-approval">
          <FormSwitch label="Require approval" checked={Boolean(draft.requireApproval)} onChange={(requireApproval) => edit(() => ({ requireApproval }))} />
          <p>Review pending registrations from the Responses page.</p>
        </div>
        <div className="forms-registration-inputs">
          <label className="op-field">Capacity
            <input inputMode="numeric" value={draft.capacity ?? ''} maxLength={5} placeholder="Unlimited"
              aria-describedby="registration-capacity-help" onChange={(event) => edit(() => ({ capacity: event.target.value }))} />
            <span className="forms-field-help" id="registration-capacity-help">Maximum approved registrations. Leave blank for unlimited.</span>
          </label>
          <label className="op-field">Redirect URL
            <input type="url" value={draft.redirectUrl ?? ''} placeholder="https://chat.whatsapp.com/…"
              aria-describedby="registration-redirect-help" onChange={(event) => edit(() => ({ redirectUrl: event.target.value }))} />
            <span className="forms-field-help" id="registration-redirect-help">Optional HTTPS link after an approved registration.</span>
          </label>
        </div>
      </fieldset>
    </section>
    <FormEmailSettings settings={draft.emailNotifications} fields={draft.fields} disabled={busy}
      onChange={(emailNotifications) => edit(() => ({ emailNotifications }))} />
    <section className="forms-questions" aria-labelledby="forms-questions-heading">
      <header className="op-header">
        <h2 className="op-section-title" id="forms-questions-heading">Questions <span className="op-caption">{draft.fields.length}/30</span></h2>
        <button type="button" className="op-secondary" disabled={busy || draft.fields.length >= 30} onClick={addQuestion}><Plus size={16} /> Add question</button>
      </header>
      {!draft.fields.length && <p className="op-card op-empty">Add a question to start building your form.</p>}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (over) move(draft.fields.findIndex(({ id }) => id === active.id), draft.fields.findIndex(({ id }) => id === over.id));
      }}>
        <SortableContext items={sortableItems} strategy={verticalListSortingStrategy}>
          <ol className="forms-question-list">
            {draft.fields.map((field, index) => <FieldEditor key={field.id} field={field} index={index} count={draft.fields.length} disabled={busy}
              updateField={updateField} move={move} removeField={removeField} />)}
          </ol>
        </SortableContext>
      </DndContext>
    </section>
    {previewOpen && <Preview definition={draft} onClose={() => setPreviewOpen(false)} />}
    {confirm && <Confirmation {...confirm} onClose={() => setConfirm(null)} onConfirm={() => { setConfirm(null); confirm.run(); }} />}
    {blocker.state === 'blocked' && <Confirmation
      title={busy ? 'Form update in progress' : 'Leave unsaved changes?'}
      text={busy ? 'Wait for the current form update to finish.' : 'Your latest edits will be lost.'}
      action={busy ? 'Keep editing' : 'Leave page'}
      onClose={blocker.reset} onConfirm={busy ? blocker.reset : blocker.proceed}
    />}
  </div>;
}

export default function FormsEditor() {
  const { formId } = useParams();
  const query = useQuery({ queryKey: ['form', formId], queryFn: ({ signal }) => fetchForm(formId, signal), retry: false });
  if (query.isPending) return <PageSkeleton />;
  if (!query.data) return <FormsLoadError query={query} fallback="Could not open this form." />;
  return <Editor key={formId} initial={query.data} />;
}
