/**
 * The report builder's steps, in order. `next` is the label of the button that moves on; `previewBar` shows the
 * "sample rows" bar above the step once the query's columns are known.
 */
export const STEPS = {
  query: { next: "Read columns" },
  columns: { previewBar: true, next: "Design template" },
  template: { previewBar: true, next: "Add title & filters" },
  details: { previewBar: true, next: "Build report" },
  report: { previewBar: true, next: null },
};

export const FLOW = Object.keys(STEPS);
