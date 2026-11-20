const dotAtom = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+$/;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

// Accept one plain mailbox at the public OTP boundary, without address-list syntax.
export function normalizeOtpRecipient(value) {
  if (typeof value !== "string" || /[\x00-\x1f\x7f]/.test(value)) return "";
  const email = value.trim().toLowerCase();
  if (email.length > 254) return "";

  const parts = email.split("@");
  if (parts.length !== 2) return "";
  const [local, domain] = parts;
  const labels = domain.split(".");
  if (local.length > 64 || !local.split(".").every((part) => dotAtom.test(part)) ||
      labels.length < 2 || !labels.every((label) => domainLabel.test(label))) return "";

  return email;
}
