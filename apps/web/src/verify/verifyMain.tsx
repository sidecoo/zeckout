import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles/tokens.css';
import '../styles/global.css';
import '../styles/widget.css';
import { VerifyPage } from './VerifyPage.js';

const rootEl = document.getElementById('verify-root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <VerifyPage />
    </StrictMode>,
  );
}
