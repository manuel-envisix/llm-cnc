import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';

const workspaceUrl = new URL(window.location.href);
if (workspaceUrl.protocol === 'http:' && workspaceUrl.hostname === 'localhost') {
  // Keep the workspace and the Agent-Native iframe on the same loopback site.
  workspaceUrl.hostname = '127.0.0.1';
  window.location.replace(workspaceUrl);
} else {
  const root = document.getElementById('root');
  if (!root) throw new Error('#root element missing');

  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
