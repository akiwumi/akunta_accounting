/* Line icons for the mobile shell. 24 px grid, drawn with currentColor. */

import type { ReactNode } from "react";

type IconProps = { size?: number };

const Svg = ({ size = 24, children }: IconProps & { children: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.7}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

export const HomeIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M3.5 10.5 12 4l8.5 6.5" />
    <path d="M5.5 9v10.5h13V9" />
    <path d="M10 19.5v-5h4v5" />
  </Svg>
);

export const ReceiptIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 3.5h12v17l-2.4-1.6-2.4 1.6-1.2-.8-1.2.8-2.4-1.6L6 20.5z" />
    <path d="M9 8h6M9 11.5h6M9 15h3.5" />
  </Svg>
);

export const CameraIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 8.5h3l1.6-2.5h6.8L17 8.5h3v10.5H4z" />
    <circle cx="12" cy="13.5" r="3.4" />
  </Svg>
);

export const InvoiceIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M14 3.5H6.5v17h11V7z" />
    <path d="M14 3.5V7h3.5" />
    <path d="M9 11h6M9 14.5h6M9 18h3" />
  </Svg>
);

export const MenuIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />
  </Svg>
);

export const CloseIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 6l12 12M18 6 6 18" />
  </Svg>
);

export const UploadIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 15.5V4.5M7.5 9 12 4.5 16.5 9" />
    <path d="M4.5 15v4.5h15V15" />
  </Svg>
);

/** The iOS share symbol: a box with an arrow leaving it upwards. */
export const ShareIcon = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 14V3.5M8.5 7 12 3.5 15.5 7" />
    <path d="M8 10H5.5v10.5h13V10H16" />
  </Svg>
);
