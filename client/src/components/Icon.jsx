/** Small line icons (24×24, drawn with strokes). */
const ICONS = {
  database: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  file: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 13h6M9 17h4",
  home: "M4 10.5 12 4l8 6.5V20h-5.5v-6h-5v6H4v-9.5Z",
  columns: "M4 5h16v14H4zM10 5v14M16 5v14",
  book: "M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2V5Zm0 15a2 2 0 0 0 2 2h13v-4M8 7h7M8 11h5",
  layers: "M12 3l9 5-9 5-9-5 9-5Zm-9 9l9 5 9-5M3 16l9 5 9-5",
  arrow: "M5 12h14M13 6l6 6-6 6",
  check: "M5 12.5l4.5 4.5L19 7.5",
  copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4",
  spark: "M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16Z",
  chevron: "M15 6l-6 6 6 6",
  down: "M6 9l6 6 6-6",
  target: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z",
  maximize: "M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7",
  minimize: "M20 10h-6V4M4 14h6v6M14 10l7-7M10 14l-7 7",
  planet: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM7.6 14c-3.1 1.7-4.9 3.4-4.4 4.3.7 1.2 5.3-.2 10.2-3.1 4.9-2.8 8.4-6.1 7.7-7.3-.5-.9-2.8-.6-5.7.6",
  coast: "M6 13a6 6 0 0 1 12 0M8.9 5.6l-.8-1.8M15.1 5.6l.8-1.8M4.6 9.9l-1.8-.8M19.4 9.9l1.8-.8M2 19.5C2.6 17.6 3.8 16 5 16S7.3 18.5 8.5 18.5 10.8 16 12 16 14.3 18.5 15.5 18.5 17.8 16 19 16 21.4 17.6 22 19.5",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  list: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
};
export const Icon = ({ name, size = 16 }) => (
  <svg className="lp-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={ICONS[name]} />
  </svg>
);
