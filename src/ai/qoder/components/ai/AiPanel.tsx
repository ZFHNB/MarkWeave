import { useSyncExternalStore } from "react";
import { semanticIndex, semanticStatusText } from "../../../../search/semantic-index";
import { X } from "lucide-react";
import type { AiTab } from "../../store/uiStore";
import { useUiStore, AI_MIN_WIDTH, panelMaxWidth } from "../../store/uiStore";
import { cn } from "../../lib/utils";
import { PanelResizer } from "../layout/PanelResizer";
import { ChatTab } from "./ChatTab";
import { KnowledgeGraphTab } from "./KnowledgeGraphTab";
import { RelatedTab } from "./RelatedTab";
import { SummaryTab } from "./SummaryTab";
import { TranslationTab, type TranslationHost } from "./TranslationTab";

const TABS: Array<{ id: AiTab; label: string }> = [
  { id: "chat", label: "对话" },
  { id: "translation", label: "文献翻译" },
  { id: "related", label: "相关笔记" },
  { id: "graph", label: "图谱" },
  { id: "summary", label: "摘要" },
];

export function AiPanel({ translation }: { translation: TranslationHost }) {
  const open = useUiStore(state => state.aiOpen);
  const aiTab = useUiStore((state) => state.aiTab);
  const setAiTab = useUiStore((state) => state.setAiTab);
  const setAiOpen = useUiStore((state) => state.setAiOpen);
  const setMobileView = useUiStore((state) => state.setMobileView);
  const aiWidth = useUiStore((state) => state.aiWidth);
  const aiMaxWidth = useUiStore((state) => panelMaxWidth("ai", state));
  const setAiWidth = useUiStore((state) => state.setAiWidth);

  const semantic = useSyncExternalStore(semanticIndex.subscribe, semanticIndex.snapshot);
  const semanticText = semantic.phase === "ready"
    ? (semantic.limited ? "部分段落已建立语义索引" : "")
    : semanticStatusText(semantic);

  return (
    <aside
      data-tour="ai-panel"
      className={cn(
        "app-ai relative flex h-full min-h-0 w-[var(--ai-width)] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-base)]",
      )}
    >
      <div
        data-tour="ai-tabs"
        className="flex h-9 shrink-0 items-center border-b border-[var(--border-subtle)] px-2"
      >
        <div className="flex h-full items-stretch gap-1" role="tablist" aria-label="AI 面板">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={aiTab === tab.id}
              className={cn(
                "ui-focus relative px-2.5 text-[12px] transition-colors",
                aiTab === tab.id
                  ? "font-medium text-[var(--accent)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
              )}
              onClick={() => setAiTab(tab.id)}
            >
              {tab.label}
              {aiTab === tab.id ? (
                <span className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-[var(--accent)]" />
              ) : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ui-focus ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          title="收起 AI 面板"
          aria-label="收起 AI 面板"
          onClick={() => {
            setAiOpen(false);
            setMobileView("editor");
          }}
        >
          <X size={14} />
        </button>
      </div>
      <div key={aiTab} className="ai-tab-content min-h-0 flex-1" role="tabpanel" aria-label={TABS.find((tab) => tab.id === aiTab)?.label}>
        {aiTab === "chat" ? <ChatTab /> : null}
        {aiTab === "translation" && open ? <TranslationTab host={translation} /> : null}
        {aiTab === "related" ? <RelatedTab /> : null}
        {aiTab === "graph" ? <KnowledgeGraphTab /> : null}
        {aiTab === "summary" ? <SummaryTab /> : null}
      </div>
      {semanticText && (aiTab === "chat" || aiTab === "related") ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-3 py-1.5 text-[10.5px] text-[var(--text-muted)]">
          <span role="status">{semanticText}</span>
          {semantic.phase === "unavailable" ? (
            <button className="ui-focus shrink-0 text-[var(--accent)]" type="button" onClick={() => semanticIndex.retry()}>重试</button>
          ) : null}
        </div>
      ) : null}
      <PanelResizer
        panel="ai"
        edge="left"
        value={aiWidth}
        min={AI_MIN_WIDTH}
        max={aiMaxWidth}
        onChange={setAiWidth}
        label="调整 AI 面板宽度"
      />
    </aside>
  );
}
