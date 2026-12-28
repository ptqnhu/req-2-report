import { Icon } from "./Icon.jsx";

/** Sent on window when someone asks for a new report; the builder (App) asks first if it holds work, then starts over. */
export const NEW_REPORT = "rb:new-report";

/**
 * "New report", at the top of the side menu under the app's card: starts a fresh SSRS report in the builder.
 * A solid pill with the plus at its right; with the menu minimized, a round button with only the plus.
 */
export default function NewReportButton({ mini = false }) {
  return (
    <button type="button" className="side-new" onClick={() => window.dispatchEvent(new Event(NEW_REPORT))}
      title={mini ? "New report" : undefined} aria-label={mini ? "New report" : undefined}>
      <span className="side-label">New report</span><Icon name="plus" size={18} />
    </button>
  );
}
