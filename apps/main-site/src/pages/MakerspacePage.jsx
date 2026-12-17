import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowRight, Check, LogIn, LogOut } from 'lucide-react';
import { findMakerspaceMember, recordMakerspaceVisit } from '../services/makerspaceService';
import VisitorVisit from './VisitorVisit';
import './makerspace-access.css';

const actions = {
  IN: { label: 'Check in', complete: 'Checked in', pending: 'Checking in…', Icon: LogIn },
  OUT: { label: 'Check out', complete: 'Checked out', pending: 'Checking out…', Icon: LogOut },
};
const roles = { student: 'Student', staff: 'Staff', guest: 'Guest' };

function getNotice(error) {
  if (error.code === 'MEMBERSHIP_NOT_FOUND') {
    return { type: 'missing', message: 'No active IEDC membership is linked to this ID or admission number.' };
  }
  if (error.status === 409) {
    return { type: 'changed', message: 'Your visit status changed or expired. Check your status again.' };
  }
  if (error.status === 403) {
    return { type: 'blocked', message: 'This membership cannot check in. Ask the Makerspace team if you need help.' };
  }
  if (error.status === 400) {
    return { type: 'invalid', message: 'Enter your IEDC ID or admission number and try again.' };
  }
  if (error.status === 429) {
    const unit = error.retryAfter === 1 ? 'second' : 'seconds';
    return { type: 'cooldown', message: `You can try again in ${error.retryAfter} ${unit}.` };
  }
  return { type: 'network', message: 'Could not reach Makerspace. Check your connection and try again.' };
}

