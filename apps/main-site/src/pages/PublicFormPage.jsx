import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import FormFields from '../../../../shared/FormFields.jsx';
import { getPublicForm, submitPublicForm } from '../services/publicFormService';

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
  if (error.status === 404) return 'missing';
  if (error.status === 410) return 'closed';
  return 'failed';
}

const unavailableCopy = {
  missing: ['Form unavailable', 'Check the link or ask the organizer for the current form.'],
  closed: ['Form closed', 'This form is no longer accepting responses.'],
  failed: ['Could not load the form', 'Try again in a moment.'],
};

function PublicForm({ slug }) {
  const [state, setState] = useState('loading');
  const [attempt, setAttempt] = useState(0);
  const [form, setForm] = useState(null);
  const [answers, setAnswers] = useState({});
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(false);
  const [refreshRequired, setRefreshRequired] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const operation = useRef(null);
  const resultHeading = useRef(null);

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

  useEffect(() => {
    if (state === 'success' || state === 'closed' || state === 'missing') resultHeading.current?.focus();
  }, [state]);

  function changeAnswer(id, value) {
    setAnswers((previous) => ({ ...previous, [id]: value }));
    if (Object.hasOwn(errors, id)) {
      setErrors((previous) => {
        const remaining = { ...previous };
        delete remaining[id];
        return remaining;
      });
    }
  }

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
      setSuccessMessage(receipt.message || form.definition.successMessage || 'Thank you for responding.');
      setState('success');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.status === 409 && error.code === 'FORM_UPDATED') {
        setRefreshRequired(true);
        await refreshForm(controller.signal);
      } else if (error.status === 422) {
        setErrors(error.fields ?? {});
        setNotice({ error: true, text: 'Review the highlighted fields and submit again.' });
      } else if (error.status === 410 || error.status === 404) {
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
    <section className="min-h-[68vh] bg-bg-main px-4 pb-16 pt-28 sm:px-6 sm:pt-36" aria-labelledby="public-form-title">
      <div className="mx-auto max-w-2xl border border-gray-200 border-t-4 border-t-accent bg-white p-5 text-text-dark shadow-sm sm:p-10 [overflow-wrap:anywhere]">
        {state === 'ready' ? (
          <>
            <h1 id="public-form-title" className="text-3xl font-black tracking-tight sm:text-4xl">{form.definition.title}</h1>
            {form.definition.description && (
              <p className="mt-3 whitespace-pre-wrap leading-relaxed text-text-light">{form.definition.description}</p>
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
                {refreshRequired ? (pending ? 'Loading updated form…' : 'Retry loading updated form') : (pending ? 'Submitting…' : 'Submit response')}
              </button>
            </form>
          </>
        ) : state === 'loading' ? (
          <h1 id="public-form-title" role="status" className="text-xl font-bold">Loading form…</h1>
        ) : (
          <>
            <h1 ref={resultHeading} id="public-form-title" tabIndex={-1} className="text-3xl font-black tracking-tight sm:text-4xl">
              {state === 'success' ? 'Response submitted' : unavailableCopy[state][0]}
            </h1>
            <p className="mt-3 whitespace-pre-wrap leading-relaxed text-text-light">
              {state === 'success' ? successMessage : unavailableCopy[state][1]}
            </p>
            {state === 'failed' ? (
              <button type="button" className={`mt-6 ${buttonClass}`} onClick={() => {
                setState('loading');
                setAttempt((previous) => previous + 1);
              }}>Retry</button>
            ) : (
              <Link to="/" className="mt-6 inline-block font-bold underline underline-offset-4">Back to IEDC</Link>
            )}
          </>
        )}
      </div>
    </section>
  );
}

export default function PublicFormPage() {
  const { slug } = useParams();
  return <PublicForm key={slug} slug={slug} />;
}
