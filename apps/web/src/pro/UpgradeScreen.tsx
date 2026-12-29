// Pro Study Pass: plans, checkout and license activation.
import { useEffect, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { tr } from "../i18n";
import { BillingError, FALLBACK_PLANS, fetchPlans, startCheckout, type Plan, type PlanCode } from "./billing";
import { activate, clearLicense, FREE_SPOTS_PER_DAY, useLicense } from "./license";
import { LangSwitch } from "./LangSwitch";
import { IconArrowLeft, IconCheck, IconLock, IconMinus } from "../ui/Brand";
import { ThemeToggle } from "../ui/ThemeToggle";
import "./pro.css";

interface Props {
  onExit: () => void;
  /** Arrived from the checkout return URL (?checkout=success). */
  checkoutSuccess?: boolean;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function price(plan: Plan): string {
  return `$${plan.priceUsd % 1 === 0 ? plan.priceUsd.toFixed(0) : plan.priceUsd.toFixed(2)}`;
}

function errorText(err: unknown): string {
  if (err instanceof BillingError) {
    if (err.status === null) return tr("Can't reach the billing service. Check your connection and try again.", "连不上支付服务，请检查网络后重试。");
    switch (err.message) {
      case "invalid_license_key":
        return tr("That license key wasn't found. Check it against your email.", "找不到这个授权码，请对照邮件再检查一下。");
      case "license_expired":
        return tr("This pass has expired. Renew to keep studying with Pro.", "这个通行证已过期，续订后即可继续使用 Pro。");
      case "license_canceled":
        return tr("This pass was cancelled.", "这个通行证已取消。");
      case "license_revoked":
        return tr("This license key is no longer valid.", "这个授权码已失效。");
      case "invalid_email":
        return tr("Enter a valid email address.", "请输入有效的邮箱地址。");
      case "plan_not_configured":
        return tr("Checkout isn't open yet. Please try again later.", "暂未开放购买，请稍后再试。");
    }
    return tr(`Something went wrong (${err.message}). Please try again.`, `出了点问题（${err.message}），请重试。`);
  }
  return tr("Something went wrong. Please try again.", "出了点问题，请重试。");
}

export function UpgradeScreen({ onExit, checkoutSuccess = false }: Props): ReactNode {
  const state = useLicense();
  const [plans, setPlans] = useState<Plan[]>(FALLBACK_PLANS);
  const [billingEnabled, setBillingEnabled] = useState<boolean | null>(null);
  const [selected, setSelected] = useState<PlanCode>("pro_lifetime");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchPlans()
      .then((res) => {
        if (!alive) return;
        setBillingEnabled(res.billingEnabled);
        if (res.plans.length > 0) setPlans(res.plans);
      })
      .catch(() => alive && setBillingEnabled(false));
    return () => {
      alive = false;
    };
  }, []);

  const checkout = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!EMAIL_RE.test(email.trim())) {
      setCheckoutError(tr("Enter the email where we should send your license key.", "请填写接收授权码的邮箱。"));
      return;
    }
    setBusy(true);
    setCheckoutError(null);
    try {
      const res = await startCheckout(selected, email.trim());
      globalThis.location.assign(res.checkoutUrl);
    } catch (err) {
      setCheckoutError(errorText(err));
      setBusy(false);
    }
  };

  const monthly = plans.find((p) => p.code === "pro_monthly");
  const selectedPlan = plans.find((p) => p.code === selected);
  const lifetime = plans.find((p) => p.code === "pro_lifetime");

  return (
    <div className="scr pro-scr" data-testid="upgrade-screen">
      <header className="bar pro-bar">
        <button type="button" className="bar-back pro-back" data-testid="upgrade-exit" onClick={onExit}>
          <IconArrowLeft size={16} />
          <span>{tr("Home", "首页")}</span>
        </button>
        <span className="bar-title">{tr("Pro Study Pass", "Pro 学习通行证")}</span>
        <span className="bar-sp" />
        <LangSwitch />
        <ThemeToggle />
      </header>
      <main className="pro">
        {checkoutSuccess && !state.pro ? (
          <section className="pro-banner" data-testid="checkout-success" role="status">
            <IconCheck size={20} />
            <div>
              <b>{tr("Thanks — your payment went through.", "支付成功，谢谢支持！")}</b>
              <span>{tr("Your Pro license key is on its way to your inbox. Paste it below to unlock Pro on this device.", "Pro 授权码已发送到你的邮箱，粘贴到下方即可在这台设备上解锁。")}</span>
            </div>
          </section>
        ) : null}

        <section className="pro-hero">
          <div className="pro-hero-copy">
            <h1>
              {state.pro ? (tr("Pro is unlocked. Study without limits.", "Pro 已解锁，尽情练习。")) : (
                <>
                  {tr("Study every spot.", "每个局面都能练，")}
                  <br />
                  {tr("No daily cap.", "不限次数。")}
                </>
              )}
            </h1>
            <p>{tr(
              "Every answer is game-theory math computed on your own device by a WebAssembly solver. No account, nothing uploaded.",
              "每个答案都是在你自己设备上由 WebAssembly 求解器算出的博弈论结果。无需注册，数据不上传。",
            )}</p>
          </div>
          <ul className="pro-hero-points" aria-label={tr("Why Pro", "为什么选 Pro")}>
            <li><IconCheck size={16} /><span>{tr("Unlimited drills & full leak report", "不限题快练 + 完整漏洞报告")}</span></li>
            <li><IconCheck size={16} /><span>{tr("One key works on your devices", "一个授权码，多设备激活")}</span></li>
            <li><IconCheck size={16} /><span>{tr("Billing by Creem · cancel anytime", "Creem 处理支付 · 可随时取消")}</span></li>
          </ul>
        </section>

        {state.pro && state.license ? <ActivePass /> : (
          <div className="pro-layout">
            <form className="pro-buy" onSubmit={(e) => void checkout(e)} data-testid="checkout-form">
              <div className="pro-plans" role="radiogroup" aria-label={tr("Choose a pass", "选择通行证")}>
                {monthly ? (
                  <PlanCard plan={monthly} selected={selected === "pro_monthly"} onSelect={() => setSelected("pro_monthly")}
                    title={tr("Monthly", "月度")} unit={tr("/ month", "/ 月")} note={tr("Cancel anytime", "可随时取消")} />
                ) : null}
                {lifetime ? (
                  <PlanCard plan={lifetime} selected={selected === "pro_lifetime"} onSelect={() => setSelected("pro_lifetime")}
                    title={tr("Lifetime", "永久")} unit={tr("one time", "买断")} note={tr("Pay once, keep Pro", "一次付费，永久使用")} tag={tr("Best value", "最划算")} />
                ) : null}
              </div>
              <label className="pro-field">
                <span>{tr("Email for your license key", "接收授权码的邮箱")}</span>
                <input id="pro-email" type="email" inputMode="email" autoComplete="email" required placeholder="you@example.com" value={email}
                  onChange={(e) => setEmail(e.target.value)} data-testid="checkout-email" />
              </label>
              <button type="submit" className="pro-cta" disabled={busy || billingEnabled === false} data-testid="checkout-submit">
                {busy ? tr("Opening secure checkout…", "正在打开安全支付…") : <><IconLock size={17} /><span>{tr("Continue to secure checkout", "前往安全支付")}</span></>}
              </button>
              {billingEnabled === false ? (
                <p className="pro-note" data-testid="billing-disabled">{tr("Checkout isn't open yet. Already have a key? Activate it below.", "暂未开放购买。已有授权码？在下方激活。")}</p>
              ) : null}
              {checkoutError ? <p className="pro-error" role="alert">{checkoutError}</p> : null}
              <p className="pro-fine">{tr(
                "Payments are processed by Creem. The pass unlocks study features in this app only. Monthly passes renew until cancelled.",
                "支付由 Creem 处理。通行证仅解锁本应用的学习功能。月度通行证在取消前自动续订。",
              )}</p>
            </form>

            <aside className="pro-side">
              <section className="pro-includes" aria-label={tr("What Pro includes", "Pro 包含的功能")}>
                <h2>{tr("Every Pro pass includes", "每个 Pro 通行证都包含")}</h2>
                <ul>
                  <li><IconCheck size={16} /><span><b>{tr("Unlimited Spot Trainer drills", "局面快练不限题数")}</b></span></li>
                  <li><IconCheck size={16} /><span><b>{tr("Full Leak Report breakdown", "完整漏洞报告")}</b></span></li>
                  <li><IconCheck size={16} /><span><b>{tr("Mistake Notebook with spaced review", "错题本 + 间隔复习")}</b></span></li>
                  <li><IconCheck size={16} /><span><b>{tr("Range & EV breakdown on every decision", "每个决策的范围与 EV 拆解")}</b></span></li>
                  <li><IconCheck size={16} /><span><b>{tr("Pro coach depth in the table HUD", "牌桌教练的专业讲解深度")}</b></span></li>
                </ul>
              </section>
              <TrustRow />
            </aside>
          </div>
        )}

        <CompareTable />
        <ProPreview />

        {!state.pro ? (
          <div className="pro-sticky">
            <span>{selectedPlan ? <><b>{price(selectedPlan)}</b> {selected === "pro_lifetime" ? tr("once", "买断") : tr("/ month", "/ 月")}</> : null}</span>
            <button type="button" className="pro-cta" data-testid="sticky-cta" onClick={() => document.getElementById("pro-email")?.focus()}>
              {selected === "pro_lifetime" ? tr("Get Pro for life", "买永久 Pro") : tr("Get Pro monthly", "买月度 Pro")}
            </button>
          </div>
        ) : null}

        <LicenseBox />
        <footer className="pro-foot">
          <a href="/privacy.html">{tr("Privacy", "隐私政策")}</a>
          <a href="/terms.html">{tr("Terms", "服务条款")}</a>
          <a href="/refund.html">{tr("Refunds", "退款政策")}</a>
        </footer>
      </main>
    </div>
  );
}

