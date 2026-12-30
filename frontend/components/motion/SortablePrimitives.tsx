import React, { createContext, useContext, useMemo, useState } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  defaultDropAnimationSideEffects,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners,
  type DropAnimation,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
  type SortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical } from 'lucide-react';
import { useMotion } from '../../contexts/MotionContext';

/* ============================================================================
 * 1. 纯函数工具：稳定重排与持久化顺序还原（方便单元测试与 localStorage 同步）
 * ========================================================================== */

/**
 * 根据 activeId 与 overId 返回新的重排数组，不修改原数组。
 */
export function reorderByIds<T>(
  items: readonly T[],
  getId: (item: T) => string,
  activeId: string,
  overId: string,
): T[] {
  if (!activeId || !overId || activeId === overId) {
    return [...items];
  }
  const oldIndex = items.findIndex((item) => getId(item) === activeId);
  const newIndex = items.findIndex((item) => getId(item) === overId);
  if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) {
    return [...items];
  }
  return arrayMove([...items], oldIndex, newIndex);
}

/**
 * 按持久化 ID 顺序还原数组：
 * - 命中 orderIds 的项按持久化顺序排列（自动去重并忽略已失效的旧 ID）；
 * - 未出现在 orderIds 中的新增项保留原始相对顺序追加到末尾，绝不丢项。
 */
export function applyPersistedOrder<T>(
  items: readonly T[],
  getId: (item: T) => string,
  orderIds?: readonly string[] | null,
): T[] {
  if (!orderIds || orderIds.length === 0) {
    return [...items];
  }

  const rankMap = new Map<string, number>();
  orderIds.forEach((id) => {
    if (!rankMap.has(id)) {
      rankMap.set(id, rankMap.size);
    }
  });

  const ordered: Array<{ item: T; rank: number }> = [];
  const trailing: T[] = [];

  for (const item of items) {
    const rank = rankMap.get(getId(item));
    if (rank !== undefined) {
      ordered.push({ item, rank });
    } else {
      trailing.push(item);
    }
  }

  ordered.sort((a, b) => a.rank - b.rank);
  return [...ordered.map((entry) => entry.item), ...trailing];
}

/* ============================================================================
 * 2. 标准多端拖拽传感器（鼠标 8px 防误触 + 触控长按 180ms + 键盘无障碍）
 * ========================================================================== */

export function useStandardDndSensors() {
  return useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
}

/* ============================================================================
 * 3. SortableItem 与 DragHandleButton
 * ========================================================================== */

export interface SortableItemHandleMeta {
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  setActivatorNodeRef: (element: HTMLElement | null) => void;
  isDragging: boolean;
  disabled: boolean;
}

const SortableItemHandleContext = createContext<SortableItemHandleMeta | null>(null);

export interface SortableItemProps {
  id: string;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode | ((meta: SortableItemHandleMeta) => React.ReactNode);
}

export const SortableItem: React.FC<SortableItemProps> = ({
  id,
  disabled = false,
  className = '',
  children,
}) => {
  const { effectiveLevel } = useMotion();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition: effectiveLevel === 'off' ? undefined : transition,
  };

  const handleMeta = useMemo<SortableItemHandleMeta>(
    () => ({
      attributes,
      listeners,
      setActivatorNodeRef,
      isDragging,
      disabled,
    }),
    [attributes, listeners, setActivatorNodeRef, isDragging, disabled],
  );

  return (
    <SortableItemHandleContext.Provider value={handleMeta}>
      <div
        ref={setNodeRef}
        style={style}
        data-sortable-id={id}
        data-dragging={isDragging ? 'true' : 'false'}
        className={`${isDragging ? 'opacity-45 z-10' : ''} ${className}`.trim()}
      >
        {typeof children === 'function' ? children(handleMeta) : children}
      </div>
    </SortableItemHandleContext.Provider>
  );
};

export interface DragHandleButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  ariaLabel?: string;
  attributes?: DraggableAttributes;
  listeners?: DraggableSyntheticListeners;
  children?: React.ReactNode;
}

