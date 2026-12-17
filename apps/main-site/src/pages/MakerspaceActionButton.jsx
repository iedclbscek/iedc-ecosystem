export default function MakerspaceActionButton({ type = 'button', busy, disabled, pendingLabel, icon, children, onClick }) {
  const Icon = icon;
  return (
    <button className="makerspace-button makerspace-action-button" type={type} onClick={onClick}
      disabled={busy || disabled} aria-busy={busy || undefined}>
      <span className="makerspace-button-face" aria-hidden={busy || undefined}>
        {children} <Icon aria-hidden="true" />
      </span>
      <span className="makerspace-button-face" aria-hidden={!busy}>
        {pendingLabel} <span className="makerspace-spinner" aria-hidden="true" />
      </span>
    </button>
  );
}
