// Draft preview (admin/preview.html), shown only inside the CMS editor's
// frame. It renders the real public page components; the editor sends the
// draft with postMessage, and it is swapped into this page's own copy of the
// site's content arrays before rendering. Nothing is fetched or stored here,
// and nothing on the public website changes.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// The public site's global styles, inside this frame only.
import '../../index.css';
import '../../App.css';
import Preview from './Preview';

createRoot(document.getElementById('root')).render(<StrictMode><Preview /></StrictMode>);
