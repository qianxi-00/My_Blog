/**
 * 零字节依赖原生 GPU View Transitions 渐进增强工具：
 * - 浏览器支持 `document.startViewTransition` 且用户未开启 `prefers-reduced-motion` 时，
 *   调用原生合成器过渡实现 60fps 硬件级丝滑切换；
 * - 其余环境（旧浏览器 / 减少动态偏好 / SSR / 测试环境）自动降级直调，零抛错。
 */

interface ViewTransitionLike {
  finished?: Promise<unknown>;
  ready?: Promise<unknown>;
  updateCallbackDone?: Promise<unknown>;
  skipTransition?: () => void;
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => ViewTransitionLike;
};

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export function supportsViewTransitions(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return typeof (document as ViewTransitionDocument).startViewTransition === 'function';
}

export async function withViewTransition(
  update: () => void | Promise<void>,
): Promise<boolean> {
  if (typeof document === 'undefined' || prefersReducedMotion() || !supportsViewTransitions()) {
    await update();
    return false;
  }

  const doc = document as ViewTransitionDocument;
  let invoked = false;

  try {
    const transition = doc.startViewTransition!(() => {
      invoked = true;
      return update();
    });
    if (transition && typeof transition.finished?.then === 'function') {
      await transition.finished.catch(() => {
        // 忽略快速连击触发的过渡取消（AbortError）
      });
    } else if (transition && typeof transition.updateCallbackDone?.then === 'function') {
      await transition.updateCallbackDone.catch(() => {});
    }
    return true;
  } catch {
    if (!invoked) {
      await update();
    }
    return false;
  }
}
