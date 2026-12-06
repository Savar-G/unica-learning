// A sheet whose pages are not cached waits for the book renderer, so the reviewer sees this line, not a blank tab.
export default function Loading() { return <p role="status" className="adm-empty">Drawing the sheet pages. This can take up to a minute...</p>; }
