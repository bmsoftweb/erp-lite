import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './app/globals.css';
import './app/lite.css';
import { ThemeProvider } from '@/context/ThemeContext';
import { App } from './App';
import { Dica } from './components/Dica';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <App />
        <Dica />
      </ThemeProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
