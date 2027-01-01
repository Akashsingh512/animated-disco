"use client";
import type { Caption, Segment } from "@/lib/types";
import { newId } from "@/lib/captions";
import { sourceToOutput } from "@/lib/segments";

interface Props {
  captions: Caption[];
  onChange: (c: Caption[]) => void;
  keep: Segment[];
}

/** Editable caption list. Times are in the original video's timeline. */
export default function CaptionEditor({ captions, onChange, keep }: Props) {
  if (!captions.length) return <p className="hint">No captions yet. Run auto-caption, or add lines manually.{" "}
    <button className="link" onClick={() => onChange([{ id: newId(), start: 0, end: 2, text: "" }])}>Add a line</button></p>;

  const update = (id: string, patch: Partial<Caption>) => onChange(captions.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  const remove = (id: string) => onChange(captions.filter((c) => c.id !== id));
  const addAfter = (i: number) => {
    const prev = captions[i];
    const next = [...captions];
    next.splice(i + 1, 0, { id: newId(), start: prev.end, end: prev.end + 1.5, text: "" });
    onChange(next);
  };

  return (
    <div className="captions" data-testid="caption-list">
      {captions.map((c, i) => {
        const cut = sourceToOutput(c.start, keep) === null && sourceToOutput(c.end, keep) === null;
        return (
          <div key={c.id} className={`cap ${cut ? "cut" : ""}`} title={cut ? "This line is in a removed part and will not appear" : ""}>
            <input className="t" type="number" step={0.1} value={+c.start.toFixed(2)} onChange={(e) => update(c.id, { start: +e.target.value })} aria-label="start" />
            <input className="t" type="number" step={0.1} value={+c.end.toFixed(2)} onChange={(e) => update(c.id, { end: +e.target.value })} aria-label="end" />
            <input className="txt" data-testid="caption-text" type="text" value={c.text} onChange={(e) => update(c.id, { text: e.target.value })} />
            <button className="icon" onClick={() => addAfter(i)} title="Add line after">+</button>
            <button className="icon" onClick={() => remove(c.id)} title="Delete line">×</button>
          </div>
        );
      })}
    </div>
  );
}
