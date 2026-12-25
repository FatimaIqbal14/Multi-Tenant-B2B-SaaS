import { Brand } from './AuthLayout.jsx';

/** Shared look for 404 and 500. `inline` keeps it inside the app shell, so the navigation stays usable. */
export default function ErrorScreen({ code, title, message, reference, children, inline = false }) {
  const body = (
    <div className="w-full max-w-md text-center" role={code === '404' ? undefined : 'alert'}>
      <p aria-hidden="true" className="text-6xl font-bold tracking-tight text-harbor-300">{code}</p>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-ink/70">{message}</p>
      {reference && <p className="mt-2 text-sm text-ink/50">Reference: <code>{reference}</code></p>}
      <div className="mt-6 flex flex-wrap justify-center gap-3">{children}</div>
    </div>
  );
  if (inline) return <div className="grid place-items-center py-16">{body}</div>;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-10 px-5 py-10">
      <Brand />
      {body}
    </main>
  );
}
