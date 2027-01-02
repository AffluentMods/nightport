// How often and at what time a schedule runs.
import { useId } from 'react';
import { WEEKDAYS } from '../../../electron/shared/schedule-words';
import type { ScheduleCadence } from '../../../electron/shared/types';
import { Field, Segments, Select, TextInput } from '../../ui';

const EVERY = (['day', 'workday', 'week', 'month'] as const).map((value) => ({
  value,
  label: `Every ${value === 'workday' ? 'weekday' : value}`,
  testId: `schedule-every-${value}`,
}));
const two = (n: number) => String(n).padStart(2, '0');

export function WhenFields({ value: c, onChange }: { value: ScheduleCadence; onChange(next: ScheduleCadence): void }) {
  const id = useId();
  return (
    <>
      <Segments
        label="How often"
        options={EVERY}
        value={c.every}
        onChange={(every) =>
          onChange({
            every,
            hour: c.hour,
            minute: c.minute,
            ...(every === 'week' ? { weekday: c.weekday ?? 1 } : {}),
            ...(every === 'month' ? { day: c.day ?? 1 } : {}),
          })
        }
      />
      <div className="schd-pair">
        {c.every === 'week' && (
          <Field label="On" htmlFor={`${id}-weekday`}>
            <Select
              id={`${id}-weekday`}
              value={c.weekday ?? 1}
              onChange={(e) => onChange({ ...c, weekday: Number(e.target.value) })}
              data-testid="schedule-weekday"
            >
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {c.every === 'month' && (
          <Field label="On day" htmlFor={`${id}-day`}>
            <Select
              id={`${id}-day`}
              value={c.day ?? 1}
              onChange={(e) => onChange({ ...c, day: Number(e.target.value) })}
              data-testid="schedule-day"
            >
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="At" htmlFor={`${id}-time`}>
          <TextInput
            id={`${id}-time`}
            type="time"
            value={`${two(c.hour)}:${two(c.minute)}`}
            onChange={(e) => {
              const [hour, minute] = e.target.value.split(':').map(Number);
              if (Number.isInteger(hour) && Number.isInteger(minute)) onChange({ ...c, hour: hour!, minute: minute! });
            }}
            testId="schedule-time"
          />
        </Field>
      </div>
    </>
  );
}
