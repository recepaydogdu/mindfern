import { CaretDown } from "@phosphor-icons/react";
import { type ReactNode, useId } from "react";

interface RowProps {
  label: string;
  help?: ReactNode;
  icon?: ReactNode;
  children: (labelId: string) => ReactNode;
}

/** Ayar satırı: solda adı ve açıklaması, sağda denetimi. */
export function SettingRow({ label, help, icon, children }: RowProps) {
  const id = useId();
  return (
    <li>
      {icon}
      <span className="settings-name">
        <span id={id}>{label}</span>
        {help && <small>{help}</small>}
      </span>
      {children(id)}
    </li>
  );
}

interface ChoiceProps<T> {
  labelId: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}

/** Değer yoksa hiçbiri seçili görünmez. */
export function Segments<T extends string | number>({ labelId, value, options, onChange }: Omit<ChoiceProps<T>, "value"> & { value: T | undefined }) {
  return (
    <div className="segments" role="radiogroup" aria-labelledby={labelId}>
      {options.map((option) => (
        <label key={option.value}>
          <input
            type="radio"
            name={labelId}
            checked={option.value === value}
            onChange={() => onChange(option.value)}
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}

export function Select<T extends string>({ labelId, value, options, onChange }: ChoiceProps<T>) {
  return (
    <span className="select-place">
      <select
        className="select"
        aria-labelledby={labelId}
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <CaretDown weight="bold" aria-hidden />
    </span>
  );
}

export function Switch({ labelId, on, onChange }: { labelId: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      aria-labelledby={labelId}
      checked={on}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}
