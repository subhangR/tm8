import './entity-map.css';

/**
 * LIST | MAP — drawn in the same place on both layouts, only for a kind whose
 * registry row declares `list.map`.
 */
export function LayoutSwitch({
  mapped,
  onChange,
  label,
}: {
  mapped: boolean;
  onChange: (mapped: boolean) => void;
  label: string;
}) {
  return (
    <div className="em-switch" role="group" aria-label={label}>
      {[false, true].map((toMap) => (
        <button
          key={String(toMap)}
          type="button"
          aria-pressed={mapped === toMap}
          onClick={() => {
            if (mapped !== toMap) onChange(toMap);
          }}
        >
          {toMap ? 'Map' : 'List'}
        </button>
      ))}
    </div>
  );
}
