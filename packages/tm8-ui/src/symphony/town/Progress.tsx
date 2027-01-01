import { percent, type Far } from './model';

export const Progress = ({ far }: { far: Far }) => <span className="dt-bar" role="img" aria-label={`${percent(far)}% done`}><i style={{ width: `${percent(far)}%` }} /></span>;
