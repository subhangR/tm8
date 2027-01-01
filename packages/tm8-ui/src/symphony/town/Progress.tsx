import type { Far } from './status';

export const Progress = ({ far }: { far: Far }) => <span className="dt-bar" role="img" aria-label={`${far.percent}% done`}><i style={{ width: `${far.percent}%` }} /></span>;
