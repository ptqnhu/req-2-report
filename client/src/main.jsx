// Stylesheets first, so a page's own stylesheet (imported by the page) loads after them
import "./styles/index.css";
import "./themes/base.css";
import "./themes/coast.css";
import "./themes/cosmos.css";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import TemplatesPage from "./TemplatesPage.jsx";
import KnowledgePage from "./KnowledgePage.jsx";
import CoveragePage from "./CoveragePage.jsx";
import ReportPage from "./ReportPage.jsx";
import SideNav from "./components/SideNav.jsx";
import { applyTheme, loadTheme } from "./theme.js";

applyTheme(loadTheme());

/**
 * Pages outside the builder: "#/templates" the template designer, "#/knowledge" the business terms ("#/knowledge/<id>"
 * opens one item), "#/coverage" how complete the knowledge base is and "#/reports/<id>" one golden query or SSRS
 * sample, to edit. Anything else is the SSRS report builder.
 */
const PAGES = { "#/templates": "templates", "#/knowledge": "knowledge", "#/coverage": "coverage", "#/reports": "report" };
const pageOf = (hash) => PAGES[hash] || PAGES[hash.split("/").slice(0, 2).join("/")] || null;
const TITLES = {
  templates: "Templates · LoanMart Insights",
  knowledge: "Business Terms · LoanMart Insights",
  coverage: "Coverage · LoanMart Insights",
  report: "Report · LoanMart Insights",
};

/** The builder stays mounted while another page shows, so a visit to the template designer doesn't lose work. */
function Root() {
  const [page, setPage] = useState(pageOf(location.hash));
  const pageRef = useRef(page);
  // "New report" mounts a fresh builder (a new key) and shows it
  const [run, setRun] = useState(0);
  const newReport = useCallback(() => {
    setRun((r) => r + 1);
    if (pageOf(location.hash)) location.hash = "#/build";
    else window.scrollTo(0, 0);
  }, []);
  pageRef.current = page;
  useEffect(() => {
    let latest = null; // the page change under way
    const show = () => {
      window.scrollTo(0, 0);
      flushSync(() => setPage(pageOf(location.hash)));
    };
    // Fade the old page out and the new one in, where the browser can; otherwise swap straight away
    const onHash = () => {
      const next = pageOf(location.hash);
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!document.startViewTransition || reduce || next === pageRef.current) show();
      else {
        // Marked only while the page changes: the transition's name on .app-page stops the top bar's blur (styles/base.css)
        const root = document.documentElement;
        root.classList.add("page-moving");
        const move = latest = document.startViewTransition(show);
        const done = () => { if (latest === move) root.classList.remove("page-moving"); };
        move.finished.then(done, done);
      }
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { document.title = TITLES[page] || "LoanMart Insights"; }, [page]);

  return (
    <div className="rb app-frame">
      <SideNav current={page === "report" ? "coverage" : page || "build"} />
      <div className="app-page">
        {page === "templates" && <TemplatesPage />}
        {page === "knowledge" && <KnowledgePage />}
        {page === "coverage" && <CoveragePage />}
        {page === "report" && <ReportPage key={location.hash} />}
        <div hidden={!!page}><App key={run} onNew={newReport} /></div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
