import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

interface DarkSelectProps {
  value: string | number;
  onChange: (e: { target: { value: string } }) => void;
  className?: string;
  disabled?: boolean;
  children: React.ReactNode;
}

interface ParsedOption {
  value: string;
  label: string;
  group?: string;
  disabled?: boolean;
}

function extractOptions(children: React.ReactNode, group?: string): ParsedOption[] {
  const out: ParsedOption[] = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    const props = child.props as Record<string, any>;
    if (child.type === 'optgroup') {
      out.push(...extractOptions(props.children, String(props.label ?? '')));
    } else if (child.type === 'option') {
      const label =
        typeof props.children === 'string' || typeof props.children === 'number'
          ? String(props.children)
          : Array.isArray(props.children)
            ? props.children.map((c: any) => (c == null ? '' : String(c))).join('')
            : String(props.value ?? '');
      out.push({
        value: String(props.value ?? label),
        label,
        group,
        disabled: Boolean(props.disabled),
      });
    } else if (child.type === React.Fragment && props.children) {
      out.push(...extractOptions(props.children, group));
    }
  });
  return out;
}

export const DarkSelect: React.FC<DarkSelectProps> = ({
  value,
  onChange,
  className = '',
  disabled = false,
  children,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const options = useMemo(() => extractOptions(children), [children]);
  const currentValue = String(value ?? '');
  const selected = options.find((o) => o.value === currentValue);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  let lastGroup: string | undefined = undefined;

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        className={`${className} flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed`}
        style={{ backgroundColor: '#151821', color: '#f1f5f9' }}
      >
        <span className="truncate">{selected ? selected.label : currentValue}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          className="absolute left-0 right-0 mt-1 max-h-60 overflow-y-auto border border-slate-700 shadow-2xl z-[100]"
          style={{ backgroundColor: '#111318', color: '#f1f5f9' }}
          role="listbox"
        >
          {options.map((opt, idx) => {
            const showGroup = opt.group && opt.group !== lastGroup;
            if (opt.group) lastGroup = opt.group;
            const isSelected = opt.value === currentValue;
            return (
              <React.Fragment key={`${opt.value}-${idx}`}>
                {showGroup && (
                  <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 bg-[#0b0d12] border-t border-slate-800 first:border-t-0">
                    {opt.group}
                  </div>
                )}
                <button
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => {
                    onChange({ target: { value: opt.value } });
                    setOpen(false);
                  }}
                  className={`w-full text-left px-2.5 py-1.5 text-xs font-mono transition-colors ${
                    isSelected
                      ? 'bg-emerald-500/20 text-emerald-300 font-semibold'
                      : 'text-slate-200 hover:bg-slate-800 hover:text-white'
                  } disabled:opacity-40`}
                >
                  {opt.label}
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};
