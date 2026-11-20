export async function readRecipients(file) {
  let rows;
  if (/\.csv$/i.test(file.name)) {
    const { default: Papa } = await import('papaparse');
    const parsed = Papa.parse(await file.text(), { header: true, skipEmptyLines: 'greedy' });
    if (parsed.errors.some(error => error.type === 'Quotes')) throw new Error('Check the quoted fields in your CSV and try again.');
    rows = parsed.data;
  } else if (/\.xlsx?$/i.test(file.name)) {
    const XLSX = await import('xlsx');
    const book = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = book.Sheets[book.SheetNames[0]];
    rows = sheet ? XLSX.utils.sheet_to_json(sheet, { defval: '' }) : [];
  } else {
    throw new Error('Choose a CSV, XLSX or XLS file.');
  }
  if (!rows.length) throw new Error('The file has no recipient rows.');
  const emailKey = Object.keys(rows[0]).find(key => key.trim().toLowerCase() === 'email');
  if (!emailKey) throw new Error('Include a column named email in your file.');
  const recipients = [];
  for (const row of rows) {
    const email = String(row[emailKey] ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    const data = Object.fromEntries(Object.entries(row).filter(([key, value]) => key !== emailKey && String(value ?? '').trim())
      .map(([key, value]) => [key.trim(), String(value).trim()]));
    recipients.push({ email, data });
  }
  if (recipients.length > 2000) throw new Error('Choose a file with 2,000 or fewer valid recipients.');
  return { recipients, skipped: rows.length - recipients.length };
}
