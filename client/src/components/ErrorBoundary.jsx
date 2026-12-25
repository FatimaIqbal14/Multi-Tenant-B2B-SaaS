import { Component } from 'react';
import ServerErrorPage from '../pages/ServerErrorPage.jsx';

/**
 * A crash while rendering (or a page chunk that fails to download after a new deploy) would otherwise leave a blank
 * white screen. Change `resetKey` (the current path) to try again after the user navigates away.
 */
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error }; }

  componentDidCatch(error) { console.error(error); }

  componentDidUpdate(previous) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <ServerErrorPage inline={this.props.inline} />;       // "Try again" reloads, which also fetches fresh chunks
  }
}
