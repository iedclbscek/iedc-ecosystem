import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, X } from 'lucide-react';
import { downloadFormResponses, fetchForm, fetchFormResponses } from '../../api/formsService';
import FormAlert from '../../components/FormAlert';
import PageSkeleton from '../../components/PageSkeleton';
import PortalDialog from '../../components/PortalDialog';
import { FormDate, FormsLoadError, FormsPager, FormStatus } from './FormsUI';
import { errorMessage, pageSize } from './formsUtils';

function responseValue(answers, id) {
  if (!Object.hasOwn(answers, id)) return '—';
  const value = answers[id];
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  return value === '' || value == null ? '—' : String(value);
}

export default function FormsResponses() {
  const { formId } = useParams();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const formQuery = useQuery({ queryKey: ['form', formId], queryFn: ({ signal }) => fetchForm(formId, signal), retry: false });
  const query = useQuery({
    queryKey: ['form-responses', formId, page],
    queryFn: ({ signal }) => fetchFormResponses(formId, { page, limit: pageSize }, signal),
    retry: false,
  });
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
      {query.isPending && <PageSkeleton />}
      {query.isError && <FormsLoadError query={query} fallback="Could not load responses." />}
      {query.data && (query.data.responses.length ? <div className="op-scroll">
        <table className="op-table">
          <thead><tr><th scope="col">Submitted</th><th scope="col">Version</th><th scope="col">Response</th></tr></thead>
          <tbody>{query.data.responses.map((response) => <tr key={response.id}>
            <td><FormDate value={response.submittedAt} /></td><td>{response.version}</td>
            <td><button type="button" className="forms-text-link" onClick={() => setSelected(response)}>View response</button></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="op-empty">This form has no responses yet.</p>)}
      <FormsPager data={query.data} page={page} setPage={setPage} noun="response" />
    </section>
    {selected && <PortalDialog label="Form response" onClose={() => setSelected(null)}>
      <header className="op-dialog-head">
        <div><h2>{selected.definition.title}</h2><p>Version {selected.version} · <FormDate value={selected.submittedAt} /></p></div>
        <button type="button" className="op-icon" aria-label="Close response" onClick={() => setSelected(null)}><X size={16} /></button>
      </header>
      <dl className="forms-response-body">
        {selected.definition.fields.map(({ id, label }) => <div key={id}><dt>{label}</dt><dd>{responseValue(selected.answers, id)}</dd></div>)}
      </dl>
    </PortalDialog>}
  </div>;
}
