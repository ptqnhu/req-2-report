import { Fragment } from "react";

const BULLET = /^(\s*)[-•]\s+(.*)$/;

/**
 * Splits text into blocks: paragraphs (separated by blank lines) and bullet lists. A line starting with "- " is a
 * bullet; indent it 2 more spaces to nest it under the bullet above. Text without line breaks is one paragraph.
 */
function blocks(text) {
  const out = [];
  let para = null;
  let list = null;
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(BULLET);
    if (m) {
      para = null;
      if (!list) out.push((list = { type: "list", items: [] }));
      list.items.push({ depth: Math.floor(m[1].length / 2), text: m[2] });
    } else if (!line.trim()) {
      para = null;
      list = null;
    } else if (list && /^\s/.test(line)) {
      list.items[list.items.length - 1].text += ` ${line.trim()}`; // a wrapped bullet
    } else if (para) {
      para.text += ` ${line.trim()}`;
    } else {
      list = null;
      out.push((para = { type: "p", text: line.trim() }));
    }
  }
  return out;
}

/** Flat bullets with depths as a tree: [{ text, children }]. */
function tree(items) {
  const root = [];
  const stack = [{ depth: -1, children: root }];
  for (const it of items) {
    while (stack[stack.length - 1].depth >= it.depth) stack.pop();
    const node = { text: it.text, children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push({ depth: it.depth, children: node.children });
  }
  return root;
}

const List = ({ nodes }) => (
  <ul>
    {nodes.map((n, i) => (
      <li key={i}>{n.text}{n.children.length > 0 && <List nodes={n.children} />}</li>
    ))}
  </ul>
);

/** Text from the knowledge base, with its paragraphs and bullet lists kept. */
export default function RichText({ text, className = "" }) {
  return (
    <div className={`rich ${className}`.trim()}>
      {blocks(text).map((b, i) => (
        <Fragment key={i}>{b.type === "p" ? <p>{b.text}</p> : <List nodes={tree(b.items)} />}</Fragment>
      ))}
    </div>
  );
}
