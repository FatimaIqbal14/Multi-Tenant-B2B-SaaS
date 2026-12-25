import ErrorScreen from '../components/ErrorScreen.jsx';

export default function ServerErrorPage({ onRetry, reference, inline = false }) {
  return (
    <ErrorScreen code="500" title="Something went wrong" reference={reference} inline={inline}
      message="This is a problem on our side, not yours. Your saved bookings are safe. Try again in a moment.">
      <button onClick={onRetry ?? (() => window.location.reload())} className="btn !w-auto">Try again</button>
      <a href="/" className="rounded-lg border border-line bg-white px-4 py-3 text-[15px] font-semibold hover:bg-mist">Start over</a>
    </ErrorScreen>
  );
}
