// Pro Study Pass: plans, checkout and license activation.
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { tr } from "../i18n";
import { BillingError, FALLBACK_PLANS, fetchPlans, startCheckout, type Plan, type PlanCode } from "./billing";
import { activate, clearLicense, FREE_SPOTS_PER_DAY, useLicense } from "./license";
import { LangSwitch } from "./LangSwitch";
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
    <div className="scr" data-testid="upgrade-screen">
      <header className="bar">
        <button type="button" className="bar-back" data-testid="upgrade-exit" onClick={onExit}>← {tr("Home", "首页")}</button>
        <span className="bar-title">{tr("Pro Study Pass", "Pro 学习通行证")}</span>
        <span className="bar-sp" />
        <LangSwitch />
      </header>
      <main className="pro">
        {checkoutSuccess && !state.pro ? (
          <section className="pro-banner" data-testid="checkout-success" role="status">
            <b>{tr("Thanks — your payment went through.", "支付成功，谢谢支持！")}</b>
            <span>{tr("Your Pro license key is on its way to your inbox. Paste it below to unlock Pro on this device.", "Pro 授权码已发送到你的邮箱，粘贴到下方即可在这台设备上解锁。")}</span>
          </section>
        ) : null}

        <section className="pro-hero">
          <span className="pro-eyebrow">{tr("GTO study trainer", "GTO 数学训练器")}</span>
          <h1>{state.pro ? tr("Pro is unlocked. Study without limits.", "Pro 已解锁，尽情练习。") : tr("Study every spot. No daily cap.", "每个局面都能练，不限次数。")}</h1>
          <p>{tr(
            "Every answer is game-theory math computed on your own device by a WebAssembly solver. No account, nothing uploaded.",
            "每个答案都是在你自己设备上由 WebAssembly 求解器算出的博弈论结果。无需注册，数据不上传。",
          )}</p>
        </section>

        {state.pro && state.license ? <ActivePass /> : (
          <>

            <form className="pro-buy" onSubmit={(e) => void checkout(e)} data-testid="checkout-form">
              <div className="pro-plans" role="radiogroup" aria-label={tr("Choose a pass", "选择通行证")}>
                {monthly ? (
                  <PlanCard plan={monthly} selected={selected === "pro_monthly"} onSelect={() => setSelected("pro_monthly")}
                    title={tr("Monthly", "月度")} unit={tr("/ month", "/ 月")} note={tr("Cancel anytime", "可随时取消")} />
                ) : null}
                {lifetime ? (
                  <PlanCard plan={lifetime} selected={selected === "pro_lifetime"} onSelect={() => setSelected("pro_lifetime")}
                    title={tr("Lifetime", "永久")} unit={tr("one time", "一次性")} note={tr("Pay once, keep Pro", "一次付费，永久使用")} tag={tr("Best value", "最划算")} />
                ) : null}
              </div>
              <label className="pro-field">
                <span>{tr("Email for your license key", "接收授权码的邮箱")}</span>
                <input id="pro-email" type="email" inputMode="email" autoComplete="email" required placeholder="you@example.com" value={email}
                  onChange={(e) => setEmail(e.target.value)} data-testid="checkout-email" />
              </label>
              <button type="submit" className="pro-cta" disabled={busy || billingEnabled === false} data-testid="checkout-submit">
                {busy ? tr("Opening secure checkout…", "正在打开安全支付…") : tr("Continue to secure checkout", "前往安全支付")}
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
            <TrustRow />
            <section className="pro-compare" aria-label={tr("Free vs Pro", "免费版与 Pro 对比")}>
              <div className="pro-tier">
                <h2>{tr("Free", "免费")}</h2>
                <ul>
                  <li>{tr("Daily GTO Challenge, always free", "每日 GTO 挑战，永久免费")}</li>
                  <li>{tr(`${FREE_SPOTS_PER_DAY} Spot Trainer spots a day`, `局面快练每天 ${FREE_SPOTS_PER_DAY} 题`)}</li>
                  <li>{tr("Practice table vs 5 AI styles", "与 5 种风格 AI 练习桌")}</li>
                  <li>{tr("Equity calculator", "胜率计算器")}</li>
                  <li>{tr("Your top leak", "最大的一个漏洞")}</li>
                </ul>
              </div>
              <div className="pro-tier is-pro">
                <h2>Pro</h2>
                <ul>
                  <li>{tr("Unlimited Spot Trainer drills", "局面快练不限题数")}</li>
                  <li>{tr("Full Leak Report breakdown", "完整漏洞报告")}</li>
                  <li>{tr("Mistake Notebook with spaced review", "错题本 + 间隔复习")}</li>
                  <li>{tr("Range & EV breakdown on every decision", "每个决策的范围与 EV 拆解")}</li>
                  <li>{tr("Everything in Free", "包含免费版全部功能")}</li>
                </ul>
              </div>
            </section>
            <ProPreview />
            <div className="pro-sticky">
              <span>{selectedPlan ? <><b>{price(selectedPlan)}</b> {selected === "pro_lifetime" ? tr("once", "一次性") : tr("/ month", "/ 月")}</> : null}</span>
              <button type="button" className="pro-cta" data-testid="sticky-cta" onClick={() => document.getElementById("pro-email")?.focus()}>
                {selected === "pro_lifetime" ? tr("Get Pro for life", "买永久 Pro") : tr("Get Pro monthly", "买月度 Pro")}
              </button>
            </div>
          </>
        )}

        <LicenseBox />
        <footer className="pro-fine">
          <a href="/privacy.html">{tr("Privacy", "隐私政策")}</a>
          {" · "}
          <a href="/terms.html">{tr("Terms", "服务条款")}</a>
          {" · "}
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

