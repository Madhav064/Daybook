import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource/instrument-serif';
import './styles.css';
import { App } from './App';
import { Widget } from './components/Widget';
import { repo } from './store';
import { startReminderLoop } from './notifications';
import { isWidget, startBridge } from './bridge';

if (isWidget) document.documentElement.classList.add('is-widget');

Promise.all([repo.init(), startBridge()]).then(() => {
  // Only the main window sends reminders, so they don't arrive twice.
  if (!isWidget) {
    startReminderLoop();
    void import('./sync').then((m) => m.startSyncLoop());
  }
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>{isWidget ? <Widget /> : <App />}</React.StrictMode>,
  );
});
