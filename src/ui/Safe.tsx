/**
 * An error while a page is drawn would leave the whole extension blank: this
 * catches it, says so, and leaves the rest usable. Drawn again when `of`
 * changes (another page, another character).
 */
import { Component, type ReactNode } from "react";

interface Props {
  /** What's inside, for the message: "The turn order". */
  what?: string;
  of?: string;
  children: ReactNode;
}

export class Safe extends Component<Props, { error?: Error }> {
  state: { error?: Error } = {};

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown) {
    console.error("DiceCloud Sheets couldn't draw this page", error);
  }

  componentDidUpdate(before: Props) {
    if (this.state.error && before.of !== this.props.of) this.setState({ error: undefined });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="page-error" role="alert">
        <p>
          <b>{this.props.what ?? "This page"} couldn't be shown.</b> Nothing is lost: try again, or reload the page.
        </p>
        <p className="muted small">{error.message}</p>
        <div className="row-actions">
          <button type="button" className="primary" onClick={() => this.setState({ error: undefined })}>
            Try again
          </button>
          <button type="button" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}
