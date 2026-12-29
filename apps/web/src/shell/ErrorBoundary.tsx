import { Component } from 'react';
import type { ReactNode } from 'react';
import { ErrorState } from '../components/index.ts';

interface State { failed: boolean }

/** A render failure shows the error state instead of a blank area (UI-041). */
export class ErrorBoundary extends Component<{ children: ReactNode; area: string }, State> {
  override state: State = { failed: false };
  static getDerivedStateFromError(): State {
    return { failed: true };
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return <ErrorState area={this.props.area} error={new Error('render')} onRetry={() => this.setState({ failed: false })} />;
  }
}