/** 信任要素（P1-14）：退款、支付方、取消、隐私，都链到真实页面。 */
function TrustRow(): ReactNode {
  return (
    <ul className="pro-trust" data-testid="pro-trust">
      <li><b>{tr("Refunds via Creem", "退款经 Creem 处理")}</b><a href="/refund.html">{tr("Refund policy", "退款政策")}</a></li>
      <li><b>{tr("Secure checkout", "安全支付")}</b><span>{tr("Processed by Creem", "由 Creem 处理")}</span></li>
      <li><b>{tr("Cancel anytime", "随时取消")}</b><a href="/terms.html">{tr("Terms", "服务条款")}</a></li>
      <li><b>{tr("No account needed", "无需注册")}</b><a href="/privacy.html">{tr("Privacy", "隐私政策")}</a></li>
    </ul>
  );
}

const COMPARE_ROWS: readonly {
  en: string;
  zh: string;
  free?: string;
  pro: string;
  freeZh?: string;
  proZh: string;
}[] = [
  { en: "Daily GTO Challenge", zh: "每日 GTO 挑战", free: "Always free", pro: "Included", freeZh: "永久免费", proZh: "包含" },
  { en: "Spot Trainer", zh: "局面快练", free: `${FREE_SPOTS_PER_DAY} / day`, pro: "Unlimited", freeZh: `${FREE_SPOTS_PER_DAY} 题 / 日`, proZh: "不限题数" },
  { en: "Practice table · 5 AI styles", zh: "练习桌 · 5 种 AI 风格", free: "Included", pro: "Included", freeZh: "包含", proZh: "包含" },
  { en: "Equity calculator & handbook", zh: "算牌器与手册", free: "Included", pro: "Included", freeZh: "包含", proZh: "包含" },
  { en: "Leak Report", zh: "漏洞报告", free: "Top leak only", pro: "Full breakdown", freeZh: "最大 1 个", proZh: "完整拆解" },
  { en: "Mistake Notebook & spaced review", zh: "错题本与间隔复习", pro: "Included", proZh: "包含" },
  { en: "Range & EV breakdown", zh: "范围与 EV 拆解", pro: "Included", proZh: "包含" },
  { en: "Pro coach depth", zh: "专业教练深度", pro: "Included", proZh: "包含" },
];

