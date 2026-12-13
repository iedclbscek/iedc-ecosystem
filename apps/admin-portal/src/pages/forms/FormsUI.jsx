import { ChevronLeft, ChevronRight } from 'lucide-react';
import FormAlert from '../../components/FormAlert';
import { errorMessage } from './formsUtils';
import './forms.css';

const statusLabel = { draft: 'Draft', live: 'Live', closed: 'Closed' };

export function FormStatus({ status }) {
  return <span className="forms-status" data-status={status}>{statusLabel[status]}</span>;
}

export function FormsPager({ data, page, setPage, noun }) {
  if (!data?.total) return null;
  const totalPages = Math.max(1, data.totalPages);
  return <footer className="op-footer forms-footer">
    <span>{data.total} {data.total === 1 ? noun : `${noun}s`}</span>
    <nav className="op-pager" aria-label={`${noun} pages`}>
      <button className="op-icon" type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><ChevronLeft size={16} /></button>
      <span>Page {page} of {totalPages}</span>
      <button className="op-icon" type="button" aria-label="Next page" disabled={page >= totalPages} onClick={() => setPage(page + 1)}><ChevronRight size={16} /></button>
    </nav>
  </footer>;
}

export function FormsLoadError({ query, fallback }) {
  return <FormAlert>
    {errorMessage(query.error, fallback)}{' '}
    <button className="forms-text-link" type="button" disabled={query.isFetching} onClick={() => query.refetch()}>Try again</button>
  </FormAlert>;
}

export function FormDate({ value }) {
  const date = new Date(value);
  return <time dateTime={value}>{date.toLocaleString()}</time>;
}
