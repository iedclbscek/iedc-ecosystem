import assert from 'node:assert/strict';
import test from 'node:test';
import * as XLSX from 'xlsx';
import { readRecipients } from './mailerRecipients.js';

function workbookFile(bookType, rows, secondSheet) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'Recipients');
  if (secondSheet) XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(secondSheet), 'Ignored');
  const bytes = XLSX.write(book, { bookType, type: 'array' });
  return new File([bytes], `recipients.${bookType === 'biff8' ? 'xls' : bookType}`);
}

test('CSV imports preserve quoted placeholders, normalize columns and report skipped emails', async () => {
  const file = new File([
    ' EMAIL , Name ,note\r\n ada@example.org ,Ada,"Hello, Ada"\r\ninvalid,Ignored,skip\r\n\r\n',
  ], 'recipients.CSV');
  assert.deepEqual(await readRecipients(file), {
    recipients: [{ email: 'ada@example.org', data: { Name: 'Ada', note: 'Hello, Ada' } }],
    skipped: 1,
  });
});

for (const bookType of ['xlsx', 'biff8']) {
  test(`${bookType} recipient import preserves text/numbers and reads only the first worksheet`, async () => {
    const file = workbookFile(bookType, [
      [' EMAIL ', ' Name ', 'batch', 'blank'],
      [' ada@example.org ', 'ആദ', 2026, ''],
      ['not-an-email', 'Ignored', 2025, ''],
    ], [['email'], ['not-imported@example.org']]);
    assert.deepEqual(await readRecipients(file), {
      recipients: [{ email: 'ada@example.org', data: { Name: 'ആദ', batch: '2026' } }],
      skipped: 1,
    });
  });
}

test('unsupported, malformed CSV, empty and email-less files fail without importing recipients', async () => {
  await assert.rejects(readRecipients(new File(['email\na@example.org'], 'recipients.txt')), /CSV, XLSX or XLS/);
  await assert.rejects(readRecipients(new File(['email,name\na@example.org,"unclosed'], 'recipients.csv')), /quoted fields/);
  await assert.rejects(readRecipients(new File(['email\n'], 'recipients.csv')), /no recipient rows/);
  await assert.rejects(readRecipients(workbookFile('xlsx', [['name'], ['Ada']])), /column named email/);
});

test('recipient import rejects more than 2,000 valid addresses and accepts the boundary', async () => {
  const rows = Array.from({ length: 2001 }, (_, i) => `member${i}@example.org`);
  await assert.rejects(readRecipients(new File(['email\n' + rows.join('\n')], 'recipients.csv')), /2,000 or fewer/);
  const accepted = await readRecipients(new File(['email\n' + rows.slice(0, 2000).join('\n')], 'recipients.csv'));
  assert.equal(accepted.recipients.length, 2000);
  assert.equal(accepted.skipped, 0);
});
