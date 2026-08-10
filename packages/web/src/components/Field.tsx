import type { ReactNode } from 'react';

export function Field({
  label,
  hint,
  children,
  required = false,
  className,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
  required?: boolean;
  className?: string;
}) {
  return (
    <label className={`field ${className ?? ''}`}>
      <span className="field__label">{label}{required ? <span aria-hidden="true"> *</span> : null}</span>
      {children}
      {hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`text-input ${props.className ?? ''}`} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`text-area ${props.className ?? ''}`} />;
}
