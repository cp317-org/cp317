import ReactMarkdown from 'react-markdown'

export function Markdown({ children }: { children: string }) {
  return <ReactMarkdown skipHtml disallowedElements={['img']} components={{ h1: ({ children }) => <h2>{children}</h2> }}>{children}</ReactMarkdown>
}
