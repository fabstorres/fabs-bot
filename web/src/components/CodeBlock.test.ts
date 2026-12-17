import { expect, test } from "bun:test";
import { createElement } from "react";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { extractCodeLanguage, extractCodeText } from "./CodeBlock";

test("extractCodeText flattens nested highlight spans, keeps 0, and trims only one trailing newline", () => {
  const highlighted = createElement(
    "code",
    { className: "hljs language-rust" },
    createElement("span", { className: "hljs-keyword" }, "let"),
    " x = ",
    createElement("span", { className: "hljs-number" }, 0),
    ";\n\n",
  );
  expect(extractCodeText(highlighted)).toBe("let x = 0;\n");
  expect(extractCodeText("line1\r\nline2\r\n")).toBe("line1\r\nline2");
});

test("extractCodeLanguage reads punctuation languages after hljs class and ignores unlabeled blocks", () => {
  expect(extractCodeLanguage(createElement("code", { className: "hljs language-c++" }, ""))).toBe("c++");
  expect(extractCodeLanguage(createElement("code", { className: "hljs language-objective-c" }, ""))).toBe("objective-c");
  expect(extractCodeLanguage(createElement("code", {}, "plain"))).toBeUndefined();
});

test("rehype-highlight skips unknown and unlabeled fences without throwing", async () => {
  const md = "```notalang\nhello()\n```\n\n```\nrustc main.rs -o aoc\n```";
  const parsed = unified().use(remarkParse).use(remarkGfm).parse(md);
  const tree = (await unified().use(remarkRehype).use(rehypeHighlight).run(parsed)) as {
    children: { tagName?: string; children?: { properties?: { className?: string[] }; children?: { value?: string }[] }[] }[];
  };
  const blocks = tree.children.filter((n) => n.tagName === "pre");
  expect(blocks).toHaveLength(2);
  expect(blocks[0]?.children?.[0]?.children?.[0]?.value).toBe("hello()\n");
  expect(blocks[1]?.children?.[0]?.properties?.className).toBeUndefined();
});