function StudentVisit({ busy, setBusy }) {
  const [identifier, setIdentifier] = useState('');
  const [member, setMember] = useState(null);
  const [complete, setComplete] = useState('');
  const [notice, setNotice] = useState(null);
  const [cooldown, setCooldown] = useState(0);
  const requestLock = useRef(false);
  const input = useRef(null);
  const heading = useRef(null);
  const focusInput = useRef(false);

  useEffect(() => {
    if (!cooldown) return undefined;
    const timer = window.setTimeout(() => {
      setCooldown(0);
      setNotice((current) => current?.type === 'cooldown' ? null : current);
    }, cooldown * 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (member || complete) heading.current?.focus({ preventScroll: true });
    else if (focusInput.current) {
      focusInput.current = false;
      input.current?.focus({ preventScroll: true });
    }
  }, [member, complete]);

  function editIdentifier(clear) {
    if (clear) setIdentifier('');
    setMember(null);
    setComplete('');
    setNotice(null);
    if (input.current) input.current.focus();
    else focusInput.current = true;
  }

  async function run(operation) {
    if (requestLock.current || cooldown) return;
    requestLock.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await operation();
    } catch (error) {
      const result = getNotice(error);
      setNotice(result);
      if (['changed', 'invalid', 'missing', 'blocked'].includes(result.type)) {
        if (member) focusInput.current = true;
        setMember(null);
      }
      if (result.type === 'cooldown') setCooldown(error.retryAfter);
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  }

  function lookup(event) {
    event.preventDefault();
    if (!identifier.trim()) {
      setNotice(getNotice({ status: 400 }));
      input.current?.focus();
      return;
    }
    run(async () => {
      const result = await findMakerspaceMember(identifier.trim());
      if (!actions[result.nextAction] || !result.confirmation) throw new Error('Invalid lookup response.');
      setMember(result);
    });
  }

  function confirmVisit() {
    run(async () => {
      const result = await recordMakerspaceVisit(identifier.trim(), member.nextAction, member.confirmation);
      if (!actions[result.currentStatus]) throw new Error('Invalid visit response.');
      setComplete(result.currentStatus);
      setMember(null);
      setIdentifier('');
    });
  }

  const action = member && actions[member.nextAction];
  const buttonDisabled = busy || cooldown > 0;
  return (
    <>
        {complete ? (
          <div className="makerspace-flow">
            <span className="makerspace-complete-icon"><Check size={28} aria-hidden="true" /></span>
            <h1 id="makerspace-title" tabIndex={-1} ref={heading}>{actions[complete].complete}</h1>
            <button type="button" className="makerspace-button makerspace-secondary" onClick={() => editIdentifier(true)}>Done</button>
          </div>
        ) : member ? (
          <div className="makerspace-flow" aria-busy={busy}>
            <h1 id="makerspace-title" tabIndex={-1} ref={heading}>{action.label}</h1>
            <p className="makerspace-member"><span>{member.displayName}</span> · {member.currentStatus === 'IN' ? 'Currently checked in' : 'Currently checked out'}</p>
            {notice && <p className="makerspace-notice" role="alert">{notice.message}</p>}
            <button type="button" className="makerspace-button" disabled={buttonDisabled} onClick={confirmVisit}>
              {busy ? action.pending : action.label} <action.Icon size={19} aria-hidden="true" />
            </button>
            <button type="button" className="makerspace-text-action" disabled={busy} onClick={() => editIdentifier(true)}>Use a different ID</button>
          </div>
        ) : (
          <form className="makerspace-flow" onSubmit={lookup} aria-busy={busy} noValidate>
            <h1 id="makerspace-title">Record your visit</h1>
            <div className="makerspace-field">
              <label htmlFor="makerspace-identifier">IEDC ID or admission number</label>
              <input id="makerspace-identifier" ref={input} type="text" value={identifier} maxLength={64}
                autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="go" readOnly={busy}
                aria-invalid={notice?.type === 'invalid' || notice?.type === 'missing'}
                aria-describedby={notice ? 'makerspace-notice' : undefined}
                onChange={(event) => {
                  setIdentifier(event.target.value);
                  if (notice?.type !== 'cooldown') setNotice(null);
                }} />
            </div>
            {notice && <p className="makerspace-notice" id="makerspace-notice" role="alert">{notice.message}</p>}
            <button className="makerspace-button" disabled={buttonDisabled} type="submit">
              {busy ? 'Checking…' : notice?.type === 'changed' ? 'Check status again' : notice?.type === 'missing' ? 'Try again' : 'Continue'}
              <ArrowRight size={19} aria-hidden="true" />
            </button>
            {notice?.type === 'missing' && <a className="makerspace-text-action" href="/register">Join IEDC</a>}
          </form>
        )}
    </>
  );
}

function MakerspacePanel({ children }) {
  const panelRef = useRef(null);
  const contentRef = useRef(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const content = contentRef.current;
    if (typeof ResizeObserver === 'undefined' || typeof panel.animate !== 'function') return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let naturalHeight = content.getBoundingClientRect().height;
    let animation;

    const observer = new ResizeObserver(() => {
      const nextHeight = content.getBoundingClientRect().height;
      if (nextHeight === naturalHeight) return;

      const currentHeight = animation?.playState === 'running'
        ? panel.getBoundingClientRect().height
        : naturalHeight;
      naturalHeight = nextHeight;
      animation?.cancel();

      if (!reducedMotion.matches && currentHeight !== nextHeight) {
        animation = panel.animate({
          height: [`${currentHeight}px`, `${nextHeight}px`],
          overflow: ['hidden', 'hidden'],
        }, { duration: 210, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    });

    function stopForReducedMotion(event) {
      if (event.matches) animation?.cancel();
    }

    observer.observe(content);
    reducedMotion.addEventListener?.('change', stopForReducedMotion);
    return () => {
      observer.disconnect();
      reducedMotion.removeEventListener?.('change', stopForReducedMotion);
      animation?.cancel();
    };
  }, []);

  return (
    <div className="makerspace-panel" ref={panelRef}>
      <div ref={contentRef}>{children}</div>
    </div>
  );
}

export default function MakerspacePage() {
  const [role, setRole] = useState('student');
  const [busy, setBusy] = useState(false);

  return (
    <div className="makerspace-access">
      <section className="makerspace-card" aria-labelledby="makerspace-title">
        <header className="makerspace-header">
          <img className="makerspace-logo" src="/img/makerspace/makerspace-logo.png" alt="Makerspace" width="788" height="193" />
        </header>
        <div className="makerspace-roles" data-role={role} role="group" aria-label="Visit type">
          {Object.entries(roles).map(([type, label]) => (
            <button key={type} type="button" aria-pressed={role === type} disabled={busy}
              onClick={() => setRole(type)}>{label}</button>
          ))}
        </div>
        <MakerspacePanel>
          {role === 'student' ? <StudentVisit busy={busy} setBusy={setBusy} />
            : <VisitorVisit visitorType={role} busy={busy} setBusy={setBusy} />}
        </MakerspacePanel>
      </section>
    </div>
  );
}
