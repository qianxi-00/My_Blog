/**
 * DevLog Motion Foundation 公共导出入口。
 *
 * 注意（首屏包体红线）：
 * - 严禁在此 barrel 静态导出 `./motionFeatures`（domMax）或 `./SortablePrimitives`（@dnd-kit/*）；
 *   domMax 由 MotionRoot 通过 dynamic import 按需加载，拖拽能力由需要的页面直接 import `./components/motion/SortablePrimitives`。
 */

export { MotionRoot, loadMotionFeatures } from './MotionRoot';
export type { MotionRootProps } from './MotionRoot';

export { LiquidGlassSurface } from './LiquidGlassSurface';
export type { LiquidGlassSurfaceProps } from './LiquidGlassSurface';

export { RollingNumber } from './RollingNumber';
export type { RollingNumberProps } from './RollingNumber';

export {
  AnimatedSwitch,
  StatefulButton,
  AnimatedCopyButton,
  AnimatedTabs,
  SpringCollapse,
  SpotlightCard,
  BorderBeam,
} from './AnimatedPrimitives';
export type {
  AnimatedSwitchProps,
  StatefulButtonStatus,
  StatefulButtonProps,
  AnimatedCopyButtonProps,
  AnimatedTabItem,
  AnimatedTabsProps,
  SpringCollapseProps,
  SpotlightCardProps,
  BorderBeamProps,
} from './AnimatedPrimitives';

export {
  SplitText,
  ShinyText,
  EditorialAuroraBackdrop,
} from './TextAndBackdrop';
export type {
  SplitTextProps,
  ShinyTextProps,
  EditorialAuroraBackdropProps,
} from './TextAndBackdrop';

export { MotionLevelButton, MotionLevelSegmented } from './MotionLevelButton';
export type {
  MotionLevelButtonProps,
  MotionLevelSegmentedProps,
} from './MotionLevelButton';

export {
  MotionProvider,
  useMotion,
  MOTION_LEVEL_STORAGE_KEY,
  detectChromiumDesktop,
  resolveEffectiveMotionLevel,
} from '../../contexts/MotionContext';
export type {
  MotionPreference,
  EffectiveMotionLevel,
  MotionContextValue,
} from '../../contexts/MotionContext';

export {
  EASE_EDITORIAL,
  EASE_SNAPPY,
  EASE_EXIT,
  EASE_CHART,
  evalEditorialEase,
  evalSnappyEase,
  evalExitEase,
  evalChartEase,
  SPRING_TABS,
  SPRING_PANEL,
  SPRING_BOUNCE,
  SPRING_CARD,
  smoothScrollToY,
  animateNumericValue,
} from '../../utils/motionTokens';
export type { EasingTuple, EasingEvaluator } from '../../utils/motionTokens';
