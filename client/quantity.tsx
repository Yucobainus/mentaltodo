import { useState } from "react";
import { MAX_COUNT } from "../shared/quantity";

export function QuantityInput({
  initial,
  target,
  disabled,
  save,
  title,
}: {
  initial: number;
  target: number;
  disabled: boolean;
  title: string;
  save: (quantity: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState(String(initial));
  const count = Number(draft);
  const valid =
    draft !== "" && Number.isInteger(count) && count >= 0 && count <= MAX_COUNT;
  return (
    <form
      className="quantity-controls"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && count !== initial && !disabled) void save(count);
      }}
    >
      <label className="quantity-slider">
        Сделано за день
        <input
          type="range"
          min={0}
          max={Math.max(target, initial, valid ? count : 0)}
          step={1}
          aria-label={`Количество: ${title}`}
          value={valid ? count : 0}
          disabled={disabled}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <label className="quantity-number">
        Количество
        <input
          type="number"
          required
          min={0}
          max={MAX_COUNT}
          step={1}
          value={draft}
          disabled={disabled}
          aria-label={`Сделано за день: ${title}`}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <button
        className="button secondary small"
        type="submit"
        disabled={disabled || !valid || count === initial}
      >
        Сохранить
      </button>
      <p className="field-hint">
        Результат за выбранный день. Числом можно указать больше дневной цели —
        превышение сохранится отдельно от чистого результата.
      </p>
    </form>
  );
}
