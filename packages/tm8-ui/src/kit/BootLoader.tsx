import type { ReactNode } from 'react';
import type { RibbonMotion } from './RibbonMark';
import { BrandMark } from './BrandMark';

/** Show the product while the workspace loads, before its panels are known. */
export function BootLoader({
  label = 'loading workspace',
  detail,
}: {
  label?: string;
  detail?: ReactNode;
  /** Kept for clients choosing a legacy loading animation. */
  motion?: RibbonMotion;
}) {
  return (
    <div className="kit-boot" role="status" aria-live="polite" data-testid="boot-loader">
      <div className="kit-boot__mark" aria-hidden="true"><BrandMark /></div>
      <span className="kit-boot__label">{label}</span>
      {detail ? <span className="kit-boot__detail">{detail}</span> : null}
    </div>
  );
}
