import { useRef } from "react";
import SqlCode from "./SqlCode.jsx";

/**
 * A SQL text box with SSMS-style colours. A textarea can't colour its own text, so the coloured copy sits in a layer
 * behind it: the textarea's text is transparent (only the caret and selection show) and the layer scrolls with it.
 * Both share the .ta.code box, so every character lines up.
 *
 * `fit` shows the whole query: long lines wrap, and the coloured layer sets the height with the textarea laid over it,
 * so the box is always as tall as the query and nothing scrolls inside it.
 */
export default function SqlEditor({ value, onChange, onKeyDown, rows = 14, placeholder, id, readOnly = false, fit = false }) {
  const layer = useRef(null);
  const sync = (e) => {
    if (!layer.current) return;
    layer.current.scrollTop = e.target.scrollTop;
    layer.current.scrollLeft = e.target.scrollLeft;
  };
  return (
    <div className={fit ? "sql-editor sql-fit" : "sql-editor"}>
      {/* The extra line keeps the layer as tall as the textarea when the query ends in a new line */}
      <pre className="ta code sql-layer" ref={layer} aria-hidden="true"><SqlCode sql={value} />{"\n "}</pre>
      <textarea id={id} className="ta code sql-input" rows={rows} spellCheck={false} wrap={fit ? "soft" : "off"}
        value={value} onChange={onChange} onKeyDown={onKeyDown} onScroll={sync} placeholder={placeholder} readOnly={readOnly} />
    </div>
  );
}
