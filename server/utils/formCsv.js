const csvCell = (value) => {
  const text = String(value ?? "");
  const safe = /^(?:[\s\p{Cf}]*[=+\-@]|[\t\r\n])/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
};

const csvRow = (values) => `${values.map(csvCell).join(",")}\r\n`;

export async function* formCsvRows(submissions) {
  yield csvRow(["Submission ID", "Submitted at (UTC)", "Version", "Form title", "Field ID", "Field label", "Answer", "Status"]);
  for await (const submission of submissions) {
    for (const field of submission.definition.fields) {
      const answer = Object.hasOwn(submission.answers, field.id) ? submission.answers[field.id] : "";
      yield csvRow([
        submission._id, submission.submittedAt.toISOString(), submission.version,
        submission.definition.title, field.id, field.label,
        Array.isArray(answer) ? JSON.stringify(answer) : answer,
        submission.status ?? "approved",
      ]);
    }
  }
}
