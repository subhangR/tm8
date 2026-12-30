/**
 * THE WHOLE APP over an invented team, for the map's pictures and its layout
 * checks (`capture-entity-map.mjs`). The style imports are `main.tsx`'s, as in
 * `src/mobile-audit-entry.tsx`: a harness missing one photographs a page
 * production does not have.
 */
import { createRoot } from 'react-dom/client';
import '../src/styles/tokens.css';
import '../src/styles/canvas-extra.css';
import '../src/styles/app.css';
import '../src/kit/kit.css';
import '../src/shell/shell.css';
import '../src/panels/panels.css';
import '../src/terminal/terminal.css';
import '../src/shell/palette.css';
import '../src/graph/graph.css';
import '../src/servers/server.css';
import '../src/transfer/transfer.css';
import '../src/join/join.css';
import '../src/styles/native.css';
import { createMapSeam } from '../src/entity-map/map-seam.testkit';
import { installActiveStyle } from '../src/theme/style-store';
import { GateApp } from '../src/views/GateApp';

installActiveStyle();
void createMapSeam().then(({ seam, ids }) => {
  (window as unknown as { mapIds: typeof ids }).mapIds = ids;
  createRoot(document.getElementById('root')!).render(<GateApp seam={seam} />);
});
