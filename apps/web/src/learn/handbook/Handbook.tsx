// 手册阅读器：册目录 → 正文（Markdown 渲染、花色红黑、册内目录跳转、记住读到哪）。
// 位置存 IndexedDB 的 LearnMeta，不写进能力模型状态。
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { getHandbook, volumeOf, type HbSection } from "./data";
import type { LearnMeta } from "../types";
import { tr } from "../../i18n";

export interface HandbookProps {
  meta: LearnMeta;
  volume: number | null;
  /** 从 openHandbook(term) 或外部入口进来的目标节 */
  initialSection: string | null;
  onOpenVolume: (no: number | null) => void;
  onProgress: (no: number, sectionId: string, scrollTop: number) => void;
}

export function Handbook({ meta, volume, initialSection, onOpenVolume, onProgress }: HandbookProps): ReactNode {
  const handbook = getHandbook();
  if (volume === null) {
    return (
      <div className="learn-handbook" data-testid="handbook-list">
        <div className="learn-section-head">
          <div>
            <h2 className="learn-h2">{tr("Handbook", "扑克手册")}</h2>
            <p className="learn-sub">{tr(
              "7 volumes, from pot odds to exploitative adjustments. Terms in coach feedback, hand review and the Pro view link straight to the right page.",
              "7 册，从底池赔率到剥削。术语会从教练点评、复盘和专业视图跳到对应页。",
            )}</p>
          </div>
          <span className="learn-tag">Markdown · docs/handbook</span>
        </div>
        <div className="learn-book-grid">
          {handbook.map((vol) => {
            const saved = meta.handbook[String(vol.no)];
            const section = saved ? vol.sections.find((s) => s.id === saved.sectionId) : null;
            return (
              <button
                key={vol.no}
                type="button"
                className="learn-book"
                data-testid={`handbook-vol-${vol.no}`}
                onClick={() => onOpenVolume(vol.no)}
              >
                <span className="learn-book-no">
                  <small>{tr("Vol.", "第")}</small>
                  {vol.no}
                  <small>{tr("", "册")}</small>
                </span>
                <span className="learn-book-body">
                  <b>{vol.subtitle}</b>
                  <span className="learn-book-excerpt">{vol.excerpt}</span>
                  <span className="learn-book-meta">
                    {tr(`${vol.sections.length} sections · `, `${vol.sections.length} 节 · `)}
                    {section ? tr(`Last read: ${section.title}`, `读到「${section.title}」`) : tr("Not started", "未读")}
                  </span>
                </span>
                <span className="learn-book-go" aria-hidden="true">
                  →
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const vol = volumeOf(volume);
  if (!vol) {
    return (
      <div className="learn-card">
        <p className="learn-error">{tr(`Volume ${volume} not found.`, `找不到第 ${volume} 册。`)}</p>
        <button type="button" className="learn-btn" onClick={() => onOpenVolume(null)}>
          {tr("Back to contents", "返回手册目录")}
        </button>
      </div>
    );
  }
  return (
    <Reader
      key={vol.no}
      volNo={vol.no}
      subtitle={vol.subtitle}
      html={vol.html}
      sections={vol.sections}
      savedSection={initialSection ?? meta.handbook[String(vol.no)]?.sectionId ?? null}
      savedScroll={meta.handbook[String(vol.no)]?.scrollTop ?? 0}
      onBack={() => onOpenVolume(null)}
      onOpenVolume={onOpenVolume}
      onProgress={onProgress}
    />
  );
}

function Reader({
  volNo,
  subtitle,
  html,
  sections,
  savedSection,
  savedScroll,
  onBack,
  onOpenVolume,
  onProgress,
}: {
  volNo: number;
  subtitle: string;
  html: string;
  sections: readonly HbSection[];
  savedSection: string | null;
  savedScroll: number;
  onBack: () => void;
  onOpenVolume: (no: number | null) => void;
  onProgress: (no: number, sectionId: string, scrollTop: number) => void;
}): ReactNode {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState<string>(savedSection ?? sections[0]?.id ?? "top");
  const currentRef = useRef(current);
  currentRef.current = current;
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;

  /**
   * 实际滚动的是谁：PC 是手册卡片内部（overflow 生效），
   * 手机上卡片不设最大高度、整页由 .learn-main 滚，所以取最近的滚动祖先。
   */
  function scrollParentOf(el: HTMLElement): HTMLElement {
    const style = window.getComputedStyle(el);
    if (style.overflowY !== "visible" && el.scrollHeight > el.clientHeight + 4) return el;
    const main = el.closest(".learn-main");
    return main instanceof HTMLElement ? main : el;
  }

  function headingEl(id: string): HTMLElement | null {
    const el = scrollRef.current;
    return el ? el.querySelector<HTMLElement>(`#${cssId(id)}`) : null;
  }

  function updateCurrent(): void {
    const el = scrollRef.current;
    if (!el) return;
    const parent = scrollParentOf(el);
    const threshold = parent.getBoundingClientRect().top + 40;
    let cur = sections[0]?.id ?? "top";
    for (const s of sections) {
      const node = headingEl(s.id);
      if (node && node.getBoundingClientRect().top <= threshold) cur = s.id;
    }
    if (cur !== currentRef.current) {
      setCurrent(cur);
      currentRef.current = cur;
    }
    progressRef.current(volNo, cur, parent.scrollTop);
  }

  function jumpTo(section: HbSection): void {
    const node = headingEl(section.id);
    if (!node) return;
    node.scrollIntoView({ block: "start" });
    setCurrent(section.id);
    currentRef.current = section.id;
    const parent = scrollParentOf(node);
    progressRef.current(volNo, section.id, parent.scrollTop);
  }

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const target = savedSection ?? sections[0]?.id;
    if (!target) return;
    const node = headingEl(target);
    if (!node) return;
    // 没有保存过位置时留在文章顶部（标题 + 引用），不要为了第一节先跳一下。
    if (savedSection === null && savedScroll <= 0) return;
    node.scrollIntoView({ block: "start" });
    const parent = scrollParentOf(node);
    if (savedScroll > 0) parent.scrollTop = savedScroll;
    // headingEl 只读 DOM，不需要进依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedSection, savedScroll]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const parent = scrollParentOf(el);
    const onScroll = (): void => updateCurrent();
    parent.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      parent.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
    };
    // updateCurrent 只依赖 refs 和稳定的 sections。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sections]);

  const handbook = getHandbook();
  const currentTitle = sections.find((s) => s.id === current)?.title ?? subtitle;
  const idx = handbook.findIndex((v) => v.no === volNo);
  const prev = idx > 0 ? handbook[idx - 1] : null;
  const next = idx >= 0 && idx + 1 < handbook.length ? handbook[idx + 1] : null;

  return (
    <div className="learn-handbook" data-testid="handbook-reader">
      <div className="learn-hb-head">
        <button type="button" className="learn-back" data-testid="handbook-back" onClick={onBack}>
          ← {tr("Contents", "手册目录")}
        </button>
        <div className="learn-hb-title">
          <span className="learn-kicker">{tr(`Volume ${volNo}`, `第 ${volNo} 册`)}</span>
          <h2 className="learn-h2">{subtitle}</h2>
        </div>
        <span className="learn-hb-current" data-testid="handbook-current">
          {tr("Reading: ", "正在读：")}{currentTitle}
        </span>
      </div>

      <div className="learn-hb-body">
        <aside className="learn-hb-toc" aria-label={tr("In this volume", "册内目录")}>
          <div className="learn-hb-toc-title">{tr("In this volume", "册内目录")}</div>
          <ol>
            {sections.map((s) => (
              <li key={s.id} className={s.id === current ? "on" : ""}>
                <button
                  type="button"
                  data-testid={`handbook-toc-${s.id}`}
                  onClick={() => jumpTo(s)}
                >
                  {s.no !== null ? `${s.no}. ` : ""}
                  {s.title}
                </button>
              </li>
            ))}
          </ol>
        </aside>

        <div
          className="learn-hb-scroll"
          ref={scrollRef}
          onScroll={updateCurrent}
          data-current-section={current}
          data-testid="handbook-scroll"
        >
          <article className="hb-article" dangerouslySetInnerHTML={{ __html: html }} />
          <div className="learn-hb-foot">
            {prev ? (
              <button type="button" className="learn-btn" onClick={() => onOpenVolume(prev.no)}>
                ← {tr(`Volume ${prev.no}`, `第 ${prev.no} 册`)}
              </button>
            ) : (
              <span />
            )}
            {next ? (
              <button type="button" className="learn-btn" onClick={() => onOpenVolume(next.no)}>
                {tr(`Volume ${next.no}`, `第 ${next.no} 册`)} →
              </button>
            ) : (
              <span />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** 只用于简单 id（sec-1 / sec-2-3），避免 CSS.escape 的兼容问题。 */
function cssId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, "");
}
