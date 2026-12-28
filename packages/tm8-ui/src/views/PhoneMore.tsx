/**
 * MORE, of an open entry on the phone. Where an entry takes connectors, they are a row of it and a sheet of their own: a
 * laptop has them as a button in the strip beside the entry, and here they stood over the text of every task and agent.
 */
import { useState } from 'react';
import { useMcpCatalog } from '../mcp/context';
import { McpEquipment } from '../mcp/McpEquipment';
import { EntityMore, MobileSheet, type EntityMoreProps } from '../mobile';

export function PhoneMore({ connectorsOf, ...more }: EntityMoreProps & {
  /** The entry, where its type takes connectors. */
  readonly connectorsOf: string | null;
}) {
  return connectorsOf ? <WithConnectors entityId={connectorsOf} {...more} /> : <EntityMore {...more} />;
}

function WithConnectors({ entityId, label, items }: EntityMoreProps & { readonly entityId: string }) {
  const { catalog } = useMcpCatalog(entityId);
  const [open, setOpen] = useState(false);
  const row = { id: 'connectors', label: 'Connectors', count: catalog?.attachedServerIds?.length ?? 0, onSelect: () => setOpen(true) };
  return (
    <>
      <EntityMore label={label} items={catalog?.canAttach ? [...items, row] : items} />
      {open ? (
        <MobileSheet title="Connectors" size="content" onDismiss={() => setOpen(false)} testId="entity-connectors-sheet">
          <McpEquipment targetId={entityId} />
        </MobileSheet>
      ) : null}
    </>
  );
}
