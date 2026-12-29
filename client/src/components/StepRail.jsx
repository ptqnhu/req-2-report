import TopBar from "./TopBar.jsx";
import Greeting from "./Greeting.jsx";

/**
 * The report builder's top: the sticky top bar, then the greeting (its question only with `ask`, the home page's
 * Query step), then `children` straight under it (the AI box on the Query step).
 */
export default function StepRail({ ask = false, children }) {
  return (
    <>
      <TopBar />

      <Greeting ask={ask} />

      {children && <div className="rb-ask">{children}</div>}
    </>
  );
}
