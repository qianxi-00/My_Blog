import React from 'react';
import {
  FALLBACK_PET_SRC,
  PET_THEMES,
  PET_VARIANTS,
  PetTheme,
  PetThemeId,
  PetVariant,
  getSafeSrc,
} from './petConfig';

export interface PetSkinMenuProps {
  layout: 'mobile-inline' | 'desktop-top' | 'desktop-bottom';
  menuRef?: React.RefObject<HTMLDivElement | null>;
  currentTheme: PetTheme;
  petThemeId: PetThemeId;
  currentVariantId: string;
  failedImages: React.MutableRefObject<Set<string>>;
  onImageError: () => void;
  onSelectTheme: (themeId: PetThemeId) => void;
  onSelectVariant: (variant: PetVariant) => void;
}

/**
 * 桌宠皮肤与风格选择器（仅在用户主动打开时挂载，所有皮肤缩略图均按需懒加载轻量 poster.webp，绝不预载 MB 级精灵图）。
 */
export const PetSkinMenu: React.FC<PetSkinMenuProps> = ({
  layout,
  menuRef,
  currentTheme,
  petThemeId,
  currentVariantId,
  failedImages,
  onImageError,
  onSelectTheme,
  onSelectVariant,
}) => {
  const isMobileInline = layout === 'mobile-inline';
  const containerClass = isMobileInline
    ? `px-3.5 py-2.5 shrink-0 ${currentTheme.panelBorder}`
    : layout === 'desktop-top'
      ? `absolute top-[86px] right-3 z-30 w-52 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-2`
      : `absolute bottom-full left-0 mb-3 z-20 w-52 rounded-xl ${currentTheme.panelBorder} ${currentTheme.panelBg} ${currentTheme.panelShadow} p-2`;

  return (
    <div ref={menuRef} className={containerClass}>
      <div
        className={`text-xs text-slate-500 dark:text-slate-300 ${
          isMobileInline ? 'mb-2' : 'px-2 py-1'
        }`}
      >
        风格与变装
      </div>
      <div className="grid grid-cols-2 gap-2 mb-2">
        {(Object.values(PET_THEMES) as PetTheme[]).map((theme) => (
          <button
            key={theme.id}
            type="button"
            onClick={() => onSelectTheme(theme.id)}
            className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1 text-xs transition-colors ${
              petThemeId === theme.id
                ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'
            }`}
          >
            <span className={theme.accent}>●</span>
            <span className="text-slate-700 dark:text-slate-200">{theme.label}</span>
          </button>
        ))}
      </div>
      <div className={isMobileInline ? 'grid grid-cols-4 gap-1.5' : 'grid grid-cols-2 gap-2'}>
        {PET_VARIANTS.map((variant) => (
          <button
            key={variant.id}
            type="button"
            onClick={() => onSelectVariant(variant)}
            className={`flex flex-col items-center gap-1 rounded-lg border transition-colors min-w-0 ${
              isMobileInline ? 'px-1.5 py-1.5' : 'px-2 py-2'
            } text-xs ${
              variant.id === currentVariantId
                ? 'border-rose-300 bg-rose-50/70 dark:bg-slate-700/70'
                : 'border-slate-200/70 dark:border-slate-600/60 hover:border-rose-200'
            }`}
          >
            <img
              src={getSafeSrc(variant.src, failedImages.current, FALLBACK_PET_SRC)}
              alt={variant.label}
              loading="lazy"
              decoding="async"
              className={isMobileInline ? 'w-7 h-7 object-contain' : 'w-8 h-8 object-contain'}
              onError={() => {
                if (!failedImages.current.has(variant.src)) {
                  failedImages.current.add(variant.src);
                  onImageError();
                }
              }}
            />
            <span
              className={`text-slate-700 dark:text-slate-200 ${
                isMobileInline ? 'truncate max-w-full' : ''
              }`}
            >
              {variant.label}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};