/** Pro 的「范围与 EV 拆解」长什么样：一张固定示例（BTN 开池范围 + 动作 EV），不是截图，所以随语言切换。 */
function ProPreview(): ReactNode {
  const ranks = "AKQJT98765432";
  // 示例开池频率：对角线以上同花、以下不同花；越靠左上越常开。
  const freq = (r: number, c: number): number => {
    const hi = Math.min(r, c);
    const lo = Math.max(r, c);
    const suited = c > r;
    const pair = r === c;
    const score = pair ? 13 - hi * 0.35 : (suited ? 10.5 : 8.6) - hi * 0.55 - (lo - hi) * (suited ? 0.42 : 0.62);
    return Math.max(0, Math.min(1, (score - 3.2) / 3));
  };
  return (
    <section className="pro-preview" aria-label={tr("Pro preview: Range & EV breakdown", "Pro 预览：范围与 EV 拆解")}>
      <div className="pro-preview-text">
        <span className="pro-eyebrow">{tr("Pro preview", "Pro 预览")}</span>
        <h2>{tr("See the whole range, not just your hand", "看整个范围，而不只是你这手")}</h2>
        <p>{tr("Every decision opens a 13×13 strategy grid and the EV of each action, so you learn why the solver mixes.", "每个决策都能展开 13×13 策略网格和每个动作的 EV，看懂求解器为什么混合。")}</p>
        <dl className="pro-preview-ev">
          <div><dt><i style={{ background: "var(--a-raise)" }} />{tr("Raise 2.5bb", "加注 2.5bb")}</dt><dd>+0.42bb</dd></div>
          <div><dt><i style={{ background: "var(--a-call)" }} />{tr("Call", "跟注")}</dt><dd>+0.31bb</dd></div>
          <div><dt><i style={{ background: "var(--a-fold)" }} />{tr("Fold", "弃牌")}</dt><dd>0.00bb</dd></div>
        </dl>
      </div>
      <div className="pro-grid" aria-hidden="true">
        {Array.from({ length: 169 }, (_, k) => {
          const r = Math.floor(k / 13);
          const c = k % 13;
          const f = freq(r, c);
          const label = r === c ? `${ranks[r]}${ranks[r]}` : r < c ? `${ranks[r]}${ranks[c]}s` : `${ranks[c]}${ranks[r]}o`;
          return <span key={k} style={{ ["--f" as string]: f.toFixed(2) }}>{label}</span>;
        })}
      </div>
    </section>
  );
}

function PlanCard({ plan, selected, onSelect, title, unit, note, tag }: {
  plan: Plan; selected: boolean; onSelect: () => void; title: string; unit: string; note: string; tag?: string;
}): ReactNode {
  return (
    <button type="button" role="radio" aria-checked={selected} className={`pro-plan${selected ? " is-on" : ""}`} onClick={onSelect} data-testid={`plan-${plan.code}`}>
      {tag ? <span className="pro-plan-tag">{tag}</span> : null}
      <span className="pro-plan-name">{title}</span>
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
      <h2>{tr("License key", "授权码")}</h2>
      <p className="pro-note">{state.pro
        ? tr("Saved on this device. Use the same key on your other devices.", "已保存在这台设备上。其他设备用同一个授权码激活即可。")
        : tr("Bought a pass? Paste the key from your email.", "已购买？粘贴邮件里的授权码。")}</p>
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
