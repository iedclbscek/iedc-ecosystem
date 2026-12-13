import { createElement, useId, useRef, useState } from 'react';
import { Bold, Heading, Italic, Link2, List } from 'lucide-react';
import FormMarkdown from '../../../../../shared/FormMarkdown.jsx';

const tools = [
  { label: 'Bold', Icon: Bold, before: '**', after: '**', placeholder: 'bold text' },
  { label: 'Italic', Icon: Italic, before: '*', after: '*', placeholder: 'italic text' },
  { label: 'Heading', Icon: Heading, before: '## ', placeholder: 'Heading', line: true },
  { label: 'Bulleted list', Icon: List, before: '- ', placeholder: 'List item', line: true },
  { label: 'Link', Icon: Link2, before: '[', after: '](https://example.com)', placeholder: 'Link text' },
];
const maxLength = 2000;

export default function FormsMarkdownEditor({ label, value = '', onChange }) {
  const inputId = useId();
  const inputRef = useRef(null);
  const [preview, setPreview] = useState(false);

  function insert({ before, after = '', placeholder, line }) {
    const input = inputRef.current;
    const { selectionStart: start, selectionEnd: end } = input;
    const content = value.slice(start, end) || placeholder;
    const prefix = line && start > 0 && value[start - 1] !== '\n' ? '\n' : '';
    const suffix = line && end < value.length && value[end] !== '\n' ? '\n' : '';
    const next = value.slice(0, start) + prefix + before + content + after + suffix + value.slice(end);
    input.focus();
    if (next.length > maxLength) return;
    onChange(next);
    const selection = start + prefix.length + before.length;
    requestAnimationFrame(() => input.setSelectionRange(selection, selection + content.length));
  }

  return <div className="forms-markdown-editor">
    <div className="forms-editor-toolbar">
      <label className="forms-editor-label" htmlFor={preview ? undefined : inputId}>{label}</label>
      <div className="forms-editor-modes" role="group" aria-label={`${label} mode`}>
        <button type="button" aria-pressed={!preview} onClick={() => setPreview(false)}>Write</button>
        <button type="button" aria-pressed={preview} onClick={() => setPreview(true)}>Preview</button>
      </div>
    </div>
    {preview ? <div className="forms-editor-preview" aria-label={`${label} preview`}>
      {value.trim() ? <FormMarkdown text={value} className="forms-markdown" /> : <p>Nothing to preview.</p>}
    </div> : <div className="op-field">
      <div className="forms-editor-format" role="group" aria-label={`Format ${label.toLowerCase()}`}>
        {tools.map(({ label: toolLabel, Icon, ...format }) => <button
          key={toolLabel} type="button" className="op-icon" aria-label={toolLabel} title={toolLabel}
          onMouseDown={(event) => event.preventDefault()} onClick={() => insert(format)}>
          {createElement(Icon, { size: 15 })}
        </button>)}
      </div>
      <textarea id={inputId} ref={inputRef} rows={3} value={value} maxLength={maxLength}
        onChange={(event) => onChange(event.target.value)} />
    </div>}
  </div>;
}
