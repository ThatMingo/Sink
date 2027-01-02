import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles/fonts.css';
import './styles/global.css';
import './styles/over-text.css';
import './styles/pictures.css';
import './styles/title-strip.css';
import './styles/soft-edges.css';
import './styles/column-edge.css';
import { App } from './App';
import { AppErrorScreen } from './components/AppErrorScreen';
import { followScrollbarWidth } from './lib/scrollbar-width';
import { installWebLinkHandler } from './lib/web-links';

installWebLinkHandler();
followScrollbarWidth();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <AppErrorScreen>
      <App />
    </AppErrorScreen>
  </StrictMode>,
);
