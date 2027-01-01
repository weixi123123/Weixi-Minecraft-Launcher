import { createRoot } from 'react-dom/client';
import '@fontsource-variable/manrope';
import './styles.css';
import App from './App';
import { AppProvider } from './app-context';

document.documentElement.dataset.accent = 'aqua';
document.documentElement.dataset.motion = 'on';

createRoot(document.getElementById('root') as HTMLElement).render(
  <AppProvider>
    <App />
  </AppProvider>,
);
