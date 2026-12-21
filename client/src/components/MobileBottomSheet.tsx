import { useEffect, useRef, type ReactNode, type TouchEvent } from 'react';
import { X } from 'lucide-react';

export type SheetSnap = 'peek' | 'expanded';

interface MobileBottomSheetProps {
  isOpen: boolean;
  snap?: SheetSnap;
  expandable?: boolean;
  onSnapChange?: (next: SheetSnap) => void;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  closeLabel?: string;
  onHeightChange?: (height: number) => void;
  peekContent?: ReactNode;
  children: ReactNode;
}

const SWIPE_THRESHOLD_PX = 32;

export function MobileBottomSheet({
  isOpen,
  snap = 'expanded',
  expandable = false,
  onSnapChange,
  onClose,
  title,
  subtitle,
  closeLabel = 'Zamknij',
  onHeightChange,
  peekContent,
  children,
}: MobileBottomSheetProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const isPeek = expandable && snap === 'peek';

  useEffect(() => {
    if (!onHeightChange) return;
    if (!isOpen) {
      onHeightChange(0);
      return;
    }

    const el = sheetRef.current;
    if (!el) return;

    const report = () => {
      onHeightChange(Math.round(el.getBoundingClientRect().height));
    };

    report();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(report);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isOpen, isPeek, onHeightChange]);

  if (!isOpen) return null;

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || e.changedTouches.length === 0) return;

    const deltaY = e.changedTouches[0].clientY - start.y;
    const deltaX = Math.abs(e.changedTouches[0].clientX - start.x);

    if (Math.abs(deltaY) < SWIPE_THRESHOLD_PX || deltaX > Math.abs(deltaY)) {
      return;
    }

    suppressNextClickRef.current = true;
    window.setTimeout(() => {
      suppressNextClickRef.current = false;
    }, 150);

    if (deltaY < -SWIPE_THRESHOLD_PX) {
      if (expandable && snap === 'peek') {
        onSnapChange?.('expanded');
      }
    } else if (deltaY > SWIPE_THRESHOLD_PX) {
      if (expandable && snap === 'expanded') {
        onSnapChange?.('peek');
      } else {
        onClose();
      }
    }
  };

  const handleToggleSnapClick = () => {
    if (suppressNextClickRef.current || !expandable) return;
    onSnapChange?.(snap === 'peek' ? 'expanded' : 'peek');
  };

  const handleBackdropClick = () => {
    if (expandable && snap === 'expanded') {
      onSnapChange?.('peek');
    } else {
      onClose();
    }
  };

  return (
    <>
      {/* Przyciemnienie tła tylko gdy karta jest rozwinięta / modalna */}
      {!isPeek && (
        <button
          type="button"
          aria-label={expandable ? 'Zwiń kartę' : closeLabel}
          onClick={handleBackdropClick}
                className="pointer-events-auto touch-none md:hidden fixed inset-0 z-20 bg-slate-950/30 dark:bg-slate-950/55 backdrop-blur-[1px]"
        />
      )}

      <section
        ref={sheetRef}
            className={`pointer-events-auto md:hidden fixed inset-x-0 bottom-0 z-30 flex flex-col rounded-t-2xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 shadow-[0_-10px_30px_rgba(15,23,42,0.18)] dark:shadow-[0_-10px_30px_rgba(0,0,0,0.5)] text-slate-900 dark:text-slate-100 transition-[max-height] duration-200 ease-out ${
          isPeek ? 'max-h-[48vh]' : 'max-h-[82vh]'
        }`}
      >
        {/* Strefa uchwytu i nagłówka (obsługa gestu przeciągnięcia palcem) */}
        <div
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          className="relative shrink-0 touch-none select-none"
        >
          <div
            onClick={handleToggleSnapClick}
            className={`flex justify-center pt-2.5 pb-1.5 ${
              expandable ? 'cursor-pointer' : 'cursor-grab'
            }`}
          >
            <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
          </div>

          {(title || subtitle) && !isPeek && (
            <div
              onClick={handleToggleSnapClick}
              className={`px-4 pb-2.5 pr-12 border-b border-slate-200 dark:border-slate-800 ${
                expandable ? 'cursor-pointer' : ''
              }`}
            >
              {title && (
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {title}
                </h2>
              )}
              {subtitle && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {subtitle}
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label={closeLabel}
            title={closeLabel}
            className="absolute top-2.5 right-3 p-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-300 transition z-10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Treść */}
        {isPeek && peekContent ? (
          <div
         onTouchStart={handleTouchStart}
         onTouchEnd={handleTouchEnd}
         className="px-4 pb-4 pt-0.5 touch-none"
       >
         {peekContent}
       </div>
        ) : (
            <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y">{children}</div>
        )}
      </section>
    </>
  );
}
