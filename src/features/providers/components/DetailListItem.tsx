import type { ReactNode } from 'react';

interface DetailListItemProps {
  label: string;
  icon: ReactNode;
  onClick?: () => void;
  isSelected?: boolean;
  /** Inline after the label (screen-reader text, shield). */
  labelSuffix?: ReactNode;
  /** At the end edge of the row (logical, so it follows RTL). Rows with `trailing` must not be clickable. */
  trailing?: ReactNode;
}

export function DetailListItem({
  label,
  icon,
  onClick,
  isSelected,
  labelSuffix,
  trailing,
}: DetailListItemProps) {
  const Component = onClick ? 'button' : 'div';
  const className = `flex w-full items-center gap-3 rounded-xl p-2${onClick ? ' cursor-pointer' : ''}`;
  return (
    <Component
      className={className}
      data-amenity-row=""
      type={Component === 'button' ? 'button' : undefined}
      onClick={onClick}
    >
      <span
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${isSelected ? 'bg-primary text-white' : 'bg-[#E3F2EF] text-primary'}`}
      >
        {icon}
      </span>
      <span className="min-w-0 break-words text-base font-semibold text-content-heading">
        {label}
      </span>
      {labelSuffix}
      {trailing && <span className="ms-auto flex shrink-0 items-center gap-2">{trailing}</span>}
    </Component>
  );
}
