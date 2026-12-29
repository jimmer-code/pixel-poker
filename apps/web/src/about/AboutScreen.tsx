// 关于 / 致谢页：项目介绍、源代码许可、翻前范围与求解器署名、其余运行时依赖。
// 数据见 credits.ts（只从 THIRD_PARTY_LICENSES.md 和 data/preflop/README.md 抄）。
import "./about.css";
import { tr } from "../i18n";
import { ThemeToggle } from "../ui/ThemeToggle";
import {
  PREFLOP_DATA,
  RUNTIME_DEPENDENCIES,
  SOLVER,
  SOURCE_URL,
} from "./credits";

interface Props {
  onExit: () => void;
}

export function AboutScreen({ onExit }: Props) {
  return (
    <div className="about-screen" data-testid="about-screen">
      <div className="about-scroll">
        <div className="about-wrap">
          <header className="about-head">
            <button type="button" className="btn btn-ghost" data-testid="about-back" onClick={onExit}>
              ← {tr("Home", "首页")}
            </button>
            <div className="about-head-right">
              <span className="about-kicker">PIXEL POKER · {tr("About", "关于")}</span>
              <ThemeToggle />
            </div>
          </header>

          <section className="about-card">
            <h1 className="about-title">{tr("About", "关于")}</h1>
            <p className="about-lead">
              {tr(
                "Pixel Poker is a mathematical game-theory (GTO) study trainer for Texas Hold'em decisions. Every answer is computed in your browser by a WebAssembly solver; your study data stays on your device. Results are measured in big blinds (bb) as an abstract unit of expected value.",
                "Pixel Poker 是德州扑克决策的博弈论（GTO）数学训练器。每个答案都在你的浏览器里由 WebAssembly 求解器算出，学习数据只保存在你的设备上。结果以大盲（bb）为单位，作为期望值的抽象度量。",
              )}
            </p>
            <p className="about-line" data-testid="about-source">
              {SOURCE_URL ? (
                <a href={SOURCE_URL} target="_blank" rel="noreferrer noopener">
                  {tr("Source code (AGPL-3.0)", "源代码（AGPL-3.0）")}
                </a>
              ) : (
                <b>{tr("Source code (AGPL-3.0)", "源代码（AGPL-3.0）")}</b>
              )}
              <span className="about-todo">
                {SOURCE_URL
                  ? tr("The full source of this site, including the solver, is available under AGPL-3.0.", "本站完整源码（含求解器）按 AGPL-3.0 提供。")
                  : tr("The full source of this site, including the solver, will be linked here.", "本站完整源码（含求解器）的链接将放在这里。")}
              </span>
            </p>
          </section>

          <section className="about-card" data-testid="about-credits">
            <h2>{tr("Credits", "致谢")}</h2>

            <article className="about-item">
              <h3>{tr("Preflop range data", "翻前范围数据")}</h3>
              <p>
                <b>{PREFLOP_DATA.name}</b> v{PREFLOP_DATA.version}
              </p>
              <p>
                {tr("By ", "作者 ")}{PREFLOP_DATA.author} ·{" "}
                <a href={PREFLOP_DATA.repoUrl} target="_blank" rel="noreferrer noopener">
                  {tr("Upstream repository", "上游仓库")}
                </a>
              </p>
              <p>
                {tr("License", "许可证")}{" "}
                <a href={PREFLOP_DATA.licenseUrl} target="_blank" rel="noreferrer noopener">
                  {PREFLOP_DATA.license}
                </a>
                {tr(". ", "。")}{PREFLOP_DATA.changes}
              </p>
            </article>

            <article className="about-item">
              <h3>{tr("Solver", "求解器")}</h3>
              <p>
                <b>{SOLVER.name}</b>{tr(` (${SOLVER.license})`, `（${SOLVER.license}）`)} ·{" "}
                <a href={SOLVER.repoUrl} target="_blank" rel="noreferrer noopener">
                  github.com/b-inary/postflop-solver
                </a>
              </p>
              <p>{SOLVER.note}</p>
            </article>

            <article className="about-item">
              <h3>{tr("This project", "本项目")}</h3>
              <p>
                {tr("Released under AGPL-3.0-only. The full third-party list is in the repository root at", "以 AGPL-3.0-only 发布。完整的第三方依赖清单见仓库根目录")}{" "}
                <code>THIRD_PARTY_LICENSES.md</code>{tr(".", "。")}
              </p>
            </article>
          </section>

          <details className="about-details" data-testid="about-dependencies">
            <summary>{tr(`Other runtime dependencies (${RUNTIME_DEPENDENCIES.length})`, `其他运行时依赖（${RUNTIME_DEPENDENCIES.length}）`)}</summary>
            <ul>
              {RUNTIME_DEPENDENCIES.map((dep) => (
                <li key={dep.name}>
                  <a href={dep.url} target="_blank" rel="noreferrer noopener">
                    {dep.name}
                  </a>{" "}
                  {dep.version} · {dep.license} · {dep.use}
                </li>
              ))}
            </ul>
          </details>

          <p className="about-foot">
            {tr(
              "The table, cards and UI art are generated in code. UI font Space Grotesk, numeral font Barlow Condensed (both SIL OFL 1.1). Feedback: open an issue once the repository is public.",
              "牌桌、牌面和界面素材都由代码生成；界面字体 Space Grotesk、数字字体 Barlow Condensed（均为 SIL OFL 1.1）。反馈或问题：等仓库公开后开 issue。",
            )}
            {" · "}
            <a href="/privacy.html">{tr("Privacy", "隐私政策")}</a>
            {" · "}
            <a href="/terms.html">{tr("Terms", "服务条款")}</a>
            {" · "}
            <a href="/refund.html">{tr("Refunds", "退款政策")}</a>
          </p>
        </div>
      </div>
    </div>
  );
}
