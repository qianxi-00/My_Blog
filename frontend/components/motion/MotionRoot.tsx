import React from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { MotionProvider, useMotion } from '../../contexts/MotionContext';

/**
 * 动态按需加载 domMax 特性集，确保入口 chunk（App.tsx）不静态打入完整手势/布局引擎。
 */
export const loadMotionFeatures = () =>
  import('./motionFeatures').then((mod) => mod.default);

const MotionRuntimeBridge: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { effectiveLevel } = useMotion();

  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion={effectiveLevel === 'off' ? 'always' : 'user'}>
        {children}
      </MotionConfig>
    </LazyMotion>
  );
};

export interface MotionRootProps {
  children: React.ReactNode;
}

/**
 * 全站动效根节点：挂载 MotionProvider、strict LazyMotion（强制使用 m.*）与全局 reducedMotion 同步。
 */
export const MotionRoot: React.FC<MotionRootProps> = ({ children }) => {
  return (
    <MotionProvider>
      <MotionRuntimeBridge>{children}</MotionRuntimeBridge>
    </MotionProvider>
  );
};

export default MotionRoot;
