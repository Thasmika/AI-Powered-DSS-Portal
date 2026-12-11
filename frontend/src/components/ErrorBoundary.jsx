import { Component } from 'react';

/**
 * Catches an error while a page is drawn and shows a message instead of a blank white page.
 * `resetKey` (e.g. the current route) clears the error when the user moves to another page.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('Page error:', error, info?.componentStack);
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <div className="panel">
          <h3 className="panel-title">Something went wrong on this page</h3>
          <p className="muted">Your saved data is not affected. Reload the page and try again. If it happens again, send this message to the DSS team:</p>
          <div className="alert">{String(this.state.error?.message || this.state.error)}</div>
          <button className="btn primary" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </div>
      </div>
    );
  }
}
