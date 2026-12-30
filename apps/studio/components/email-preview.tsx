/** An email exactly as it is sent. Its links do nothing here. */
export default function EmailPreview({ title, html, className = "h-[30rem]" }: { title: string; html: string; className?: string }) {
  return <iframe title={title} sandbox="" srcDoc={html.replace("<head>", '<head><base target="_blank">')} className={`block w-full bg-white ${className}`} />;
}
