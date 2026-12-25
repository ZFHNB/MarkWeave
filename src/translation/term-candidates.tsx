import { useMemo, useState } from "react";
import { analyzePaper } from "./document";
import type { GlossaryEntry } from "./terms";

interface Props {
  source: string;
  glossary: GlossaryEntry[];
  disabled: boolean;
  onAdd: (row: GlossaryEntry) => void;
  onSubject: (subject: string) => void;
}

export function TermCandidates({ source, glossary, disabled, onAdd, onSubject }: Props) {
  const { fields, terms } = useMemo(() => analyzePaper(source), [source]);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState("");
  if (!fields.length && !terms.length) return null;
  const key = (s: string) => s.toLowerCase();
  const matches = terms.filter(t => key(t.source + " " + t.definition).includes(key(filter.trim())));
  return <details className="mw-lit-discovery">
    <summary>本地识别 · {fields[0]?.name || "领域待定"} · 候选术语 {terms.length}</summary>
    <fieldset disabled={disabled}>
      {fields.length > 0 && <div className="mw-lit-row">
        <small>选择专业方向</small>
        {fields.map(f => <button key={f.name} type="button" className="ty-btn" title={f.cues.join("、")}
          onClick={() => onSubject(f.name)}>{f.name}</button>)}
      </div>}
      {!!terms.length && <>
        <small>根据定义、缩写和重复短语提取。添加后仅用于当前翻译范围。已有 CSV 译法优先。</small>
        <input type="search" aria-label="筛选候选术语" placeholder="查找原词或全称" value={filter}
          onChange={e => setFilter(e.target.value)}/>
        <div className="mw-lit-candidate-list">
          {matches.map(t => {
            const exists = glossary.some(row => key(row.source) === key(t.source));
            const value = targets[t.source] ?? t.target;
            return <div className="mw-lit-candidate" key={t.source}>
              <span>{t.source} <small>{t.kind} · {t.count} 次</small>
                {t.definition && <small>{t.definition}</small>}</span>
              <input aria-label={t.source + " 的候选译法"} placeholder="填写译法" maxLength={100} value={value} disabled={exists}
                onChange={e => setTargets({ ...targets, [t.source]: e.target.value })}/>
              <button type="button" className="ty-btn" disabled={exists || !value.trim()}
                onClick={() => onAdd({ source: t.source, target: value.trim(),
                  caseSensitive: t.kind === "缩写" || t.kind === "专名" })}>{exists ? "已收录" : "添加"}</button>
            </div>;
          })}
          {!matches.length && <small>未找到匹配术语</small>}
        </div>
      </>}
    </fieldset>
  </details>;
}
