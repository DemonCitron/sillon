import { useRef, useState } from 'react';
import { isAbort } from '../lib/http';
import { useStore } from '../store';

// ---------- Tâche locale annulable avec progression ----------

export function useJob() {
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  const { report } = useStore();
  const start = async (fn: (signal: AbortSignal, onProgress: (label: string, done: number, total: number) => void) => Promise<void>) => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setProgress({ label: 'Démarrage…', done: 0, total: 0 });
    try {
      await fn(c.signal, (label, done, total) => setProgress({ label, done, total }));
    } catch (e) {
      if (!isAbort(e)) report(e);
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        setProgress(null);
      }
    }
  };
  const cancel = () => {
    ctrl.current?.abort();
    ctrl.current = null;
    setProgress(null);
  };
  return { progress, start, cancel, running: progress !== null };
}

export function JobProgress({ job }: { job: ReturnType<typeof useJob> }) {
  if (!job.progress) return null;
  const { label, done, total } = job.progress;
  return (
    <div className="inline-progress">
      <span className="spinner" aria-hidden />
      <span>
        {label}
        {total ? ` — ${done}/${total}` : ''}
      </span>
      <div className="progress">
        <div className="progress-fill" style={{ width: total ? `${(done / total) * 100}%` : '10%' }} />
      </div>
      <button className="ghost small" onClick={job.cancel}>
        Arrêter
      </button>
    </div>
  );
}
