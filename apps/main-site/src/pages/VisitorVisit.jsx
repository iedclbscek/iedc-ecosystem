import { useEffect, useRef, useState } from 'react';
import { Check, LogIn, LogOut } from 'lucide-react';
import { getMakerspaceVisitorStatus, recordMakerspaceVisitorVisit } from '../services/makerspaceService';
import MakerspaceActionButton from './MakerspaceActionButton';

const tokenKey = 'iedc.makerspace.visitor';
const storageMessage = 'Allow browser storage to check in and check out on this device. Ask the Makerspace team if you need help.';
const networkMessage = 'Could not reach Makerspace. Check your connection and try again.';

function readToken() {
  const token = window.localStorage.getItem(tokenKey);
  return /^[a-f0-9]{64}$/.test(token ?? '') ? token : null;
}

function initialStatus() {
  try {
    return readToken() ? null : 'OUT';
  } catch {
    return null;
  }
}

function getOrCreateToken() {
  const existing = readToken();
  if (existing) return existing;
  const token = Array.from(window.crypto.getRandomValues(new Uint8Array(32)),
    (byte) => byte.toString(16).padStart(2, '0')).join('');
  window.localStorage.setItem(tokenKey, token);
  const stored = readToken();
  if (!stored) throw new Error('Visitor token could not be stored.');
  return stored;
}

