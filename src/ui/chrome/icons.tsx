// Small line icons for the chrome, drawn for Nocturne (no icon set needed).
// They take the current text colour and a 24-unit grid.

interface IconProps {
  className?: string;
}

function Icon({ className, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function LockIcon({ open = false, ...props }: IconProps & { open?: boolean }) {
  return (
    <Icon {...props}>
      <rect x="5" y="10.5" width="14" height="10" rx="2.5" />
      <path
        d={open ? "M8.5 10.5V7.5a3.5 3.5 0 0 1 6.8-1.2" : "M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"}
      />
      <path d="M12 14.5v2.2" />
    </Icon>
  );
}

export function SyncIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M19.5 12a7.5 7.5 0 0 1-12.8 5.3" />
      <path d="M4.5 12a7.5 7.5 0 0 1 12.8-5.3" />
      <path d="M17.6 3.2v3.6h-3.6" />
      <path d="M6.4 20.8v-3.6h3.6" />
    </Icon>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </Icon>
  );
}

export function ChevronIcon({ direction, ...props }: IconProps & { direction: "left" | "right" }) {
  return (
    <Icon {...props}>
      <path d={direction === "left" ? "M15 4.5L7.5 12l7.5 7.5" : "M9 4.5l7.5 7.5L9 19.5"} />
    </Icon>
  );
}

export function PopOutIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <rect x="3.5" y="7.5" width="13" height="13" rx="2.5" />
      <path d="M11 4h9v9" />
      <path d="M20 4l-8.5 8.5" />
    </Icon>
  );
}

export function PinIcon(props: IconProps) {
  return (
    <Icon {...props}>
      <path d="M9 3.5h6l-1 6 3.5 3.5h-11L10 9.5z" />
      <path d="M12 13v7.5" />
    </Icon>
  );
}
