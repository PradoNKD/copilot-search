function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[character];
  });
}

function renderInline(markdown) {
  // Código e links viram marcadores para que negrito e itálico não alterem o conteúdo deles.
  const tokens = [];
  const protect = (html) => `\u0000${tokens.push(html) - 1}\u0000`;

  let html = escapeHtml(markdown.replaceAll("\u0000", ""));
  html = html.replace(/`([^`]+)`/g, (_match, code) => protect(`<code>${code}</code>`));
  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_match, label, escapedUrl) => {
      try {
        const url = new URL(escapedUrl.replaceAll("&amp;", "&"));
        const openTag = protect(
          `<a href="${escapeHtml(url.href)}" rel="noreferrer noopener" target="_blank">`,
        );
        return `${openTag}${label}</a>`;
      } catch {
        return label;
      }
    },
  );
  html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");
  return html.replace(/\u0000(\d+)\u0000/g, (_match, index) => tokens[Number(index)]);
}

function renderTextBlock(text) {
  const lines = text.split(/\r?\n/);
  const html = [];
  let paragraph = [];
  let listType = null;

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      html.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const line of lines) {
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    const listItem = line.match(/^\s*([-*]|\d+\.)\s+(.+)$/);
    if (!line.trim()) {
      // A lista continua aberta: itens podem vir separados por linhas em branco.
      flushParagraph();
    } else if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
    } else if (listItem) {
      flushParagraph();
      const nextType = /^\d/.test(listItem[1]) ? "ol" : "ul";
      if (listType !== nextType) {
        closeList();
        const start = nextType === "ol" ? Number.parseInt(listItem[1], 10) : 1;
        html.push(start === 1 ? `<${nextType}>` : `<${nextType} start="${start}">`);
        listType = nextType;
      }
      html.push(`<li>${renderInline(listItem[2])}</li>`);
    } else {
      closeList();
      paragraph.push(line);
    }
  }
  flushParagraph();
  closeList();
  return html.join("");
}

export function renderMarkdown(markdown) {
  return markdown
    .split(/(```[^\n]*\n[\s\S]*?```)/g)
    .map((part) => {
      if (!part.startsWith("```")) {
        return renderTextBlock(part);
      }
      const codeStart = part.indexOf("\n") + 1;
      const code = part.slice(codeStart, part.lastIndexOf("```"));
      return `<pre><code>${escapeHtml(code)}</code></pre>`;
    })
    .join("");
}
