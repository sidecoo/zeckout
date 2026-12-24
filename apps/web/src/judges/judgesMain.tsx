import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../styles/global.css';
import '../styles/widget.css';
import { JudgesPage } from './JudgesPage.js';

const rootEl = document.getElementById('judges-root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <JudgesPage />
    </StrictMode>,
  );
}
