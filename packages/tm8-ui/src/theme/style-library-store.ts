/**
 * WHETHER THE STYLE LIBRARY IS OPEN. A module store for the same reason the
 * editor has one (`StyleEditorHost`): the "Customize…" button sits inside the
 * account menu, which closes on any outside press, and the library is a
 * dialog outside it. The shell's host draws the dialog; the menu only asks.
 */
let open = false;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of [...listeners]) l();
}

export function openStyleLibrary(): void {
  if (open) return;
  open = true;
  emit();
}

export function closeStyleLibrary(): void {
  if (!open) return;
  open = false;
  emit();
}

export function subscribeStyleLibrary(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function styleLibraryOpen(): boolean {
  return open;
}
