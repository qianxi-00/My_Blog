import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useMotion } from '../../contexts/MotionContext';

const LazyLiquidGlass = React.lazy(() => import('liquid-glass-react'));

interface GlassErrorBoundaryState {
  hasError: boolean;
}

class GlassErrorBoundary extends React.Component<
  { children: React.ReactNode },
  GlassErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): GlassErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(): void {
    // 光学滤镜运行异常时静默降级为 CSS 磨砂玻璃，不影响业务内容
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

export interface LiquidGlassSurfaceProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'children'> {
  children: React.ReactNode;
  innerClassName?: string;
  cornerRadius?: number;
  displacementScale?: number;
  blurAmount?: number;
  saturation?: number;
  aberrationIntensity?: number;
  elasticity?: number;
  overLight?: boolean;
  mode?: 'standard' | 'polar' | 'prominent' | 'shader';
  disabled?: boolean;
}

/**
 * 安全封装 liquid-glass-react：
 * - 将 LiquidGlass 拆出的 5 个定位兄弟节点完全隔离在 aria-hidden 绝对定位背景层内，
 *   业务 children 始终留在正常文档流（relative z-10），永不撑爆或破坏 flex/grid 高度。
 * - 仅在桌面 Chromium + full 动效档位 + 视口可见 + 有效尺寸时按需懒加载光学折射层；
 *   其余环境（Safari / Firefox / 移动端 / lite / off / jsdom）零开销降级为高质感 CSS 磨砂玻璃。
 */
export const LiquidGlassSurface: React.FC<LiquidGlassSurfaceProps> = ({
  children,
  className = '',
  innerClassName = 'relative z-10 w-full h-full',
  cornerRadius = 16,
  displacementScale = 36,
  blurAmount = 0.08,
  saturation = 135,
  aberrationIntensity = 1.2,
  elasticity = 0.06,
  overLight = false,
  mode = 'standard',
  disabled = false,
  style,
  ...rest
}) => {
  const { allowGlassRefraction } = useMotion();
  const outerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [isVisible, setIsVisible] = useState<boolean>(true);

  useEffect(() => {
    const el = outerRef.current;
    if (!el) return;

    const updateSize = (width: number, height: number) => {
      const nextW = Math.round(width);
      const nextH = Math.round(height);
      setSize((prev) =>
        prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH },
      );
    };

    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      updateSize(rect.width, rect.height);
    }

    if (typeof ResizeObserver === 'undefined') {
      return undefined;
    }

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const box = entry.borderBoxSize?.[0];
      if (box) {
        updateSize(box.inlineSize, box.blockSize);
      } else {
        updateSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = outerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return undefined;
    }

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setIsVisible(entry.isIntersecting);
        }
      },
      { rootMargin: '80px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const isOpticalActive =
    allowGlassRefraction &&
    isVisible &&
    size.width > 12 &&
    size.height > 12 &&
    !disabled;

  return (
    <div
      ref={outerRef}
      data-glass-mode={isOpticalActive ? 'optical' : 'fallback'}
      className={`relative overflow-hidden ${isOpticalActive ? 'liquid-glass-optical' : 'liquid-glass-fallback'} ${className}`.trim()}
      style={style}
      {...rest}
    >
      {isOpticalActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-0 overflow-hidden"
          style={{ borderRadius: 'inherit' }}
        >
          <GlassErrorBoundary>
            <Suspense fallback={null}>
              <LazyLiquidGlass
                mouseContainer={outerRef}
                padding="0px"
                cornerRadius={cornerRadius}
                displacementScale={displacementScale}
                blurAmount={blurAmount}
                saturation={saturation}
                aberrationIntensity={aberrationIntensity}
                elasticity={elasticity}
                overLight={overLight}
                mode={mode}
                style={{ position: 'absolute', top: '50%', left: '50%' }}
              >
                <div style={{ width: size.width, height: size.height }} />
              </LazyLiquidGlass>
            </Suspense>
          </GlassErrorBoundary>
        </div>
      )}
      <div className={innerClassName}>{children}</div>
    </div>
  );
};

export default LiquidGlassSurface;
