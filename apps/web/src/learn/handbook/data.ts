// 《扑克手册》数据层（PLAN 6.6）：
// - 7 册 Markdown 用 Vite 的 import.meta.glob(?raw) 打进 bundle，不写死在组件里；
// - 解析标题生成册内目录与稳定锚点；<!-- check: ... --> 注释在渲染前删除；
// - openHandbook(term) 按附录 B 术语跳到对应册的对应节，并派发 pp:open-handbook 事件。
import { marked } from "marked";
import { getLocale, type Lang } from "@pp/i18n";

export interface HbHeading {
  id: string;
  level: 2 | 3;
  title: string;
}

export interface HbSection {
  id: string;
  /** 标题里的序号（"1." → 1）；没有序号时为 null */
  no: number | null;
  title: string;
}

export interface HandbookVolume {
  no: number;
  /** "EV 和底池赔率" */
  subtitle: string;
  /** 文件里的一级标题 */
  rawTitle: string;
  /** 第一段引用，列表页摘要 */
  excerpt: string;
  href: string;
  markdown: string;
  html: string;
  headings: HbHeading[];
  sections: HbSection[];
}

const RAW_ZH = import.meta.glob("../../../../../docs/handbook/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const RAW_EN = import.meta.glob("../../../../../docs/handbook/en/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const CHECK_COMMENT = /<!--[\s\S]*?-->/g;

/** 扫描标题（跳过代码块），生成册内锚点。 */
function scanHeadings(src: string): { headings: HbHeading[]; sections: HbSection[]; title: string } {
  const lines = src.split("\n");
  const headings: HbHeading[] = [];
  const sections: HbSection[] = [];
  let inFence = false;
  let title = "";
  let sectionNo: number | null = null;
  let h3 = 0;
  let h2Fallback = 0;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (/^#\s+/.test(line)) {
      if (!title) title = line.replace(/^#\s+/, "").trim();
      continue;
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      const raw = h2[1]?.trim() ?? "";
      const num = /^(\d+)\.\s*/.exec(raw);
      sectionNo = num ? Number(num[1]) : null;
      h3 = 0;
      const id = sectionNo !== null ? `sec-${sectionNo}` : `sec-x${h2Fallback}`;
      h2Fallback += 1;
      const text = num ? raw.slice(num[0].length) : raw;
      headings.push({ id, level: 2, title: text });
      sections.push({ id, no: sectionNo, title: text });
      continue;
    }
    const h3m = /^###\s+(.+)$/.exec(line);
    if (h3m) {
      h3 += 1;
      const base = sectionNo !== null ? `sec-${sectionNo}` : `sec-x${Math.max(0, h2Fallback - 1)}`;
      headings.push({ id: `${base}-${h3}`, level: 3, title: h3m[1]?.trim() ?? "" });
    }
  }
  return { headings, sections, title };
}

/** 只给正文文字里的花色着色，不碰标签属性。 */
function suitSpans(html: string): string {
  return html
    .split(/(<[^>]*>)/g)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return part.replace(/[♠♣♥♦]/g, (m) => {
        const red = m === "♥" || m === "♦";
        return `<span class="hb-suit ${red ? "red" : "ink"}">${m}</span>`;
      });
    })
    .join("");
}

/** 把标题顺序注入 id（marked 默认不生成 id）。 */
function injectIds(html: string, headings: readonly HbHeading[]): string {
  let i = 0;
  return html.replace(/<h([234])>/g, (whole, lvl: string) => {
    const h = headings[i];
    i += 1;
    if (!h || String(h.level) !== lvl) return whole;
    return `<h${lvl} id="${h.id}" data-hb-level="${lvl}">`;
  });
}

