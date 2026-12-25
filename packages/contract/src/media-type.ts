/**
 * WHAT TYPE A FILE IS when nobody said so: one table, for every side.
 *
 * `tm8 file upload` names a new file's type with it. The download route and the
 * web app use it for files that were stored without a type, so that the type a
 * page goes by is the type the bytes arrive with.
 *
 * Not an operation, a schema or a catalog row: nothing here moves a pin.
 */
import { AGENT_READABLE_BARE_EXTENSIONS } from './agent-readable.js';

/**
 * Pictures, films, sound and PDF. These are the only types an ending can give
 * a file that is already stored, so nothing in this table may be able to run a
 * script: no SVG, no HTML, no XML.
 */
const SHOWN_BY_ENDING: ReadonlyMap<string, string> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'],
  ['webp', 'image/webp'],
  ['avif', 'image/avif'],
  ['bmp', 'image/bmp'],
  ['heic', 'image/heic'],
  ['heif', 'image/heif'],
  ['mp4', 'video/mp4'],
  ['m4v', 'video/mp4'],
  ['mov', 'video/quicktime'],
  ['webm', 'video/webm'],
  ['mkv', 'video/x-matroska'],
  ['mp3', 'audio/mpeg'],
  ['m4a', 'audio/mp4'],
  ['aac', 'audio/aac'],
  ['wav', 'audio/wav'],
  ['ogg', 'audio/ogg'],
  ['oga', 'audio/ogg'],
  ['opus', 'audio/ogg'],
  ['flac', 'audio/flac'],
  ['pdf', 'application/pdf'],
]);

const OFFICE = 'application/vnd.openxmlformats-officedocument.';

/** What else an upload is named by its ending. Never a reason to show a stored file. */
const NAMED_BY_ENDING: ReadonlyMap<string, string> = new Map([
  ['svg', 'image/svg+xml'],
  ['html', 'text/html'],
  ['htm', 'text/html'],
  ['md', 'text/markdown'],
  ['csv', 'text/csv'],
  ['json', 'application/json'],
  ['docx', `${OFFICE}wordprocessingml.document`],
  ['xlsx', `${OFFICE}spreadsheetml.sheet`],
  ['pptx', `${OFFICE}presentationml.presentation`],
  ['zip', 'application/zip'],
  ['gz', 'application/gzip'],
  ['tgz', 'application/gzip'],
]);

function endingOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).trim().toLowerCase() : '';
}

/** The type a NEW file gets from its name. Undefined: the name does not say. */
export function mediaTypeOfName(name: string): string | undefined {
  const ending = endingOf(name);
  return SHOWN_BY_ENDING.get(ending) ?? NAMED_BY_ENDING.get(ending)
    ?? (AGENT_READABLE_BARE_EXTENSIONS.includes(ending) ? 'text/plain' : undefined);
}

/** The types that only say "some bytes": what a file has when nobody named one. */
const UNKNOWN_TYPES: ReadonlySet<string> = new Set(['', 'application/octet-stream', 'binary/octet-stream']);

/**
 * The type a STORED file is sent and shown as. A type somebody named always
 * stands. An unknown one becomes a picture, a film, a sound or a PDF if the
 * name ends like one, and stays unknown otherwise.
 */
export function shownMediaType(storedType: string, name: string): string {
  if (!UNKNOWN_TYPES.has(storedType.split(';')[0]!.trim().toLowerCase())) return storedType;
  return SHOWN_BY_ENDING.get(endingOf(name)) ?? storedType;
}
