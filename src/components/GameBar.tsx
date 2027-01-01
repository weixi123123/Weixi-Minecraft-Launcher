import { motion, AnimatePresence } from 'framer-motion';
import { ScrollText, Square, LoaderCircle } from 'lucide-react';
import { useApp } from '../app-context';

export function GameBar() {
  const { game, launchingId, setLogsOpen, stopGame, logs } = useApp();
  const preparing = Boolean(launchingId);
  const running = game.status === 'running';
  const show = preparing || running;
  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="game-bar"
          initial={{ opacity: 0, y: 24, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.96 }}
          transition={{ type: 'spring', stiffness: 400, damping: 32 }}
        >
          <span className={`game-bar__pulse ${running ? 'is-running' : ''}`}>
            {preparing && !running ? <LoaderCircle size={15} className="spin" /> : null}
          </span>
          <div className="game-bar__text">
            <strong>{running ? 'Minecraft 正在运行' : '正在准备启动…'}</strong>
            <span>{running ? (logs[logs.length - 1]?.text?.slice(0, 64) || game.message || '游戏窗口即将出现') : '请稍候，Weixi 正在处理运行环境'}</span>
          </div>
          <button type="button" className="game-bar__button" onClick={() => setLogsOpen(true)}>
            <ScrollText size={15} /> 日志
          </button>
          {running && (
            <button type="button" className="game-bar__button game-bar__button--danger" onClick={() => { void stopGame(); }} aria-label="结束游戏">
              <Square size={12} fill="currentColor" />
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
