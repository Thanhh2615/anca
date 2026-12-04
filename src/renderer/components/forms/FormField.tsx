import React from 'react';
import { AlertCircle } from 'lucide-react';

export interface FormFieldProps {
  label: React.ReactNode;
  labelClassName?: string;
  children: React.ReactNode;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  labelClassName = 'block text-xs font-medium text-slate-300 mb-1',
  children,
}) => (
  <div>
    <label className={labelClassName}>{label}</label>
    {children}
  </div>
);

export const FormError: React.FC<{ message: string | null }> = ({ message }) => {
  if (!message) return null;
  return (
    <div className="p-2.5 rounded-md bg-rose-500/10 border border-rose-500/30 flex items-center space-x-2 text-rose-300 text-xs">
      <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
      <span>{message}</span>
    </div>
  );
};
