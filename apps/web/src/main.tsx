import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/palette.css';
import './styles/global.css';
import './ui/ui.css';
import './styles/luxe-system.css';
import { App } from './app/App';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
