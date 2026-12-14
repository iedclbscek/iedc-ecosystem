import { memo, useId } from 'react';
import './FormFields.css';

const FormField = memo(function FormField({ field, prefix, answer, error, disabled, onChange }) {
  const { id, type, label, helpText, required, options } = field;
  const inputId = prefix + '-input-' + id;
  const helpId = prefix + '-help-' + id;
  const errorId = prefix + '-error-' + id;
  const descriptions = [helpText && helpId, error && errorId].filter(Boolean).join(' ') || undefined;
  const labelContent = <>{label}{required && <span className="iedc-form-fields__required" aria-hidden="true"> *</span>}</>;
  const help = helpText && <p id={helpId} className="iedc-form-fields__help">{helpText}</p>;
  const feedback = error && <p id={errorId} className="iedc-form-fields__error">{error}</p>;

  if (type === 'radio' || type === 'checkbox') {
    const selected = Array.isArray(answer) ? answer : [];
    return (
      <fieldset disabled={disabled} aria-describedby={descriptions}>
        <legend>
          {labelContent}
          {required && type === 'checkbox' && <span className="iedc-form-fields__sr-only"> (required)</span>}
        </legend>
        {help}
        <div className="iedc-form-fields__choices">
          {options.map((option) => (
            <label key={option} className="iedc-form-fields__choice">
              <input
                type={type}
                name={inputId}
                value={option}
                checked={type === 'radio' ? answer === option : selected.includes(option)}
                required={required && type === 'radio'}
                aria-invalid={error ? true : undefined}
                aria-describedby={descriptions}
                onChange={(event) => {
                  if (type === 'radio') {
                    onChange(id, option);
                  } else {
                    onChange(id, event.target.checked
                      ? [...selected, option]
                      : selected.filter((selection) => selection !== option));
                  }
                }}
              />
              {option}
            </label>
          ))}
        </div>
        {feedback}
      </fieldset>
    );
  }

  const inputProps = {
    id: inputId,
    name: id,
    className: 'iedc-form-fields__control',
    value: answer ?? '',
    onChange: (event) => onChange(id, event.target.value),
    'aria-describedby': descriptions,
    'aria-invalid': error ? true : undefined,
    required,
    disabled,
  };

  return (
    <div className="iedc-form-fields__field">
      <label htmlFor={inputId}>{labelContent}</label>
      {help}
      {type === 'textarea' && <textarea {...inputProps} rows={4} />}
      {type === 'select' && (
        <select {...inputProps}>
          <option value="">Choose an option</option>
          {options.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      )}
      {type !== 'textarea' && type !== 'select' && (
        <input {...inputProps} type={type} step={type === 'number' ? 'any' : undefined} />
      )}
      {feedback}
    </div>
  );
});

export default function FormFields({ definition, answers = {}, onChange, errors = {}, disabled = false }) {
  const prefix = useId();

  return (
    <div className="iedc-form-fields">
      {definition.fields.map((field) => (
        <FormField
          key={field.id}
          field={field}
          prefix={prefix}
          answer={Object.hasOwn(answers, field.id) ? answers[field.id] : undefined}
          error={Object.hasOwn(errors, field.id) ? errors[field.id] : undefined}
          disabled={disabled}
          onChange={onChange}
        />
      ))}
    </div>
  );
}
