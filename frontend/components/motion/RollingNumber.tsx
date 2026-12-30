import React from 'react';
import NumberFlow, { type NumberFlowProps } from '@number-flow/react';
import { useMotion } from '../../contexts/MotionContext';

export interface RollingNumberProps {
  value: number;
  format?: Intl.NumberFormatOptions;
  prefix?: string;
  suffix?: string;
  className?: string;
  locales?: string;
  trend?: -1 | 0 | 1;
  animated?: boolean;
  'data-testid'?: string;
  'aria-label'?: string;
}

function canUseNumberFlowWebComponent(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  if (typeof customElements === 'undefined') {
    return false;
  }
  if (/jsdom|happy-dom/i.test(navigator.userAgent || '')) {
    return false;
  }
  return true;
}

function formatStaticNumber(
  value: number,
  locales?: string,
  format?: Intl.NumberFormatOptions,
): string {
  try {
    return new Intl.NumberFormat(locales, format).format(value);
  } catch {
    return String(value);
  }
}

interface NumberFlowErrorBoundaryProps {
  fallback: React.ReactNode;
  children: React.ReactNode;
}

interface NumberFlowErrorBoundaryState {
  hasError: boolean;
}

class NumberFlowErrorBoundary extends React.Component<
  NumberFlowErrorBoundaryProps,
  NumberFlowErrorBoundaryState
> {
  constructor(props: NumberFlowErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): NumberFlowErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // Web Component 运行异常时无缝退回静态数字文本
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return this.props.fallback;
    }
    return this.props.children;
  }
}

/**
 * 封装 @number-flow/react 的平滑滚动数字组件：
 * - 在 jsdom / SSR / 无 CustomElements 环境下直接输出标准文本 <span>，保证 Vitest 断言 100% 稳定；
 * - 在真实浏览器中使用 NumberFlow Web Component，自动联动全局 MotionContext.allowNumberFlow。
 */
export const RollingNumber: React.FC<RollingNumberProps> = ({
  value,
  format,
  prefix,
  suffix,
  className = '',
  locales,
  trend,
  animated,
  'data-testid': testId,
  'aria-label': ariaLabel,
}) => {
  const { allowNumberFlow } = useMotion();
  const safeValue = Number.isFinite(value) ? value : 0;
  const mergedClass = `tabular-nums ${className}`.trim();

  const staticNode = (
    <span className={mergedClass} data-testid={testId} aria-label={ariaLabel}>
      {prefix}
      {formatStaticNumber(safeValue, locales, format)}
      {suffix}
    </span>
  );

  if (!canUseNumberFlowWebComponent()) {
    return staticNode;
  }

  const shouldAnimate = animated ?? allowNumberFlow;

  return (
    <NumberFlowErrorBoundary fallback={staticNode}>
      <NumberFlow
        value={safeValue}
        format={format as NumberFlowProps['format']}
        prefix={prefix}
        suffix={suffix}
        locales={locales}
        trend={trend}
        animated={shouldAnimate}
        respectMotionPreference={false}
        className={mergedClass}
        data-testid={testId}
        aria-label={ariaLabel}
      />
    </NumberFlowErrorBoundary>
  );
};

export default RollingNumber;
