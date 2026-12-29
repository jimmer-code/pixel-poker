// Authored line icons and brand mark for the club-felt UI. One stroke weight,
// 24px grid, currentColor, so brass accents and active states are set by CSS.
import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Svg({ size = 20, children, ...rest }: IconProps & { children: ReactNode }): ReactNode {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function BrandMark({ size = 30, ...rest }: IconProps): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" focusable="false" {...rest}>
      <rect x="1.5" y="1.5" width="29" height="29" rx="8" stroke="currentColor" strokeWidth="1.4" />
      <rect x="5" y="5" width="22" height="22" rx="5.5" stroke="currentColor" strokeWidth="0.9" opacity="0.38" />
      <path
        d="M16 7.4c-2.2 2.7-5.6 4.8-5.6 8 0 1.9 1.4 3.2 3.2 3.2.9 0 1.7-.3 2.1-.9-.2 1.7-.8 3.1-1.8 4.3h4.2c-1-1.2-1.6-2.6-1.8-4.3.4.6 1.2.9 2.1.9 1.8 0 3.2-1.3 3.2-3.2 0-3.2-3.4-5.3-5.6-8Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function IconArrowRight(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </Svg>
  );
}

export function IconArrowLeft(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </Svg>
  );
}

export function IconSettings(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M4 7h9M18 7h2M4 12h3M12 12h8M4 17h11M20 17h0" />
      <circle cx="15.5" cy="7" r="2.1" />
      <circle cx="9.5" cy="12" r="2.1" />
      <circle cx="17.5" cy="17" r="2.1" />
    </Svg>
  );
}

export function IconTable(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <ellipse cx="12" cy="12" rx="9" ry="5.5" />
      <ellipse cx="12" cy="12" rx="4.6" ry="2.5" opacity="0.55" />
      <path d="M12 4v-.5M12 20.5V20" />
    </Svg>
  );
}

export function IconTarget(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
    </Svg>
  );
}

export function IconReplay(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M4.5 9.5A8 8 0 1 1 4 14" />
      <path d="M4 5v4.5h4.5" />
      <path d="M12 8.5v4l2.6 1.5" />
    </Svg>
  );
}

export function IconNotebook(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M6 4.5h10.5a2 2 0 0 1 2 2V20H7.5A1.5 1.5 0 0 1 6 18.5v-14Z" />
      <path d="M6 18.5A1.5 1.5 0 0 1 7.5 17h11" />
      <path d="m9.3 10.2 1.7 1.7 3.4-3.5" />
    </Svg>
  );
}

export function IconBook(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M4 5.5c2.8-.7 5.4-.3 8 1.2 2.6-1.5 5.2-1.9 8-1.2v12.6c-2.8-.7-5.4-.3-8 1.2-2.6-1.5-5.2-1.9-8-1.2V5.5Z" />
      <path d="M12 6.7v12.6" />
    </Svg>
  );
}

export function IconPercent(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="m6 18 12-12" />
      <circle cx="7.5" cy="7.5" r="2.2" />
      <circle cx="16.5" cy="16.5" r="2.2" />
    </Svg>
  );
}

export function IconBolt(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M13 2.8 5.5 13.4h5.1L10.5 21l8-11h-5.4l-.1-7.2Z" />
    </Svg>
  );
}

export function IconCheck(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="m5 12.5 4.4 4.4L19 6.8" />
    </Svg>
  );
}

export function IconMinus(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M6 12h12" />
    </Svg>
  );
}

export function IconLock(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </Svg>
  );
}

export function IconClose(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Svg>
  );
}

export function IconShield(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M12 3.2 19 6v5.4c0 4.2-2.7 7.5-7 9.4-4.3-1.9-7-5.2-7-9.4V6l7-2.8Z" />
      <path d="m8.8 12 2.2 2.2 4.2-4.3" />
    </Svg>
  );
}

export function IconSun(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.5 1.5M17.1 17.1l1.5 1.5M18.6 5.4l-1.5 1.5M6.9 17.1l-1.5 1.5" />
    </Svg>
  );
}

export function IconMoon(props: IconProps): ReactNode {
  return (
    <Svg {...props}>
      <path d="M19.6 14.7A7.8 7.8 0 0 1 9.3 4.4a7.8 7.8 0 1 0 10.3 10.3Z" />
    </Svg>
  );
}
