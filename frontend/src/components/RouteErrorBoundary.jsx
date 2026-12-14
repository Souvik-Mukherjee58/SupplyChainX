// Purpose: Per-route error boundary so one failing page shows a recoverable error, not a blank app.
// @ts-check
import { Component } from 'react';
import { ErrorState } from './StateViews.jsx';

/**
 * @typedef {object} BoundaryProps
 * @property {import('react').ReactNode} children
 * @property {string} [routeName]
 */

/**
 * @typedef {object} BoundaryState
 * @property {boolean} hasError
 * @property {string} message
 */

/** @extends {Component<BoundaryProps, BoundaryState>} */
export class RouteErrorBoundary extends Component {
  /** @param {BoundaryProps} props */
  constructor(props) {
    super(props);
    /** @type {BoundaryState} */
    this.state = { hasError: false, message: '' };
  }

  /**
   * @param {Error} error
   * @returns {BoundaryState}
   */
  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  resetBoundary = () => {
    this.setState({ hasError: false, message: '' });
  };

  /** @override */
  render() {
    if (this.state.hasError) {
      const prefix = this.props.routeName ? `${this.props.routeName}: ` : '';
      return <ErrorState message={`${prefix}${this.state.message}`} onRetry={this.resetBoundary} />;
    }
    return this.props.children;
  }
}
