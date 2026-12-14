import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import FormFields from '../../../../shared/FormFields.jsx';
import FormMarkdown from '../../../../shared/FormMarkdown.jsx';
import { getPublicForm, getPublicFormReceipt, submitPublicForm } from '../services/publicFormService';

const buttonClass = 'inline-flex min-h-11 items-center justify-center bg-text-dark px-6 py-3 font-mono text-sm font-bold text-white transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-60';

function compatibleAnswers(oldDefinition, nextDefinition, answers) {
  const oldFields = new Map(oldDefinition.fields.map((field) => [field.id, field]));
  const retained = [];
  for (const { id, type, options } of nextDefinition.fields) {
    if (!Object.hasOwn(answers, id) || oldFields.get(id)?.type !== type) continue;
    const value = answers[id];
    if (type === 'checkbox') {
      retained.push([id, value.filter((selection) => options.includes(selection))]);
    } else if (!['radio', 'select'].includes(type) || options.includes(value)) {
      retained.push([id, value]);
    }
  }
  return Object.fromEntries(retained);
}

function unavailableState(error) {
  if (error.code === 'FORM_FULL') return 'full';
  if (error.status === 404) return 'missing';
  if (error.status === 410) return 'closed';
  return 'failed';
}

const unavailableCopy = {
  missing: ['Form unavailable', 'Check the link or ask the organizer for the current form.'],
  closed: ['Form closed', 'This form is no longer accepting responses.'],
  full: ['Registration is full', 'All available spots have been filled.'],
  failed: ['Could not load the form', 'Try again in a moment.'],
};

function PublicFormCard({ children }) {
  return (
    <section className="min-h-[68vh] bg-bg-main px-4 pb-16 pt-28 sm:px-6 sm:pt-36" aria-labelledby="public-form-title">
      <div className="mx-auto max-w-2xl border border-gray-200 border-t-4 border-t-accent bg-white p-5 text-text-dark shadow-sm sm:p-10 [overflow-wrap:anywhere]">
        {children}
      </div>
    </section>
  );
}

function ResultHeading({ children }) {
  const heading = useRef(null);

  useEffect(() => {
    heading.current?.focus();
  }, [children]);

  return (
    <h1 ref={heading} id="public-form-title" tabIndex={-1} className="text-3xl font-black tracking-tight sm:text-4xl">
      {children}
    </h1>
  );
}

function BackToIEDC() {
  return <Link to="/" className="mt-6 inline-block font-bold underline underline-offset-4">Back to IEDC</Link>;
}

function safeRedirect(value) {
  if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s\p{Cc}\\]/u.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

function ContinueToDestination({ href, hostname }) {
  const [seconds, setSeconds] = useState(7);
  const [cancelled, setCancelled] = useState(false);
  const destination = useRef(null);

  useEffect(() => {
    if (cancelled) return;
    const timeout = window.setTimeout(() => {
      if (seconds === 0) destination.current?.click();
      else setSeconds(seconds - 1);
    }, seconds === 0 ? 0 : 1000);
    return () => window.clearTimeout(timeout);
  }, [cancelled, seconds]);

  return (
    <div className="mt-6 space-y-3 border-t border-gray-200 pt-5">
      <p className="text-sm text-text-light">
        {cancelled ? `You can still continue to ${hostname}.` : `Continuing to ${hostname} in ${seconds} seconds.`}
      </p>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <a ref={destination} href={href} rel="noreferrer" referrerPolicy="no-referrer" className={buttonClass}>Continue</a>
        {!cancelled && (
          <button type="button" className="min-h-11 font-bold underline underline-offset-4" onClick={() => setCancelled(true)}>
            Cancel automatic redirect
          </button>
        )}
      </div>
    </div>
  );
}

function ApprovedResponse({ message, redirectUrl, heading }) {
  const destination = safeRedirect(redirectUrl);
  return (
    <>
      <ResultHeading>{heading}</ResultHeading>
      <FormMarkdown text={message || 'Thank you for responding.'} className="mt-3 leading-relaxed text-text-light" />
      {destination && <ContinueToDestination key={destination.href} href={destination.href} hostname={destination.hostname} />}
      <BackToIEDC />
    </>
  );
}

