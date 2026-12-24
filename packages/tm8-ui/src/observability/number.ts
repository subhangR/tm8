/** Apart from the charts, so that a page which only writes a number does not load them. */
const GROUPED = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
/** "614,629", "7.1". Never a long tail of decimals. */
export const num = (v: number): string => GROUPED.format(Math.round(v * 100) / 100);
