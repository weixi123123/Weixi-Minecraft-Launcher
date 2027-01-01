import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, LoaderCircle, X } from 'lucide-react';
import { useApp } from '../app-context';

export function TaskDock() {
  const { tasks, dismissTask } = useApp();
  const visible = tasks.slice(0, 4);
  return (
    <div className="task-dock" aria-live="polite">
      <AnimatePresence initial={false}>
        {visible.map((task) => (
          <motion.div
            key={task.id}
            layout
            className={`task-card task-card--${task.status}`}
            initial={{ opacity: 0, y: 22, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, x: 40, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          >
            <div className="task-card__top">
              <span className={`task-card__icon task-card__icon--${task.status}`}>
                {task.status === 'running' && <LoaderCircle size={17} className="spin" />}
                {task.status === 'done' && <CheckCircle2 size={17} />}
                {task.status === 'error' && <AlertCircle size={17} />}
              </span>
              <div className="task-card__text">
                <strong>{task.title}</strong>
                <span>{task.subtitle || (task.status === 'running' ? '正在处理…' : task.status === 'done' ? '已完成' : '任务失败')}</span>
              </div>
              {task.status !== 'running' && (
                <button type="button" className="task-card__close" aria-label="关闭任务卡片" onClick={() => { void dismissTask(task.id); }}>
                  <X size={14} />
                </button>
              )}
              {task.status === 'running' && typeof task.progress === 'number' && (
                <em className="task-card__percent">{Math.round(task.progress)}%</em>
              )}
            </div>
            {task.status === 'running' && (
              <div className="task-card__track">
                {typeof task.progress === 'number' ? (
                  <motion.div
                    className="task-card__bar"
                    animate={{ width: `${Math.max(2, task.progress)}%` }}
                    transition={{ type: 'spring', stiffness: 140, damping: 26 }}
                  />
                ) : (
                  <div className="task-card__bar task-card__bar--indeterminate" />
                )}
              </div>
            )}
            {task.status === 'error' && (
              <p className="task-card__error">{task.error || task.subtitle}</p>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
      {tasks.length > 4 && <div className="task-dock__more">还有 {tasks.length - 4} 个任务</div>}
    </div>
  );
}
