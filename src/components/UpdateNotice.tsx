import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowUpCircle, ChevronRight } from 'lucide-react';
import { api } from '../api';
import { useApp } from '../app-context';
import type { UpdateState } from '../types';

/** Silent boot-time check. Only renders when GitHub reports a newer version. */
export function UpdateNotice() {
  const { setPage } = useApp();
  const [state, setState] = useState<UpdateState | null>(null);

  useEffect(() => {
    let alive = true;
    api.update.autoCheck().then((result) => { if (alive) setState(result); }).catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!state || state.status !== 'available') return null;
  return (
    <motion.button
      type="button"
      className="update-banner"
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -1 }}
      onClick={() => {
        setPage('settings');
        window.setTimeout(() => { document.getElementById('settings-updates')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 420);
      }}
    >
      <span className="update-banner__icon"><ArrowUpCircle size={18} /></span>
      <span className="update-banner__text"><strong>发现新版本 v{state.latest.version}</strong><small>Weixi Minecraft Launcher 可以更新了，点击查看更新内容</small></span>
      <span className="update-banner__action">查看更新 <ChevronRight size={15} /></span>
    </motion.button>
  );
}