function buildVolume(href: string, markdown: string): HandbookVolume {
  const file = href.split("/").pop() ?? "";
  const no = Number(/^(\d+)/.exec(file)?.[1] ?? 0);
  const clean = markdown.replace(CHECK_COMMENT, "");
  const { headings, sections, title } = scanHeadings(clean);
  const withoutTitle = clean.replace(/^#\s+.*$/m, "");
  const html = injectIds(
    suitSpans(marked(withoutTitle, { async: false, gfm: true })),
    headings,
  );
  const quote = /^>\s*(.+)$/m.exec(clean)?.[1]?.trim() ?? "";
  const subtitle =
    title
      .replace(/^扑克手册\s*·\s*第\s*\d+\s*册\s*[：:]\s*/, "")
      .replace(/^Poker Handbook\s*·\s*Vol\.\s*\d+\s*[:：]\s*/i, "") || title;
  return {
    no,
    subtitle,
    rawTitle: title,
    excerpt: quote.replace(/\*\*/g, ""),
    href,
    markdown: clean,
    html,
    headings,
    sections,
  };
}

const cache = new Map<Lang, readonly HandbookVolume[]>();

function loadVolumes(lang: Lang): readonly HandbookVolume[] {
  const hit = cache.get(lang);
  if (hit) return hit;
  const raw = lang === "en" && Object.keys(RAW_EN).length > 0 ? RAW_EN : RAW_ZH;
  const built = Object.entries(raw)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([href, md]) => buildVolume(href, md));
  cache.set(lang, built);
  return built;
}

/** 7 册（按当前语言动态读取）。 */
export function getHandbook(): readonly HandbookVolume[] {
  return loadVolumes(getLocale());
}

/** 兼容旧导出：模块加载时语言下的 7 册。 */
export const HANDBOOK: readonly HandbookVolume[] = getHandbook();

export function volumeOf(no: number | null): HandbookVolume | null {
  if (no === null) return null;
  return getHandbook().find((v) => v.no === no) ?? null;
}

// ── 术语 → 册 / 节（附录 B + 手册里实际出现的中英术语）────────

interface TermTarget {
  aliases: string[];
  volume: number;
  section: number;
}

