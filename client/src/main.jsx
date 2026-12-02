import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import TemplatesPage from "./TemplatesPage.jsx";
import LoanStagesPage from "./LoanStagesPage.jsx";
import KnowledgePage from "./KnowledgePage.jsx";
import SideNav from "./components/SideNav.jsx";
import "./styles.css";

/**
 * Pages outside the builder: "#/templates" the template designer, "#/stages" the loan stages ("#/stages/<id>" opens
 * one stage; "#/lifecycle", its old link, still works) and "#/knowledge" the knowledge tracker. Anything else is the
 * SSRS report builder.
 */
const PAGES = { "#/templates": "templates", "#/stages": "stages", "#/lifecycle": "stages", "#/knowledge": "knowledge" };
const pageOf = (hash) => PAGES[hash] || PAGES[hash.split("/").slice(0, 2).join("/")] || null;
const TITLES = {
  templates: "Templates · LoanMart Insights",
  stages: "Loan stages · LoanMart Insights",
  knowledge: "Knowledge · LoanMart Insights",
};

/** The builder stays mounted while another page shows, so a visit to the template designer doesn't lose work. */
function Root() {
  const [page, setPage] = useState(pageOf(location.hash));
  useEffect(() => {
    const onHash = () => {
      window.scrollTo(0, 0);
      setPage(pageOf(location.hash));
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => { document.title = TITLES[page] || "LoanMart Insights"; }, [page]);

  return (
    <div className="rb app-frame">
      <SideNav current={page || "build"} />
      <div className="app-page">
        {page === "templates" && <TemplatesPage />}
        {page === "stages" && <LoanStagesPage />}
        {page === "knowledge" && <KnowledgePage />}
        <div hidden={!!page}><App /></div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
