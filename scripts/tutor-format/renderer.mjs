import MarkdownIt from "markdown-it";
import { katex } from "@mdit/plugin-katex";

const markdown = new MarkdownIt({ html: false, breaks: true }).use(katex, {
  delimiters: "all",
  throwOnError: false,
  trust: false,
  maxSize: 20,
  maxExpand: 300,
});

// Replies can describe an image without making the browser request it.
markdown.renderer.rules.image = (tokens, index) =>
  markdown.utils.escapeHtml(tokens[index].content);

markdown.renderer.rules.table_open = () => '<div class="tutor-table-scroll"><table>\n';
markdown.renderer.rules.table_close = () => '</table></div>\n';

export function render(message) {
  return markdown.render(message);
}

