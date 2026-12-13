import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Download, X } from 'lucide-react';
import { downloadFormResponses, fetchForm, fetchFormResponses, reviewFormResponse } from '../../api/formsService';
import FormAlert from '../../components/FormAlert';
import PageSkeleton from '../../components/PageSkeleton';
import PortalDialog from '../../components/PortalDialog';
import { FormDate, FormsLoadError, FormsPager, FormStatus } from './FormsUI';
import { errorMessage, pageSize } from './formsUtils';

const responseStatuses = { pending: 'Pending', approved: 'Approved', declined: 'Declined' };
const reviewActions = { approved: 'Approve', declined: 'Decline' };

function ResponseStatus({ status = 'approved' }) {
  return <span className="forms-status" data-status={status}>{responseStatuses[status]}</span>;
}

function responseValue(answers, id) {
  if (!Object.hasOwn(answers, id)) return '—';
  const value = answers[id];
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  return value === '' || value == null ? '—' : String(value);
}

function Responses({ formId }) {
  const client = useQueryClient();
  const statusInput = useRef(null);
  const closeButton = useRef(null);
  const cancelReviewButton = useRef(null);
  const approveButton = useRef(null);
  const reviewLock = useRef(false);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const [decision, setDecision] = useState('');
  const [feedback, setFeedback] = useState('');
  const formQuery = useQuery({ queryKey: ['form', formId], queryFn: ({ signal }) => fetchForm(formId, signal), retry: false });
  const query = useQuery({
    queryKey: ['form-responses', formId, status, page],
    queryFn: ({ signal }) => fetchFormResponses(formId, { page, limit: pageSize, status: status || undefined }, signal),
    retry: false,
  });
  const review = useMutation({
    mutationFn: ({ id, nextStatus }) => reviewFormResponse(formId, id, nextStatus),
    onSuccess: async (response) => {
      setSelected(response);
      setDecision('');
      setFeedback(`Registration ${response.status}.`);
      requestAnimationFrame(() => closeButton.current?.focus());
      if (status === 'pending' && page > 1 && query.data?.responses.length === 1) {
        setPage(page - 1);
      }
      await client.invalidateQueries({ queryKey: ['form-responses', formId] });
    },
    onSettled: () => { reviewLock.current = false; },
  });

  function closeResponse() {
    if (reviewLock.current) return;
    setSelected(null);
    setDecision('');
    review.reset();
    if (status === 'pending' && selected.status !== 'pending') {
      requestAnimationFrame(() => statusInput.current?.focus());
    }
  }

  function confirmReview() {
    if (reviewLock.current) return;
    reviewLock.current = true;
    review.mutate({ id: selected.id, nextStatus: decision });
  }

  const exportResponses = useMutation({
    mutationFn: async () => {
      const blob = await downloadFormResponses(formId);
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `${formQuery.data.slug}-responses.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    },
  });

  if (formQuery.isPending) return <PageSkeleton />;
  const form = formQuery.data;
  if (!form) return <FormsLoadError query={formQuery} fallback="Could not load this form." />;

  return <div className="op-page">
    <header className="op-header">
      <div>
        <Link className="forms-text-link forms-breadcrumb" to={`/forms/${formId}`}><ArrowLeft size={14} /> Edit form</Link>
        <h1>{form.draft.title || 'Untitled form'}</h1><p>Responses</p>
      </div>
      <div className="op-actions">
        <FormStatus status={form.status} />
        <button className="op-primary" type="button" disabled={!query.data || exportResponses.isPending} onClick={() => exportResponses.mutate()}>
          <Download size={16} />{exportResponses.isPending ? 'Preparing CSV…' : 'Export CSV'}
        </button>
      </div>
    </header>
    {exportResponses.isError && <FormAlert>{errorMessage(exportResponses.error, 'Could not download CSV. Try again.')}</FormAlert>}
    <section className="op-card" aria-label="Response list">
      <header className="op-card-head forms-responses-heading">
        <div>
          <h2>Responses</h2>
          {query.data?.approvedCount != null && <p className="forms-field-help">{query.data.approvedCount} approved</p>}
        </div>
        <label className="op-field">
          Status
          <select ref={statusInput} value={status} onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}>
            <option value="">All responses</option>
            {Object.entries(responseStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </header>
      <p role="status" className="forms-review-feedback">{feedback}</p>
      {query.isPending && <PageSkeleton />}
      {query.isError && <FormsLoadError query={query} fallback="Could not load responses." />}
      {query.data && (query.data.responses.length ? <div className="op-scroll">
        <table className="op-table">
          <thead><tr><th scope="col">Submitted</th><th scope="col">Version</th><th scope="col">Status</th><th scope="col">Response</th></tr></thead>
          <tbody>{query.data.responses.map((response) => <tr key={response.id}>
            <td><FormDate value={response.submittedAt} /></td><td>{response.version}</td>
            <td><ResponseStatus status={response.status} /></td>
            <td><button type="button" className="forms-text-link" onClick={() => {
              setFeedback('');
              setSelected(response);
            }}>{response.status === 'pending' ? 'Review response' : 'View response'}</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <div className="op-empty">
        <p>{status ? `No ${responseStatuses[status].toLowerCase()} responses on this page.` : 'This form has no responses on this page.'}</p>
        {page > 1 && <button type="button" className="forms-text-link" onClick={() => setPage(1)}>Back to first page</button>}
      </div>)}
      <FormsPager data={query.data} page={page} setPage={setPage} noun="response" />
    </section>
    {selected && <PortalDialog label="Form response" onClose={closeResponse}>
      <header className="op-dialog-head">
        <div><h2>{selected.definition.title}</h2><p>Version {selected.version} · <FormDate value={selected.submittedAt} /></p></div>
        <button type="button" className="op-icon" aria-label="Close response" ref={closeButton} aria-disabled={review.isPending} onClick={closeResponse}><X size={16} /></button>
      </header>
      <dl className="forms-response-body">
        {selected.definition.fields.map(({ id, label }) => <div key={id}><dt>{label}</dt><dd>{responseValue(selected.answers, id)}</dd></div>)}
      </dl>
      <div className="forms-response-review" aria-busy={review.isPending}>
        <p role="status"><ResponseStatus status={selected.status} /></p>
        {decision && <p className="forms-field-help">
          {decision === 'approved' ? 'Approval confirms this registration and takes a seat.' : 'Declining closes this registration request.'}
        </p>}
        {review.isError && <FormAlert>{errorMessage(review.error, 'Could not update this registration. Try again.')}</FormAlert>}
        {selected.status === 'pending' && <div className="op-actions">
          {decision ? <>
            <button type="button" className="op-secondary" ref={cancelReviewButton} disabled={review.isPending} onClick={() => {
              setDecision('');
              review.reset();
              requestAnimationFrame(() => approveButton.current?.focus());
            }}>Cancel</button>
            <button type="button" className={decision === 'declined' ? 'op-danger' : 'op-primary'} disabled={review.isPending} onClick={confirmReview}>
              {review.isPending ? 'Updating…' : decision === 'approved' ? 'Confirm approval' : 'Confirm decline'}
            </button>
          </> : Object.entries(reviewActions).map(([value, label]) => <button type="button" key={value}
            className={value === 'declined' ? 'op-secondary' : 'op-primary'} ref={value === 'approved' ? approveButton : undefined}
            onClick={() => {
              setDecision(value);
              requestAnimationFrame(() => cancelReviewButton.current?.focus());
            }}>{label}</button>)}
        </div>}
      </div>
    </PortalDialog>}
  </div>;
}

export default function FormsResponses() {
  const { formId } = useParams();
  return <Responses key={formId} formId={formId} />;
}
