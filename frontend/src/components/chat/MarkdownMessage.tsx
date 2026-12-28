import Markdown, { type Components } from "react-markdown";

import { cn } from "@/lib/utils";

/**
 * Shared renderer for assistant replies (mother, caregiver and doctor chats).
 *
 * Safety: react-markdown builds React elements from the Markdown syntax tree and never uses
 * dangerouslySetInnerHTML. `skipHtml` drops any raw HTML in the reply instead of rendering it,
 * and the default URL transform strips unsafe link protocols such as `javascript:`.
 *
 * Single line breaks inside a paragraph are kept (`whitespace-pre-line`), because the model
 * often separates short points with a plain newline rather than a blank line.
 */
const components: Components = {
  h1: ({ children }) => <h3 className="mb-2 mt-4 text-base font-bold first:mt-0">{children}</h3>,
  h2: ({ children }) => <h3 className="mb-2 mt-4 text-base font-bold first:mt-0">{children}</h3>,
  h3: ({ children }) => <h4 className="mb-1.5 mt-3 text-sm font-bold first:mt-0">{children}</h4>,
  h4: ({ children }) => <h5 className="mb-1 mt-3 text-sm font-semibold first:mt-0">{children}</h5>,
  h5: ({ children }) => <h6 className="mb-1 mt-2 text-sm font-semibold first:mt-0">{children}</h6>,
  h6: ({ children }) => <h6 className="mb-1 mt-2 text-sm font-semibold first:mt-0">{children}</h6>,
  p: ({ children }) => <p className="my-2 whitespace-pre-line first:mt-0 last:mb-0">{children}</p>,
  strong: ({ children }) => <strong className="font-bold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 marker:text-current">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-current">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5 [&>p]:my-0">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-line pl-3 opacity-90 dark:border-white/20">{children}</blockquote>
  ),
  hr: () => <hr className="my-3 border-line dark:border-white/15" />,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
      {children}
    </a>
  ),
  code: ({ children }) => <code className="rounded bg-black/5 px-1 py-0.5 text-[0.9em] dark:bg-white/10">{children}</code>,
  pre: ({ children }) => (
    <pre className="my-2 overflow-x-auto whitespace-pre-wrap rounded-lg bg-black/5 p-2 text-xs dark:bg-white/10">{children}</pre>
  ),
  img: () => null,
};

export function MarkdownMessage({ content, className }: { content: string; className?: string }) {
  return (
    <div data-testid="markdown-message" className={cn("break-words", className)}>
      <Markdown skipHtml components={components}>
        {content}
      </Markdown>
    </div>
  );
}
