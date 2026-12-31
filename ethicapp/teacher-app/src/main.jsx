import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Font Awesome 6.6.0, a vendored copy in assets/fontawesome/ (#1621), for the
// app's icons: the core classes, solid icons (`fa`, `fa-solid`), regular icons
// (`fa-regular`, the hollow ones) and brand icons (`fa-brands`). Vite bundles
// the stylesheets and their fonts.
import './assets/fontawesome/css/fontawesome.min.css';
import './assets/fontawesome/css/solid.min.css';
import './assets/fontawesome/css/regular.min.css';
import './assets/fontawesome/css/brands.min.css';
import App from './App.jsx';
import './styles/teacher-app.scss';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);
