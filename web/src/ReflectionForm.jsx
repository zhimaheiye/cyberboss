import React, { useId } from 'react';
import { Field, Form } from './shared';
import { reflectionSections } from './reflection-template';

export default function ReflectionForm({ values, onSave, isNew }) {
  const formId = useId();
  const saveLabel = isNew ? '保存记录' : '保存修改';

  return (
    <Form submit={saveLabel} onSave={fields => onSave(Object.fromEntries(fields))}>
      <div className="field-pair">
        <Field label="日期：" name="date" type="date" defaultValue={values.date} />
        <Field label="书 / 播客 / 主题：" name="topic" defaultValue={values.topic} autoFocus={isNew} />
      </div>
      <div className="form-actions">
        <button type="submit" className="secondary">{saveLabel}</button>
      </div>
      {reflectionSections.map(section => {
        const headingId = formId + '-' + section.fields[0].key;
        return (
          <section className="form-section" aria-labelledby={headingId} key={headingId}>
            <header>
              <h3 id={headingId}>{section.title}</h3>
              {section.guide && <p className="muted">{section.guide}</p>}
            </header>
            {section.fields.map(field => {
              const answer = (
                <textarea
                  name={field.key}
                  defaultValue={values[field.key] ?? ''}
                  rows={3}
                  aria-labelledby={field.label ? undefined : headingId}
                />
              );
              return field.label
                ? <Field key={field.key} label={field.label}>{answer}</Field>
                : <React.Fragment key={field.key}>{answer}</React.Fragment>;
            })}
          </section>
        );
      })}
    </Form>
  );
}
