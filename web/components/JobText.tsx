const BULLET = /^\s*(?:[-*•])\s+(.*)$/;

/**
 * Renders a poster's plain text with light formatting: blank lines separate paragraphs, lines starting with
 * "-", "*" or "•" become bullet lists, and lines starting with "## " become sub-headings. Text is never
 * interpreted as HTML.
 */
export default function JobText({ text, className = "" }: { text: string; className?: string }) {
  const blocks: ({ kind: "p" | "h"; text: string } | { kind: "ul"; items: string[] })[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    const bullet = BULLET.exec(line);
    const last = blocks[blocks.length - 1];
    if (!line.trim()) {
      blocks.push({ kind: "p", text: "" });
    } else if (bullet) {
      if (last?.kind === "ul") last.items.push(bullet[1]);
      else blocks.push({ kind: "ul", items: [bullet[1]] });
    } else if (line.startsWith("## ")) {
      blocks.push({ kind: "h", text: line.slice(3) });
    } else if (last?.kind === "p" && last.text) {
      last.text += `\n${line}`;
    } else {
      blocks.push({ kind: "p", text: line });
    }
  }

  return (
    <div className={`flex flex-col gap-2.5 text-sm leading-relaxed text-slate-700 ${className}`}>
      {blocks.map((block, i) => {
        if (block.kind === "ul") {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5 marker:text-slate-400">
              {block.items.map((item, j) => (
                <li key={j}>{item}</li>
              ))}
            </ul>
          );
        }
        if (block.kind === "h") {
          return (
            <h4 key={i} className="mt-1 text-sm font-bold text-slate-900">
              {block.text}
            </h4>
          );
        }
        return block.text ? (
          <p key={i} className="whitespace-pre-line">
            {block.text}
          </p>
        ) : null;
      })}
    </div>
  );
}
