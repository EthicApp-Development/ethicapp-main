import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The AngularJS app's Font Awesome (ethicapp/frontend/assets/fontawesome),
// for the shell's icons: the core classes, solid icons (`fa`, `fa-solid`),
// regular icons (`fa-regular`, the hollow ones the AngularJS app also loads)
// and brand icons (`fa-brands`). Vite bundles the stylesheets and their fonts.
import '@ethicapp/teacher-fontawesome/css/fontawesome.min.css';
import '@ethicapp/teacher-fontawesome/css/solid.min.css';
import '@ethicapp/teacher-fontawesome/css/regular.min.css';
import '@ethicapp/teacher-fontawesome/css/brands.min.css';
import App from './App.jsx';
import './styles/teacher-app.scss';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
