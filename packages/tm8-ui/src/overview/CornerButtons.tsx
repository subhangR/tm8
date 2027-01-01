/** THE TWO BUTTONS IN THE TOP CORNER: Plugins, with a dot when one needs a hand, and the overview of all work. */
import { useStore } from 'zustand';
import { VectorIcon } from '../kit/VectorIcon';
import { appCardState } from '../mcp/app-card';
import { useMcpCatalog } from '../mcp/context';
import { overviewStore } from './store';
import './overview.css';

const PLUGINS_ART = ['M2.8 7h4.1v6.2H2.8z', 'M6.9 9.1H11v4.1H6.9z', 'M2.8 10.1h4.1', 'M9.6 2.8h3.6v3.6H9.6z'];
const WORK_ART = ['M2.4 4.4 3.8 5.8 6.4 2.8', 'M9 4.4h4.8', 'M4.3 13a1.9 1.9 0 1 0 0-3.8 1.9 1.9 0 0 0 0 3.8z', 'M9 11.1h4.8'];

export function CornerButtons() {
  const open = useStore(overviewStore, (s) => s.open);
  const plugins = useStore(overviewStore, (s) => s.plugins);
  const { catalog } = useMcpCatalog();
  const attention = (catalog?.servers ?? []).some((server) => ['warn', 'error'].includes(appCardState(server, false).tone));
  return (
    <div className="ov-corner" role="group" aria-label="Plugins and work">
      <button
        type="button" className="tws-icon-btn ov-corner__btn" title="Plugins" aria-haspopup="dialog" aria-expanded={plugins}
        aria-label={attention ? 'Plugins, one needs attention' : 'Plugins'} onClick={() => overviewStore.getState().setPlugins(true)}
      >
        <VectorIcon paths={PLUGINS_ART} size={17} />
        {attention ? <span className="ov-corner__dot" aria-hidden /> : null}
      </button>
      <button
        type="button" className="tws-icon-btn ov-corner__btn" title="Tasks  ⌥⌘." aria-label="Tasks" aria-keyshortcuts="Alt+Meta+."
        aria-pressed={open} data-testid="overview-toggle" onClick={() => overviewStore.getState().setOpen(!open)}
      >
        <VectorIcon paths={WORK_ART} size={17} />
      </button>
    </div>
  );
}
