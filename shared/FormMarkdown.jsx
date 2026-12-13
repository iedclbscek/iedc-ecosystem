import { parseFormMarkdown, parseFormMarkdownInline } from './formMarkdown.js';
import './FormMarkdown.css';

function inlineNodes(text) {
  return parseFormMarkdownInline(text).map((run, index) => {
    if (typeof run === 'string') return run;
    if (run.type === 'link') {
      return <a key={index} href={run.href} rel="noreferrer">{run.text}</a>;
    }
    const Tag = run.type;
    return <Tag key={index}>{run.text}</Tag>;
  });
}

export default function FormMarkdown({ text, className }) {
  const blocks = parseFormMarkdown(text);
  if (!blocks.length) return null;

  return (
    <div className={['iedc-form-markdown', className].filter(Boolean).join(' ')}>
      {blocks.map((block, index) => {
        if (block.type === 'heading') {
          const Heading = `h${block.level}`;
          return <Heading key={index}>{inlineNodes(block.text)}</Heading>;
        }
        if (block.type === 'paragraph') {
          return <p key={index}>{inlineNodes(block.text)}</p>;
        }
        const List = block.type;
        return (
          <List key={index} start={block.start}>
            {block.items.map((item, itemIndex) => <li key={itemIndex}>{inlineNodes(item)}</li>)}
          </List>
        );
      })}
    </div>
  );
}