/** 免费版 vs Pro：真正的语义表格，手机端用容器查询叠成两列，不裁切不横滚。 */
function CompareTable(): ReactNode {
  return (
    <section className="pro-compare" aria-label={tr("Free vs Pro", "免费版与 Pro 对比")}>
      <h2>{tr("Free vs Pro", "免费版与 Pro 对比")}</h2>
      <div className="pro-table-wrap" role="region" aria-label={tr("Feature comparison table", "功能对比表")} tabIndex={0}>
        <table className="pro-table">
          <caption className="sr-only">{tr("Free vs Pro feature comparison", "免费版与 Pro 功能对比")}</caption>
          <thead>
            <tr>
              <th scope="col">{tr("Feature", "功能")}</th>
              <th scope="col">{tr("Free", "免费")}</th>
              <th scope="col" className="is-pro">Pro</th>
            </tr>
          </thead>
          <tbody>
            {COMPARE_ROWS.map((row) => (
              <tr key={row.en}>
                <th scope="row">{tr(row.en, row.zh)}</th>
                <td>{row.free ? tr(row.free, row.freeZh ?? row.free) : <span className="pro-no"><IconMinus size={16} /><span className="sr-only">{tr("Not included", "不含")}</span></span>}</td>
                <td className="is-pro">{row.pro === "Included"
                  ? <span className="pro-yes"><IconCheck size={16} /><span className="sr-only">{tr("Included", "包含")}</span></span>
                  : tr(row.pro, row.proZh)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface PreflopChart {
  raiseSizeBb?: number;
  strategy: Record<string, Record<string, number>>;
}

const RANKS = "AKQJT98765432";
const ACTION_COLOR: Record<string, string> = {
  raise: "var(--a-raise)",
  call: "var(--a-call)",
  allin: "var(--a-allin)",
  fold: "var(--a-fold)",
};
const ACTION_LABEL: Record<string, { en: string; zh: string }> = {
  raise: { en: "Raise", zh: "加注" },
  call: { en: "Call", zh: "跟注" },
  allin: { en: "All-in", zh: "全下" },
  fold: { en: "Fold", zh: "弃牌" },
};

function classOf(r: number, c: number): string {
  if (r === c) return `${RANKS[r]}${RANKS[r]}`;
  return r < c ? `${RANKS[r]}${RANKS[c]}s` : `${RANKS[c]}${RANKS[r]}o`;
}

function dominant(strat: Record<string, number> | undefined): { action: string; freq: number } | null {
  if (!strat) return null;
  let best: { action: string; freq: number } | null = null;
  for (const [action, value] of Object.entries(strat)) {
    const freq = Number(value);
    if (!Number.isFinite(freq) || freq <= 0) continue;
    if (!best || freq > best.freq) best = { action, freq };
  }
  return best;
}

/** 真实翻前表预览：读取应用自带的 BTN 100bb 开池数据，而不是手写示意图。 */
function ProPreview(): ReactNode {
  const [chart, setChart] = useState<PreflopChart | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    void fetch("/data/preflop/6max-100bb/rfi-BTN.json")
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<PreflopChart>;
      })
      .then((data) => {
        if (!alive) return;
        if (data && data.strategy && typeof data.strategy === "object") setChart(data);
        else setFailed(true);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  const mixed = chart
    ? Object.entries(chart.strategy)
        .filter(([, strat]) => strat && Object.values(strat).filter((v) => Number(v) > 0).length > 1)
        .slice(0, 4)
    : [];
  const total = chart ? Object.keys(chart.strategy).length : 0;

  return (
    <section className="pro-preview" aria-label={tr("Pro preview: Range & EV breakdown", "Pro 预览：范围与 EV 拆解")}>
      <div className="pro-preview-text">
        <h2>{tr("See the whole range, not just your hand", "看整个范围，而不只是你这手")}</h2>
        <p>{tr(
          "Every decision opens a 13×13 strategy grid and the EV of each action, so you learn why the solver mixes. This preview is the BTN 100bb open chart that ships with the app.",
          "每个决策都能展开 13×13 策略网格和每个动作的 EV，看懂求解器为什么混合。下面直接读取应用自带的 BTN 100bb 开池范围表。",
        )}</p>
        {mixed.length > 0 ? (
          <div className="pro-mix-list">
            <span className="pro-mix-title">{tr("Mixed hands in this chart", "这张表里的混合策略手牌")}</span>
            {mixed.map(([hand, strat]) => (
              <div key={hand} className="pro-mix-row">
                <b>{hand}</b>
                <span>
                  {Object.entries(strat)
                    .filter(([, v]) => Number(v) > 0)
                    .map(([action, value]) => `${tr(ACTION_LABEL[action]?.en ?? action, ACTION_LABEL[action]?.zh ?? action)} ${Math.round(Number(value) * 100)}%`)
                    .join(" · ")}
                </span>
              </div>
            ))}
          </div>
        ) : null}
        <p className="pro-note">
          {chart
            ? tr(`${total} hand classes · raise to ${chart.raiseSizeBb ?? 2.5}bb · source: shipped preflop chart data`, `${total} 个起手牌类别 · 加注到 ${chart.raiseSizeBb ?? 2.5}bb · 来源：应用自带翻前表数据`)
            : failed
              ? tr("Range data couldn't load right now. Reload the page to try again.", "范围数据暂时没加载出来，刷新页面即可重试。")
              : tr("Loading the shipped preflop chart…", "正在读取应用自带翻前表…")}
        </p>
      </div>
      <div className="pro-grid-wrap">
        <div className="pro-grid-head">
          <span>BTN RFI · 100bb · 2.5bb</span>
          <span className="pro-legend"><i className="lg-raise" />{tr("Raise", "加注")} <i className="lg-fold" />{tr("Fold", "弃牌")}</span>
        </div>
        {chart ? (
          <div className="pro-grid" role="img" aria-label={tr("BTN 100bb open-raise range, 13 by 13 hand grid", "BTN 100bb 开池范围 13×13 手牌矩阵")}>
            {Array.from({ length: 169 }, (_, k) => {
              const r = Math.floor(k / 13);
              const c = k % 13;
              const hand = classOf(r, c);
              const strat = chart.strategy[hand];
              const top = dominant(strat);
              const freq = top && top.action !== "fold" ? top.freq : 0;
              const color = top ? ACTION_COLOR[top.action] ?? "var(--a-fold)" : "var(--a-fold)";
              return (
                <span
                  key={k}
                  className="pro-cell"
                  data-hand={hand}
                  title={`${hand}: ${strat ? Object.entries(strat).filter(([, v]) => Number(v) > 0).map(([a, v]) => `${tr(ACTION_LABEL[a]?.en ?? a, ACTION_LABEL[a]?.zh ?? a)} ${Math.round(Number(v) * 100)}%`).join(" / ") : "—"}`}
                  style={{ "--f": freq.toFixed(2), "--c": color } as CSSProperties}
                >
                  {hand}
                </span>
              );
            })}
          </div>
        ) : (
          <div className="pro-grid-empty" aria-hidden="true">
            {Array.from({ length: 169 }, (_, k) => <span key={k} />)}
          </div>
        )}
      </div>
    </section>
  );
}

function PlanCard({ plan, selected, onSelect, title, unit, note, tag }: {
  plan: Plan; selected: boolean; onSelect: () => void; title: string; unit: string; note: string; tag?: string;
}): ReactNode {
  return (
    <button type="button" role="radio" aria-checked={selected} className={`pro-plan${selected ? " is-on" : ""}`} onClick={onSelect} data-testid={`plan-${plan.code}`}>
      <span className="pro-plan-top">
        <span className="pro-plan-name">{title}</span>
        {tag ? <span className="pro-plan-tag">{tag}</span> : null}
        <span className={`pro-plan-radio${selected ? " is-on" : ""}`} aria-hidden="true">{selected ? <IconCheck size={12} /> : null}</span>
      </span>
      <span className="pro-plan-price">{price(plan)}<small>{unit}</small></span>
      <span className="pro-plan-note">{note}</span>
    </button>
  );
}

function planLabel(code: string | null): string {
  if (code === "pro_lifetime") return tr("Lifetime pass", "永久通行证");
  if (code === "pro_monthly") return tr("Monthly pass", "月度通行证");
  return tr("Pro pass", "Pro 通行证");
}

function ActivePass(): ReactNode {
  const { license } = useLicense();
  if (!license) return null;
  const until = license.expiresAt ? new Date(license.expiresAt).toLocaleDateString() : null;
  return (
    <section className="pro-active" data-testid="pro-active">
      <span className="pro-badge">PRO</span>
      <div>
        <b>{planLabel(license.planCode)}</b>
        <span>
          {until ? tr(`Active through ${until}`, `有效期至 ${until}`) : tr("Active, no expiry", "长期有效")}
          {license.emailMasked ? ` · ${license.emailMasked}` : ""}
        </span>
      </div>
    </section>
  );
}

function LicenseBox(): ReactNode {
  const state = useLicense();
  const [key, setKey] = useState(state.license?.key ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (!key.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      const license = await activate(key);
      setMessage(license.active && license.tier === "pro"
        ? { ok: true, text: tr("Pro unlocked on this device.", "已在这台设备上解锁 Pro。") }
        : { ok: false, text: tr("This key isn't active.", "这个授权码未激活。") });
    } catch (err) {
      setMessage({ ok: false, text: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const lapsed = state.license && !state.pro;

  return (
    <section className="pro-license" data-testid="license-box">
      <div className="pro-license-head">
        <h2>{tr("Already have a license key?", "已有授权码？")}</h2>
        <p className="pro-note">{state.pro
          ? tr("Saved on this device. Use the same key on your other devices.", "已保存在这台设备上。其他设备用同一个授权码激活即可。")
          : tr("Paste the key from your email to unlock Pro on this device.", "粘贴邮件里的授权码，在这台设备上解锁 Pro。")}</p>
      </div>
      {lapsed ? <p className="pro-error" role="alert">{tr("Your saved pass is no longer active. Renew or enter a new key.", "已保存的通行证已失效，请续订或输入新的授权码。")}</p> : null}
      <form className="pro-license-row" onSubmit={(e) => void submit(e)}>
        <input type="text" spellCheck={false} autoCapitalize="characters" autoComplete="off" placeholder="PP-XXXX-XXXX-XXXX"
          aria-label={tr("License key", "授权码")} value={key} onChange={(e) => setKey(e.target.value)} data-testid="license-input" />
        <button type="submit" className="pro-btn" disabled={busy || !key.trim()} data-testid="license-activate">
          {busy ? tr("Checking…", "验证中…") : tr("Activate", "激活")}
        </button>
        {state.license ? (
          <button type="button" className="pro-btn is-ghost" data-testid="license-clear" onClick={() => { clearLicense(); setKey(""); setMessage(null); }}>
            {tr("Remove", "移除")}
          </button>
        ) : null}
      </form>
      {message ? <p className={message.ok ? "pro-ok" : "pro-error"} role="status">{message.text}</p> : null}
    </section>
  );
}
