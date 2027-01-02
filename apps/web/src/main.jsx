import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { LegalPage, legalDocFor } from './components/LegalPage.jsx';
import { ConfirmProvider } from './components/ui/ConfirmDialog.jsx';
import '@fontsource-variable/inter/wght.css';
import './styles/index.css';
import { listenForChips } from './utils/chipTouch.js';
import { listenForPresses } from './utils/pressHaptics.js';

listenForPresses();
listenForChips();

const legalDoc = legalDocFor(window.location.pathname);

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    {legalDoc ? <LegalPage doc={legalDoc} /> : (
      <ConfirmProvider>
        <App />
      </ConfirmProvider>
    )}
  </React.StrictMode>
);
