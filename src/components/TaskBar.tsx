import { useStore } from '../store';

/** Bandeau de l'analyse et des synchros : ce qui se passe, ce qu'il reste, et de quoi mettre en pause. Rien quand tout est à jour. */
export default function TaskBar() {
  const { task, library, analysis, server, demo, enrich, cancel } = useStore();

  if (task) {
    const pct = task.total ? Math.round((task.done / task.total) * 100) : null;
    const left = task.total ? task.total - task.done : 0;
    return (
      <div className="taskbar">
        <div className="task-label">
          <span className="spinner" aria-hidden />
          <span>
            {task.label}
            {left > 0 && `, encore ${left.toLocaleString('fr-FR')}`}
          </span>
        </div>
        <div className="progress" role="progressbar" aria-label={task.label} aria-valuenow={pct ?? undefined} aria-valuemin={0} aria-valuemax={100}>
          <div className={pct === null ? 'progress-fill indeterminate' : 'progress-fill'} style={pct === null ? undefined : { width: `${pct}%` }} />
        </div>
        <button className="ghost small" onClick={cancel}>
          {task.kind === 'enrich' ? 'Mettre en pause' : 'Arrêter'}
        </button>
      </div>
    );
  }

  const left = analysis.tracks + analysis.artists;
  if (!library || server || demo || !left || (!analysis.paused && !analysis.failed)) return null;
  const what = [
    analysis.tracks && `${analysis.tracks.toLocaleString('fr-FR')} titre${analysis.tracks > 1 ? 's' : ''}`,
    analysis.artists && `${analysis.artists.toLocaleString('fr-FR')} artiste${analysis.artists > 1 ? 's' : ''}`,
  ].filter(Boolean);
  return (
    <div className="taskbar">
      <span className="task-label">
        {analysis.paused ? 'Analyse en pause' : `Analyse interrompue (${analysis.failed})`}, encore {what.join(' et ')}
      </span>
      <button className="ghost small" onClick={enrich}>
        Reprendre
      </button>
    </div>
  );
}
