import TopBar from "./TopBar.jsx";
import Greeting from "./Greeting.jsx";

/**
 * Sticky top bar (search and the signed-in person), then the greeting, then `children` straight under its question
 * (the AI box on the Query step).
 */
export default function StepRail({ children }) {
  return (
    <>
      <TopBar />

      <Greeting />

      {children && <div className="rb-ask">{children}</div>}
    </>
  );
}