function PrivateStatusLink({ slug, token, offerOpen }) {
  const [copyState, setCopyState] = useState(null);
  const linkInput = useRef(null);
  const path = `/forms/${encodeURIComponent(slug)}/status/${encodeURIComponent(token)}`;
  const url = new URL(path, window.location.origin).href;

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopyState('Copied.');
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setCopyState('The link is selected. Copy it from the address field.');
    }
  }

  return (
    <div className="mt-5 space-y-3 border border-gray-200 bg-gray-50 p-4">
      <p className="text-sm text-text-light">Copy or bookmark this private link to check your status later. Anyone with the link can view your status.</p>
      <label htmlFor="public-form-status-link" className="block text-sm font-bold">Private status link</label>
      <input ref={linkInput} id="public-form-status-link" readOnly value={url} className="block w-full border border-gray-300 bg-white px-3 py-2 font-mono text-sm" />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <button type="button" className="min-h-11 font-bold underline underline-offset-4" onClick={copyLink}>Copy link</button>
        {offerOpen && <Link to={path} className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">Open status page</Link>}
      </div>
      {copyState && <p role="status" className="text-sm">{copyState}</p>}
    </div>
  );
}

function ReceiptStatus({ slug, token, alreadyPending = false }) {
  const [receipt, setReceipt] = useState(alreadyPending ? { status: 'pending' } : null);
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(!alreadyPending);
  const [error, setError] = useState('');

  useEffect(() => {
    if (alreadyPending && attempt === 0) return;
    const controller = new AbortController();
    getPublicFormReceipt(slug, token, controller.signal).then((result) => {
      if (!controller.signal.aborted) setReceipt(result);
    }).catch((failure) => {
      if (controller.signal.aborted) return;
      if (failure.status === 404 || failure.status === 410) {
        setReceipt({ status: 'unavailable' });
      } else {
        setError('Could not check your status. Try again in a moment.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setChecking(false);
    });
    return () => controller.abort();
  }, [alreadyPending, attempt, slug, token]);

  if (receipt?.status === 'approved') {
    return <ApprovedResponse message={receipt.message} redirectUrl={receipt.redirectUrl} heading="Registration approved" />;
  }
  if (receipt?.status === 'declined') {
    return (
      <>
        <ResultHeading>Registration declined</ResultHeading>
        <p className="mt-3 leading-relaxed text-text-light">The organizer declined your registration request.</p>
        <BackToIEDC />
      </>
    );
  }
  if (receipt?.status === 'unavailable') {
    return (
      <>
        <ResultHeading>Status link unavailable</ResultHeading>
        <p className="mt-3 leading-relaxed text-text-light">Check that you opened the full private status link.</p>
        <BackToIEDC />
      </>
    );
  }
  if (!receipt && checking && attempt === 0) {
    return <h1 id="public-form-title" role="status" className="text-xl font-bold">Checking registration status…</h1>;
  }
  return (
    <>
      <ResultHeading>{receipt ? 'Pending approval' : 'Registration status'}</ResultHeading>
      {receipt && (
        <>
          <p className="mt-3 leading-relaxed text-text-light">Your request was received and is awaiting review by the organizer.</p>
          <PrivateStatusLink slug={slug} token={token} offerOpen={alreadyPending} />
        </>
      )}
      {error && <p role="alert" className="mt-4 text-sm text-red-800">{error}</p>}
      {checking && <p role="status" className="mt-4 text-sm">Checking registration status…</p>}
      <button type="button" className={`mt-6 ${buttonClass}`} disabled={checking} onClick={() => {
        setChecking(true);
        setError('');
        setAttempt((previous) => previous + 1);
      }}>{checking ? 'Checking…' : error ? 'Retry' : 'Check status'}</button>
    </>
  );
}

function PublicForm({ slug }) {
  const [state, setState] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const [form, setForm] = useState(null);
  const [answers, setAnswers] = useState({});
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const operation = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    getPublicForm(slug, controller.signal).then((loaded) => {
      if (controller.signal.aborted) return;
      setForm(loaded);
      setState('ready');
    }).catch((error) => {
      if (!controller.signal.aborted) setState(unavailableState(error));
    });
    return () => {
      controller.abort();
      operation.current?.abort();
    };
  }, [slug, attempt]);

  const changeAnswer = useCallback((id, value) => {
    setAnswers((previous) => ({ ...previous, [id]: value }));
    setErrors((previous) => {
      if (!Object.hasOwn(previous, id)) return previous;
      const remaining = { ...previous };
      delete remaining[id];
      return remaining;
    });
  }, []);

  async function refreshForm(signal) {
    try {
      const latest = await getPublicForm(slug, signal);
      if (signal.aborted) return;
      setAnswers((previous) => compatibleAnswers(form.definition, latest.definition, previous));
      setForm(latest);
      setRefreshRequired(false);
      setNotice({ text: 'This form was updated. Review your answers and any new questions before submitting again.' });
    } catch (error) {
      if (signal.aborted) return;
      const state = unavailableState(error);
      if (state !== 'failed') {
        setState(state);
      } else {
        setNotice({ error: true, text: 'Could not load the updated form. Try loading it again. Your answers are still here.' });
      }
    }
  }

  async function sendResponse(event) {
    event.preventDefault();
    if (operation.current) return;
    const controller = new AbortController();
    operation.current = controller;
    setPending(true);
    setNotice(null);
    setErrors({});

    try {
      if (refreshRequired) {
        await refreshForm(controller.signal);
        return;
      }
      const receipt = await submitPublicForm(slug, { version: form.version, answers }, controller.signal);
      if (controller.signal.aborted) return;
      setReceipt(receipt);
      setState(receipt.status);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 409 && error.code === 'FORM_UPDATED') {
        setRefreshRequired(true);
        await refreshForm(controller.signal);
      } else if (error.status === 422) {
        setErrors(error.fields ?? {});
        setNotice({ error: true, text: 'Review the highlighted fields and submit again.' });
      } else if (error.code === 'FORM_FULL' || error.status === 410 || error.status === 404) {
        setState(unavailableState(error));
      } else {
        setNotice({
          error: true,
          text: error.status === 429 ? 'Too many attempts. Wait a moment before trying again.' : 'Could not submit your response. Try again in a moment.',
        });
      }
    } finally {
      if (!controller.signal.aborted) {
        operation.current = null;
        setPending(false);
      }
    }
  }

  return (
    <PublicFormCard>
        {state === 'ready' ? (
          <>
            <h1 id="public-form-title" className="text-3xl font-black tracking-tight sm:text-4xl">{form.definition.title}</h1>
            {form.definition.description && (
              <FormMarkdown text={form.definition.description} className="mt-3 leading-relaxed text-text-light" />
            )}
            {form.definition.requireApproval && (
              <p className="mt-4 border-l-4 border-accent bg-gray-50 p-3 text-sm font-medium">The organizer will review your registration request.</p>
            )}
            <form className="mt-7 border-t border-gray-200 pt-7" onSubmit={sendResponse} noValidate aria-busy={pending}>
              {notice && (
                <p role={notice.error ? 'alert' : 'status'} className={`mb-5 border p-3 text-sm ${notice.error ? 'border-red-200 bg-red-50 text-red-800' : 'border-gray-200 bg-gray-50 text-text-dark'}`}>
                  {notice.text}
                </p>
              )}
              <FormFields
                definition={form.definition}
                answers={answers}
                onChange={changeAnswer}
                errors={errors}
                disabled={pending || refreshRequired}
              />
              <button type="submit" className={`mt-7 ${buttonClass}`} disabled={pending}>
                {refreshRequired ? (pending ? 'Loading updated form…' : 'Retry loading updated form') : (pending ? 'Submitting…' : form.definition.requireApproval ? 'Request to register' : 'Submit response')}
              </button>
            </form>
          </>
        ) : state === 'loading' ? (
          <h1 id="public-form-title" role="status" className="text-xl font-bold">Loading form…</h1>
        ) : state === 'pending' ? (
          <ReceiptStatus slug={slug} token={receipt.receiptToken} alreadyPending />
        ) : state === 'approved' ? (
          <ApprovedResponse message={receipt.message || form.definition.successMessage} redirectUrl={receipt.redirectUrl} heading="Response submitted" />
        ) : (
          <>
            <ResultHeading>{unavailableCopy[state][0]}</ResultHeading>
            <p className="mt-3 whitespace-pre-wrap leading-relaxed text-text-light">
              {unavailableCopy[state][1]}
            </p>
            {state === 'failed' ? (
              <button type="button" className={`mt-6 ${buttonClass}`} onClick={() => {
                setState('loading');
                setAttempt((previous) => previous + 1);
              }}>Retry</button>
            ) : (
              <BackToIEDC />
            )}
          </>
        )}
    </PublicFormCard>
  );
}

export default function PublicFormPage() {
  const { slug, token } = useParams();
  if (token) {
    return (
      <PublicFormCard>
        <ReceiptStatus key={`${slug}/${token}`} slug={slug} token={token} />
      </PublicFormCard>
    );
  }
  return <PublicForm key={slug} slug={slug} />;
}