export const DragHandleButton: React.FC<DragHandleButtonProps> = ({
  ariaLabel = '拖拽调整顺序',
  attributes: explicitAttributes,
  listeners: explicitListeners,
  className = '',
  disabled: explicitDisabled,
  children,
  ...rest
}) => {
  const ctx = useContext(SortableItemHandleContext);
  const resolvedAttributes = explicitAttributes ?? ctx?.attributes;
  const resolvedListeners = explicitListeners ?? ctx?.listeners;
  const isDisabled = explicitDisabled ?? ctx?.disabled ?? false;

  return (
    <button
      ref={ctx?.setActivatorNodeRef}
      type="button"
      aria-label={ariaLabel}
      title={ariaLabel}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center rounded-md p-1 text-slate-400 hover:text-slate-700 dark:text-slate-500 dark:hover:text-slate-200 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 touch-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${
        isDisabled ? 'opacity-40 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
      } ${className}`.trim()}
      {...resolvedAttributes}
      {...resolvedListeners}
      {...rest}
    >
      {children ?? <GripVertical className="w-4 h-4" />}
    </button>
  );
};

/* ============================================================================
 * 4. SortableList & SortableGrid（含平滑 DragOverlay 悬浮投影与落位动画）
 * ========================================================================== */

const LIFT_DROP_ANIMATION: DropAnimation = {
  duration: 210,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: '0.4',
      },
    },
  }),
};

export interface SortableContainerProps<T> {
  items: readonly T[];
  getId: (item: T) => string;
  onReorder: (nextItems: T[], activeId: string, overId: string) => void;
  renderItem: (item: T, index: number, meta: SortableItemHandleMeta) => React.ReactNode;
  renderOverlay?: (item: T) => React.ReactNode;
  className?: string;
  itemClassName?: string;
  disabled?: boolean;
  strategy?: SortingStrategy;
}

function SortableContainerBase<T>({
  items,
  getId,
  onReorder,
  renderItem,
  renderOverlay,
  className = '',
  itemClassName = '',
  disabled = false,
  strategy,
}: SortableContainerProps<T> & { strategy: SortingStrategy }): React.ReactElement {
  const { effectiveLevel } = useMotion();
  const sensors = useStandardDndSensors();
  const [activeId, setActiveId] = useState<string | null>(null);

  const ids = useMemo(() => items.map((item) => getId(item)), [items, getId]);
  const activeItem = useMemo(
    () => (activeId ? items.find((item) => getId(item) === activeId) ?? null : null),
    [activeId, items, getId],
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(String(event.active.id));
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (!over) return;
    const fromId = String(active.id);
    const toId = String(over.id);
    if (fromId === toId) return;
    const next = reorderByIds(items, getId, fromId, toId);
    onReorder(next, fromId, toId);
  };

  const handleDragCancel = () => {
    setActiveId(null);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      <SortableContext items={ids} strategy={strategy} disabled={disabled}>
        <div className={className}>
          {items.map((item, index) => {
            const id = getId(item);
            return (
              <SortableItem key={id} id={id} disabled={disabled} className={itemClassName}>
                {(meta) => renderItem(item, index, meta)}
              </SortableItem>
            );
          })}
        </div>
      </SortableContext>
      <DragOverlay
        dropAnimation={effectiveLevel === 'off' ? null : LIFT_DROP_ANIMATION}
        adjustScale={false}
      >
        {activeItem ? (
          <div className="rounded-xl shadow-2xl shadow-slate-900/20 dark:shadow-black/60 ring-1 ring-primary-500/35 cursor-grabbing">
            {renderOverlay ? (
              renderOverlay(activeItem)
            ) : (
              <div className="px-3 py-2 rounded-xl bg-white/95 dark:bg-slate-900/95 text-xs font-medium text-slate-700 dark:text-slate-200">
                {getId(activeItem)}
              </div>
            )}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

export interface SortableListProps<T> extends SortableContainerProps<T> {
  orientation?: 'vertical' | 'horizontal';
}

export function SortableList<T>({
  orientation = 'vertical',
  strategy,
  ...rest
}: SortableListProps<T>): React.ReactElement {
  const resolvedStrategy =
    strategy ??
    (orientation === 'horizontal' ? horizontalListSortingStrategy : verticalListSortingStrategy);
  return <SortableContainerBase {...rest} strategy={resolvedStrategy} />;
}

export type SortableGridProps<T> = SortableContainerProps<T>;

export function SortableGrid<T>({
  strategy = rectSortingStrategy,
  ...rest
}: SortableGridProps<T>): React.ReactElement {
  return <SortableContainerBase {...rest} strategy={strategy} />;
}
