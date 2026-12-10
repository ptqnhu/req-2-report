import { Icon } from "./Icon.jsx";

/** Sent on window when someone asks for a new report; the builder (App) asks first if it holds work, then starts over. */
export const NEW_REPORT = "rb:new-report";

/** "New report", in the top right corner of every page, right of the search: starts a fresh SSRS report in the builder. */
export default function NewReportButton() {
  return (
    <button type="button" className="btn btn-primary page-cta" onClick={() => window.dispatchEvent(new Event(NEW_REPORT))}>
      <Icon name="plus" size={16} />New report
    </button>
  );
}