export default function VisitorVisit({ visitorType, busy, setBusy }) {
  const [names, setNames] = useState({});
  const [organisation, setOrganisation] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [checking, setChecking] = useState(false);
  const [completedVisit, setCompletedVisit] = useState(null);
  const [notice, setNotice] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const requestLock = useRef(false);
  const statusRequest = useRef(0);
  const verifiedToken = useRef(null);
  const refreshStatus = useRef(null);
  const heading = useRef(null);
  const isGuest = visitorType === 'guest';
  const name = names[visitorType] ?? '';
  const complete = completedVisit?.type === visitorType && completedVisit.status === status ? status : '';

  useEffect(() => {
    let active = true;
    async function refresh() {
      if (requestLock.current) return;
      const version = ++statusRequest.current;
      let token;
      try {
        token = readToken();
      } catch {
        setStatus(null);
        setChecking(false);
        setNotice(storageMessage);
        return;
      }
      setChecking(Boolean(token));
      try {
        const result = token ? await getMakerspaceVisitorStatus(token) : { currentStatus: 'OUT' };
        if (active && version === statusRequest.current) {
          if (!['IN', 'OUT'].includes(result.currentStatus)) throw new Error('Invalid visitor status.');
          verifiedToken.current = token;
          setStatus(result.currentStatus);
          setNotice('');
        }
      } catch (error) {
        if (active && version === statusRequest.current) {
          setStatus(null);
          if (error.status === 429) setCooldown(error.retryAfter);
          setNotice(error.status === 429 ? `Try again in ${error.retryAfter}s.` : networkMessage);
        }
      } finally {
        if (active && version === statusRequest.current) setChecking(false);
      }
    }
    function syncToken(event) {
      if (event.key === tokenKey || event.key === null) refresh();
    }
    refreshStatus.current = refresh;
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', syncToken);
    return () => {
      active = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', syncToken);
      refreshStatus.current = null;
    };
  }, []);

  useEffect(() => {
    if (!cooldown) return undefined;
    const timer = window.setTimeout(() => {
      setCooldown(0);
      setNotice((current) => current?.startsWith('Try again in ') ? 'You can try again now.' : current);
    }, cooldown * 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    if (completedVisit) heading.current?.focus({ preventScroll: true });
  }, [completedVisit]);

  async function submit(event) {
    event.preventDefault();
    if (requestLock.current || checking || !status || cooldown) return;
    const action = status === 'IN' ? 'OUT' : 'IN';
    if (action === 'IN' && (!name.trim() || (isGuest && !organisation.trim()))) {
      setNotice(isGuest ? 'Enter your name and organisation.' : 'Enter your name.');
      return;
    }
    let token;
    try {
      const stored = readToken();
      if (stored !== verifiedToken.current) {
        setStatus(null);
        setNotice('Your visit status changed. Check your status again.');
        return;
      }
      token = stored ?? (action === 'IN' ? getOrCreateToken() : null);
      if (!token) throw new Error('Visitor token is missing.');
      verifiedToken.current = token;
    } catch {
      setNotice(storageMessage);
      return;
    }
    requestLock.current = true;
    ++statusRequest.current;
    setBusy(true);
    setNotice('');
    try {
      const body = { token, action };
      if (action === 'IN') {
        body.visitorType = visitorType;
        body.name = name.trim();
        if (isGuest) body.organisation = organisation.trim();
      }
      const result = await recordMakerspaceVisitorVisit(body);
      if (result.currentStatus !== action) throw new Error('Invalid visit response.');
      setStatus(result.currentStatus);
      setCompletedVisit({ type: visitorType, status: result.currentStatus });
      setNames({});
      setOrganisation('');
    } catch (error) {
      if (error.status === 409) {
        setStatus(null);
        setNotice('Your visit status changed. Check your status again.');
      } else if (error.status === 429) {
        setCooldown(error.retryAfter);
        setNotice(`Try again in ${error.retryAfter}s.`);
      } else if (error.status === 400 && action === 'IN') {
        setNotice('Check the details you entered and try again.');
      } else if (error.status === 403) {
        setNotice('This browser cannot record a visit. Ask the Makerspace team for help.');
      } else {
        setStatus(null);
        setNotice(networkMessage);
      }
    } finally {
      requestLock.current = false;
      setBusy(false);
    }
  }

  if (complete) {
    return (
      <div className="makerspace-flow">
        <span className="makerspace-complete-icon"><Check size={28} aria-hidden="true" /></span>
        <h1 id="makerspace-title" tabIndex={-1} ref={heading}>{complete === 'IN' ? 'Checked in' : 'Checked out'}</h1>
        {complete === 'IN' && <p className="makerspace-member">Use this browser to check out.</p>}
        <button type="button" className="makerspace-button makerspace-secondary" onClick={() => setCompletedVisit(null)}>Done</button>
      </div>
    );
  }

  const isIn = status === 'IN';
  const Icon = isIn ? LogOut : LogIn;
  return (
    <form className="makerspace-flow" onSubmit={submit} aria-busy={busy || checking} autoComplete="off">
      <h1 id="makerspace-title">{isIn ? 'Check out' : 'Record your visit'}</h1>
      {status === 'OUT' && <>
        <div className="makerspace-field">
          <label htmlFor="makerspace-visitor-name">Name</label>
          <input id="makerspace-visitor-name" type="text" value={name} maxLength={100} required autoComplete="off"
            readOnly={busy} onChange={(event) => {
              const value = event.target.value;
              setNames((current) => ({ ...current, [visitorType]: value }));
            }} />
        </div>
        {isGuest && <div className="makerspace-field">
          <label htmlFor="makerspace-visitor-organisation">Organisation</label>
          <input id="makerspace-visitor-organisation" type="text" value={organisation} maxLength={120} required autoComplete="off"
            readOnly={busy} onChange={(event) => setOrganisation(event.target.value)} />
        </div>}
      </>}
      {notice && <p className="makerspace-notice" role="alert">{notice}</p>}
      {status ? (
        <MakerspaceActionButton busy={busy} disabled={checking || cooldown > 0}
          pendingLabel={isIn ? 'Checking out…' : 'Checking in…'} icon={Icon} type="submit">
          {isIn ? 'Check out' : 'Check in'}
        </MakerspaceActionButton>
      ) : notice ? (
        <button className="makerspace-button" type="button" disabled={checking || cooldown > 0} onClick={() => refreshStatus.current?.()}>
          Check status again
        </button>
      ) : <p className="makerspace-member" role="status">Checking visit status…</p>}
    </form>
  );
}
