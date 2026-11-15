// 关于 / 致谢页：项目介绍、源代码许可、翻前范围与求解器署名、其余运行时依赖。
// 数据见 credits.ts（只从 THIRD_PARTY_LICENSES.md 和 data/preflop/README.md 抄）。
import "./about.css";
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
              ← 首页
            </button>
            <span className="about-kicker">PIXEL POKER · 关于</span>
          </header>

          <section className="about-card">
            <h1 className="about-title">关于</h1>
            <p className="about-lead">
              牌室里的德州扑克：单人模式边打 AI 边学 GTO，联机模式和朋友开房间纯对局。
              只用虚拟筹码，不涉及真钱。
            </p>
            <p className="about-line">
              <a href={SOURCE_URL} target="_blank" rel="noreferrer noopener">
                源代码（AGPL-3.0）
              </a>
              <span className="about-todo">仓库公开后会在这里提供项目链接。</span>
            </p>
          </section>

          <section className="about-card" data-testid="about-credits">
            <h2>致谢</h2>

            <article className="about-item">
              <h3>翻前范围数据</h3>
              <p>
                <b>{PREFLOP_DATA.name}</b> v{PREFLOP_DATA.version}
              </p>
              <p>
                作者 {PREFLOP_DATA.author} ·{" "}
                <a href={PREFLOP_DATA.repoUrl} target="_blank" rel="noreferrer noopener">
                  上游仓库
                </a>
              </p>
              <p>
                许可证{" "}
                <a href={PREFLOP_DATA.licenseUrl} target="_blank" rel="noreferrer noopener">
                  {PREFLOP_DATA.license}
                </a>
                。{PREFLOP_DATA.changes}
              </p>
            </article>

            <article className="about-item">
              <h3>求解器</h3>
              <p>
                <b>{SOLVER.name}</b>（{SOLVER.license}）·{" "}
                <a href={SOLVER.repoUrl} target="_blank" rel="noreferrer noopener">
                  github.com/b-inary/postflop-solver
                </a>
              </p>
              <p>{SOLVER.note}</p>
            </article>

            <article className="about-item">
              <h3>本项目</h3>
              <p>
                以 AGPL-3.0-only 发布。完整的第三方依赖清单见仓库根目录{" "}
                <code>THIRD_PARTY_LICENSES.md</code>。
              </p>
            </article>
          </section>

          <details className="about-details" data-testid="about-dependencies">
            <summary>其他运行时依赖（{RUNTIME_DEPENDENCIES.length}）</summary>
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
            牌桌、牌面和界面素材都由代码生成；界面字体 Space Grotesk、数字字体 Barlow Condensed（均为 SIL OFL 1.1）。
            反馈或问题：等仓库公开后开 issue。
          </p>
        </div>
      </div>
    </div>
  );
}
