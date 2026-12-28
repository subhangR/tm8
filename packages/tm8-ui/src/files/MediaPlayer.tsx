/**
 * A film or a sound in the browser's own player, for the page of an entry: the
 * attachment lightbox and a file's own page.
 *
 * Mount it only for a file a person has opened. It never starts by itself, but
 * Firefox and WebKit fetch a whole film for `preload="metadata"` alone, so a
 * list of files must not hold one player per row.
 */
export function MediaPlayer({ kind, href, name, className, onFail }: {
  kind: 'video' | 'audio';
  href: string;
  name: string;
  className?: string;
  /** The browser cannot play it; the caller says so and offers the download. */
  onFail: () => void;
}) {
  const shared = { className, controls: true, preload: 'metadata', 'aria-label': name, onError: onFail } as const;
  if (kind === 'audio') return <audio {...shared} src={href} />;
  return (
    <video
      {...shared}
      playsInline
      // The start time makes iPhones draw the first picture instead of an empty box.
      src={`${href}#t=0.001`}
      // A film whose picture the browser cannot decode, often one from an iPhone,
      // raises no error: it loads as sound under an empty box.
      onLoadedData={(event) => { if (event.currentTarget.videoWidth === 0) onFail(); }}
    />
  );
}
