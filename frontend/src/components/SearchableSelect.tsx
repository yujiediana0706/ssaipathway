"use client";

import { useEffect, useState } from "react";

/**
 * 可搜索下拉：预置选项 + 允许直接输入自定义值。
 * 输入时实时过滤；下拉里没有的内容会以「使用自定义」提示，失焦后保留用户输入。
 */
export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  options: string[];
  placeholder?: string;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setText(value);
  }, [value]);

  const keyword = text.trim().toLowerCase();
  const list = (keyword
    ? options.filter((o) => o.toLowerCase().includes(keyword))
    : options
  ).slice(0, 8);
  const isCustom = !!text.trim() && !options.includes(text.trim());

  return (
    <div className="relative">
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        placeholder={placeholder}
        className={className ?? "input-primary"}
        autoComplete="off"
      />
      {open && (list.length > 0 || isCustom) && (
        <ul className="absolute z-30 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-border bg-white py-1 shadow-lg">
          {list.map((opt) => (
            <li key={opt}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange(opt);
                  setText(opt);
                  setOpen(false);
                }}
                className="block w-full px-3 py-1.5 text-left text-xs hover:bg-muted"
              >
                {opt}
              </button>
            </li>
          ))}
          {isCustom && (
            <li className="border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
              使用自定义：{text.trim()}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
