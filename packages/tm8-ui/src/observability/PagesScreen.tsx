/**
 * The pages of Observe as a screen: what a phone shows before a page is chosen, and where Back from any page leads.
 */
import type { ObservePage } from '../routes/types';
import { TroubleMark } from '../kit';
import { listedPages, pageOf, type ObserveAccess } from './page-list';
import { PageHead } from './panels/parts';
import type { ObserveReads } from './reads';
import { useTroubles } from './troubles';

export function PagesScreen({ reads, access, onOpen }: { reads: ObserveReads; access: ObserveAccess; onOpen(page: ObservePage): void }) {
  const troubles = useTroubles(reads);
  return (
    <>
      <PageHead title="Observe" asks="What your agents and the tm8 server are doing." />
      <nav aria-label="Pages of Observe">
        <ul className="ob-pages">
          {listedPages(access).map((page) => (
            <li key={page}>
              <button type="button" onClick={() => onOpen(page)}>
                <span className="ob-pages__name">{pageOf(page).title}</span>
                {troubles[page] ? <TroubleMark>{troubles[page]}</TroubleMark> : null}
                <span className="ob-pages__asks">{pageOf(page).asks}</span>
              </button>
            </li>
          ))}
        </ul>
      </nav>
      {/* It has no phone layout, so nothing here leads to it. */}
      <p className="ob-note">The graph needs a wide screen. On a computer it is in this same list.</p>
    </>
  );
}
