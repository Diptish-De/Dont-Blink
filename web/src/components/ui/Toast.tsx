import { AnimatePresence, motion } from 'motion/react';
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

type ToastTone = 'info' | 'success' | 'warning' | 'error';
interface ToastItem {
  id: number;
  title: string;
  description?: string;
  tone: ToastTone;
}

const ToastContext = createContext<((t: Omit<ToastItem, 'id' | 'tone'> & { tone?: ToastTone; durationMs?: number }) => void) | null>(null);

const toneBar: Record<ToastTone, string> = {
  info: 'bg-fog-400',
  success: 'bg-mint-400',
  warning: 'bg-amber-400',
  error: 'bg-blood-500',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback(
    (t: Omit<ToastItem, 'id' | 'tone'> & { tone?: ToastTone; durationMs?: number }) => {
      const id = next.current++;
      setItems((xs) => [...xs.slice(-3), { id, title: t.title, description: t.description, tone: t.tone ?? 'info' }]);
      setTimeout(() => dismiss(id), t.durationMs ?? 4500);
    },
    [dismiss],
  );

  const value = useMemo(() => push, [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-atomic="false"
        className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex flex-col items-center gap-2 px-4 sm:items-end sm:pr-6"
      >
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 16, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.18 }}
              className="surface pointer-events-auto relative flex w-full max-w-sm overflow-hidden !rounded-xl shadow-2xl shadow-black/60"
              role={t.tone === 'error' ? 'alert' : 'status'}
            >
              <span className={`w-1 shrink-0 ${toneBar[t.tone]}`} />
              <div className="flex-1 px-4 py-3">
                <p className="text-sm font-semibold text-fog-50">{t.title}</p>
                {t.description && <p className="mt-0.5 text-sm text-fog-400">{t.description}</p>}
              </div>
              <button onClick={() => dismiss(t.id)} className="px-3 text-fog-500 hover:text-fog-50" aria-label="Dismiss notification">
                ×
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}