const TERMS: TermTarget[] = [
  { aliases: ["底池赔率", "pot odds", "pot odds 底池赔率"], volume: 1, section: 1 },
  { aliases: ["所需胜率", "需要的胜率", "保本胜率"], volume: 1, section: 1 },
  { aliases: ["ev", "期望值", "expected value", "ev 期望值"], volume: 1, section: 4 },
  { aliases: ["弃牌的ev", "弃牌ev"], volume: 1, section: 4 },
  { aliases: ["隐含赔率", "implied odds"], volume: 1, section: 5 },
  { aliases: ["outs", "补牌", "出路"], volume: 2, section: 1 },
  { aliases: ["脏outs", "脏 outs", "dirty outs"], volume: 2, section: 1 },
  { aliases: ["2/4 法则", "2/4法则", "二四法则", "rule of 2 and 4", "ruleof24"], volume: 2, section: 2 },
  { aliases: ["胜率估算", "胜率"], volume: 2, section: 4 },
  { aliases: ["位置", "position"], volume: 3, section: 1 },
  { aliases: ["rfi", "开池", "开池加注", "raise first in"], volume: 3, section: 2 },
  { aliases: ["3bet", "再加注", "三次加注"], volume: 3, section: 3 },
  { aliases: ["4bet", "四次加注"], volume: 3, section: 4 },
  { aliases: ["大盲防守", "bb 防守", "bb防守", "盲注防守"], volume: 3, section: 3 },
  { aliases: ["溜入", "limp"], volume: 3, section: 5 },
  { aliases: ["srp", "单次加注底池"], volume: 3, section: 2 },
  { aliases: ["3bp", "3bet 底池", "3bet底池"], volume: 3, section: 3 },
  { aliases: ["范围", "range"], volume: 4, section: 1 },
  { aliases: ["权益", "equity", "胜率与权益"], volume: 4, section: 2 },
  { aliases: ["权益实现", "equity realization", "realization"], volume: 4, section: 2 },
  { aliases: ["范围优势", "range advantage"], volume: 4, section: 3 },
  { aliases: ["坚果优势", "nut advantage"], volume: 4, section: 3 },
  { aliases: ["牌面纹理", "纹理", "texture"], volume: 4, section: 4 },
  { aliases: ["干燥面", "湿润面", "单色面", "对子面", "dry board", "wet board"], volume: 4, section: 4 },
  { aliases: ["c-bet", "cbet", "持续下注", "continuation bet"], volume: 4, section: 4 },
  { aliases: ["mdf", "最小防守频率", "minimum defense frequency"], volume: 5, section: 1 },
  { aliases: ["alpha", "阿尔法"], volume: 5, section: 2 },
  { aliases: ["极化", "polarized", "极化范围"], volume: 5, section: 3 },
  { aliases: ["线性", "merged", "linear", "线性范围"], volume: 5, section: 3 },
  { aliases: ["诈唬比例", "诈唬占比", "bluff ratio"], volume: 5, section: 3 },
  { aliases: ["价值诈唬比", "价值与诈唬的比例", "value bluff ratio"], volume: 6, section: 3 },
  { aliases: ["尺度", "下注尺度", "sizing", "bet size"], volume: 5, section: 4 },
  { aliases: ["spr", "筹码底池比", "stack-to-pot ratio"], volume: 5, section: 4 },
  { aliases: ["阻断牌", "blocker", "blockers", "阻断"], volume: 6, section: 1 },
  { aliases: ["组合数", "combos", "combo"], volume: 6, section: 1 },
  { aliases: ["过牌加注", "check-raise", "check raise"], volume: 6, section: 4 },
  { aliases: ["河牌", "river"], volume: 6, section: 3 },
  { aliases: ["剥削", "exploit", "exploitation"], volume: 7, section: 1 },
  { aliases: ["vpip", "pfr", "af", "wtsd"], volume: 7, section: 1 },
  { aliases: ["对手类型", "玩家画像", "画像", "player type"], volume: 7, section: 2 },
  { aliases: ["偏离", "deviation", "偏离 gto"], volume: 7, section: 3 },
  { aliases: ["可剥削度", "exploitability"], volume: 7, section: 5 },
  { aliases: ["gto", "博弈论最优", "game theory optimal"], volume: 7, section: 5 },
];

function normalizeTerm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s_\-·、，,。.！!？?（）()【】\[\]「」“”"']/g, "")
    .trim();
}

export interface HandbookLocation {
  volume: number;
  sectionId: string;
  sectionTitle: string;
  term: string;
}

/**
 * 按术语跳到对应册的一节（附录 B 的术语都覆盖）。
 * - 返回 null 表示手册里没有这个词；
 * - 浏览器环境下同时派发 `pp:open-handbook` 事件，已挂载的学习页会切到阅读器并滚到该节；
 * - 以后 HUD / 点评卡点术语时直接调用它即可。
 */
export function openHandbook(term: string): HandbookLocation | null {
  const t = normalizeTerm(term);
  if (!t) return null;
  let best: TermTarget | null = null;
  let bestLen = 0;
  for (const item of TERMS) {
    for (const alias of item.aliases) {
      const a = normalizeTerm(alias);
      if (!a) continue;
      const hit = t === a || t.includes(a);
      if (hit && a.length > bestLen) {
        best = item;
        bestLen = a.length;
      }
    }
  }
  if (!best) return null;
  const target = best;
  const vol = volumeOf(target.volume);
  if (!vol) return null;
  const section =
    vol.sections.find((s) => s.no === target.section) ??
    vol.sections[0] ??
    null;
  const loc: HandbookLocation = {
    volume: vol.no,
    sectionId: section?.id ?? "top",
    sectionTitle: section?.title ?? vol.subtitle,
    term,
  };
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<HandbookLocation>("pp:open-handbook", { detail: loc }));
  }
  return loc;
}
