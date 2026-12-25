import { Link } from 'react-router-dom';
import ErrorScreen from '../components/ErrorScreen.jsx';

export default function NotFoundPage({ inline = false }) {
  return (
    <ErrorScreen code="404" title="We can’t find that page" inline={inline}
      message="The address may have a typo, or the page may have moved.">
      <Link to={inline ? '/app/calendar' : '/'} className="btn !w-auto">{inline ? 'Back to calendar' : 'Go to sign in'}</Link>
    </ErrorScreen>
  );
}
